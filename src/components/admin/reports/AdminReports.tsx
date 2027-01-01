"use client";

import { useEffect, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { NativeSelect } from "@/components/new-look/native-select";
import { ranges, reportCSV, type Range, type Reports } from "@/lib/admin-reports/growth";
import { Acquisition, dateTime, Engagement, Overview, Subscriptions } from "./Growth";
import { Reliability } from "./Reliability";

const views = {
  overview: "Overview", acquisition: "Acquisition", engagement: "Engagement",
  subscriptions: "Subscriptions", reliability: "Reliability",
};
type View = keyof typeof views;

function download(data: Reports) {
  const href = URL.createObjectURL(new Blob([reportCSV(data)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = href;
  link.download = "jarback-reports-" + data.period.start.slice(0, 10) + "-through-" + data.period.end.slice(0, 10) + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function Loading({ view }: { view: View }) {
  return <div className="ar-stack" role="status" aria-label={"Loading " + views[view]}>
    <div className="ar-cards">
      {[0, 1, 2, 3].map(i => <article className="ar-stat" key={i}>
        <span className="nl-skeleton" style={{ width: "58%", height: 14 }} />
        <span className="nl-skeleton" style={{ width: "32%", height: 30 }} />
        <span className="nl-skeleton" style={{ width: "76%", height: 12 }} />
      </article>)}
    </div>
    <div className={view === "acquisition" || view === "reliability" ? "ar-stack" : "ar-grid"}>
      {[0, 1].map(i => <div className="nl-panel ar-stack" key={i}>
        <span className="nl-skeleton" style={{ width: "40%", height: 20 }} />
        {[1,2,3,4,5].map(n => <span className="nl-skeleton" style={{ width: "100%", height: 22 }} key={n} />)}
      </div>)}
    </div>
  </div>;
}

function ReadingGuide({ data }: { data: Reports }) {
  const { period, growth } = data;
  const incomplete = growth && (!growth.usageStart || Date.parse(growth.usageStart) > Date.parse(period.previous));
  return <details className="ar-guide">
    <summary>How to read these numbers{incomplete && " · Limited activity history"}</summary>
    <p>Times are UTC. The prior period runs from {dateTime(period.previous)} up to {dateTime(period.start)}, the same elapsed time immediately before this one. Today is partial. Current plan counts and email status always show the latest snapshot.</p>
    <p>Signups count newly created logins, including unverified accounts and invitations. Deleted accounts drop out of growth totals. Each active person opened or returned to a page, tapped, used a field or completed a tracked tool action. Tool actions include imports and asking the assistant. Changes by other people in the same budget don’t count.</p>
    <p>{growth?.usageStart ? "The earliest available activity is " + dateTime(growth.usageStart) + " UTC. " : ""}
      Browser tracking can miss events when blocked or offline. Dates before recording began have no activity data. Subscription and campaign history starts separately.</p>
  </details>;
}

export function AdminReports() {
  const [view, setView] = useState<View>("overview");
  const [days, setDays] = useState<Range>("30");
  const [admins, setAdmins] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [snapshot, setSnapshot] = useState<{ query: string; data: Reports }>();
  const [pending, setPending] = useState(true);
  const [failed, setFailed] = useState(false);
  const query = "days=" + days + "&admins=" + (admins ? "include" : "exclude");
  const data = snapshot?.query === query ? snapshot.data : null;
  const refresh = () => { setPending(true); setAttempt(n => n + 1); };

  useEffect(() => {
    const readHash = () => {
      const hash = window.location.hash.slice(1) as View;
      setView(Object.hasOwn(views, hash) ? hash : "overview");
    };
    readHash();
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, []);

  useEffect(() => {
    const request = new AbortController();
    const timeout = setTimeout(() => { request.abort(); setPending(false); setFailed(true); }, 45_000);
    setFailed(false);
    setPending(true);
    async function load() {
      try {
        const response = await fetch("/api/admin/reports?" + query, { cache: "no-store", signal: request.signal });
        if (!response.ok) {
          if (!request.signal.aborted && [401, 403].includes(response.status)) setSnapshot(undefined);
          throw Error();
        }
        const result = await response.json() as Reports;
        if (!result.period || !(result.reliability || result.growth)) throw Error();
        if (!request.signal.aborted) setSnapshot({ query, data: result });
      } catch {
        if (!request.signal.aborted) setFailed(true);
      } finally {
        clearTimeout(timeout);
        if (!request.signal.aborted) setPending(false);
      }
    }
    void load();
    return () => { clearTimeout(timeout); request.abort(); };
  }, [query, attempt]);

  const partial = data && (!data.growth || !data.reliability);
  return (
    <div className="ar-reports">
      <div className="nl-page-heading">
        <div><p className="nl-eyebrow">Growth and performance</p><h1>Reports</h1></div>
        <div className="ar-filters">
          <NativeSelect value={days} aria-label="Reporting period" onChange={e => setDays(e.target.value as Range)}>
            {ranges.map(range => <option value={range} key={range}>{range === "1" ? "Today" : "Last " + range + " days"}</option>)}
          </NativeSelect>
          <label><input type="checkbox" checked={admins} onChange={e => setAdmins(e.target.checked)} />Include admins</label>
          <button className="nl-secondary" onClick={refresh} disabled={pending} aria-busy={pending} aria-label={pending ? "Refreshing reports" : "Refresh reports"}>
            <RefreshCw size={15} aria-hidden />{pending ? "Refreshing…" : "Refresh"}
          </button>
          <button className="ar-button" disabled={!data || !!partial || pending} onClick={() => data && download(data)}>
            <Download size={16} aria-hidden />Export CSV
          </button>
        </div>
      </div>
      <nav className="nl-tabs ar-tabs" aria-label="Reports">
        {(Object.keys(views) as View[]).map(key => (
          <a key={key} className={view === key ? "active" : ""} aria-current={view === key ? "page" : undefined}
            href={"#" + key} onClick={event => {
              if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) setView(key);
            }}>{views[key]}</a>
        ))}
      </nav>
      <div className="ar-stack" aria-busy={pending}>
        {data && <div className="ar-caption">
          <span>{new Date(data.period.start).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" })} through {dateTime(data.period.end)} UTC · {data.admins ? "Admins included" : "Admins excluded"}</span>
          <ReadingGuide data={data} />
        </div>}
        {(failed || partial) && <div className="ar-row ar-notice" role="alert">
          {failed ? (data ? "Refresh failed. Showing the last successful report." : "We couldn’t load the reports.")
            : !data?.growth ? "Growth and subscription data couldn’t load. Reliability is available." : "Reliability couldn’t load. The other reports are available."}
          <button className="nl-secondary" onClick={refresh} disabled={pending}>{pending ? "Retrying…" : "Try again"}</button>
        </div>}
        {!data && pending && <Loading view={view} />}
        {data?.growth && view === "overview" && <Overview report={data.growth} admins={admins} health={data.reliability} refresh={refresh} />}
        {data?.growth && view === "acquisition" && <Acquisition report={data.growth} admins={admins} />}
        {data?.growth && view === "engagement" && <Engagement report={data.growth} admins={admins} />}
        {data?.growth && view === "subscriptions" && <Subscriptions report={data.growth} admins={admins} />}
        {data?.reliability && view === "reliability" && <Reliability report={data.reliability} />}
      </div>
    </div>
  );
}
