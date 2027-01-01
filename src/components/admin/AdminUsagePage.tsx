"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import Link from "next/link";
import { NativeSelect } from "@/components/new-look/native-select";
import { rate } from "@/lib/admin-reports/growth";
import { featureLabel, pageLabel } from "@/lib/usage/names";
import { byWeek, everyDay, startedAndFinished, unusedFeatures, type UsageReport } from "@/lib/usage/report";
import { cn } from "@/lib/utils";

const periods = [["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["365", "Last 365 days"]] as const;
const groups = [["everyone", "Everyone"], ["others", "Everyone but me"]] as const;
const number = new Intl.NumberFormat("en-US");
const times = (count: number, one: string, many = `${one}s`) => `${number.format(count)} ${count === 1 ? one : many}`;
const shortDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Only counts the days since recording began, so a new start doesn't look like a quiet month. */
function perWeek(data: UsageReport, days: number) {
  if (!data.people || !data.started) return "None in this period";
  const recorded = Math.ceil((Date.now() - Date.parse(data.started)) / 86_400_000);
  const each = data.visits.all / data.people / (Math.max(1, Math.min(days, recorded)) / 7);
  return `About ${each.toFixed(each < 10 ? 1 : 0)} a week per person`;
}

type UsageResult = { data: UsageReport; zone: string } | "failed";

/** Ignore even a late JSON body if the reader has changed filters or left the page. */
export function requestUsage(days: string, who: string, show: (result: UsageResult) => void) {
  const controller = new AbortController();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const timeout = setTimeout(() => {
    controller.abort();
    show("failed");
  }, 45_000);
  fetch(`/api/admin/usage?${new URLSearchParams({ days, who, zone })}`, { cache: "no-store", signal: controller.signal })
    .then(async response => {
      if (!response.ok) throw new Error("Usage report unavailable");
      const data: UsageReport = await response.json();
      if (!data?.firstDay || !data.visits) throw new Error("Missing usage totals");
      if (!controller.signal.aborted) show({ data, zone });
    })
    .catch(() => { if (!controller.signal.aborted) show("failed"); })
    .finally(() => clearTimeout(timeout));
  return () => { clearTimeout(timeout); controller.abort(); };
}

export function AdminUsagePage() {
  const [days, setDays] = useState("30");
  const [who, setWho] = useState("everyone");

  return (
    <div className="ar-reports ar-stack">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl min-w-0">
          <p className="nl-eyebrow">Jarback Admin</p>
          <h1 className="text-2xl font-bold tracking-tight">Usage details</h1>
          <p className="nl-muted mt-1">
            This report counts local calendar days through today. “Everyone” includes admins.
            “Everyone but me” excludes only your login.{" "}
            <Link href="/admin" className="underline underline-offset-4">Reports</Link> uses UTC and excludes admins by default.
          </p>
        </div>
        <div className="flex min-w-0 max-w-lg flex-[1_1_23rem] flex-wrap gap-3">
          <Picker label="Period" value={days} onChange={setDays} options={periods} />
          <Picker label="Who to include" value={who} onChange={setWho} options={groups} />
        </div>
      </div>
      <UsageWindow key={days + who} days={days} who={who} />
    </div>
  );
}

function UsageWindow({ days, who }: { days: string; who: string }) {
  const [result, setResult] = useState<UsageResult>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => requestUsage(days, who, setResult), [days, who, attempt]);

  if (result === "failed") {
    return (
      <div role="alert" className="nl-panel ar-panel flex flex-wrap items-center justify-between gap-3">
        <span>We couldn’t load usage for these filters.</span>
        <button className="nl-secondary" onClick={() => { setResult(undefined); setAttempt(count => count + 1); }}>Try again</button>
      </div>
    );
  }
  if (!result) return (
    <div role="status" aria-busy="true" className="min-w-0">
      <span className="sr-only">Loading usage details…</span>
      <Bones />
    </div>
  );
  return <Answers days={Number(days)} {...result} />;
}

function Picker({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: readonly (readonly [string, string])[] }) {
  return (
    <label className="grid min-w-0 flex-[1_1_11rem] gap-1 text-sm">
      {label}
      <NativeSelect value={value} onChange={event => onChange(event.target.value)}>
        {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </NativeSelect>
    </label>
  );
}

export function Answers({ days, data, zone }: { days: number; data: UsageReport; zone: string }) {
  const [every, setEvery] = useState(false), [everyTool, setEveryTool] = useState(false);
  const unused = unusedFeatures(data), tools = everyTool ? data.features : data.features.slice(0, 12), pages = every ? data.pages : data.pages.slice(0, 8);
  const starts = data.pages.filter((page) => page.firsts).sort((a, b) => b.firsts - a.firsts).slice(0, 8);
  const first = new Date(`${data.firstDay}T12:00:00Z`);
  const last = new Date(first);
  last.setUTCDate(last.getUTCDate() + days - 1);
  const date = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "medium" });
  return (
    <>
      <p className="nl-muted text-sm" role="status">
        {date.format(first)} – {date.format(last)} · {zone} · Today is still in progress.
        {data.people === 1 && " Only one person had recorded app usage."}
        {!data.started && " App usage hasn’t been recorded yet."}
      </p>
      <div className="ar-cards">
        <Tile label="People recorded" value={number.format(data.people)} note={`${number.format(data.cameBack)} came back another day`} />
        <Tile label="Visits" value={number.format(data.visits.all)} note={perWeek(data, days)} />
        <Tile label="Phone visits" value={rate(data.visits.phone, data.visits.all)} note={times(data.visits.desktop, "desktop visit")} />
        <Tile label="Visits using the new look" value={rate(data.visits.modern, data.visits.all)} note={`${times(data.visits.classic, "visit")} included classic`} />
      </div>

      <Section title="How often do people visit?" note="A visit ends after 30 minutes of inactivity. A visit can include both layouts.">
        <VisitChart weekly={days > 90} rows={days > 90 ? byWeek(everyDay(data, days)) : everyDay(data, days)} />
      </Section>

      <div className="ar-grid">
        <Section title="What do they open first?" note="The first page of each visit.">
          <Bars unit="visit" rows={starts.map((page) => ({ id: page.page, name: pageLabel(page.page), value: page.firsts }))} />
        </Section>
        <Section title="What do they do next?" note="After opening the page you pick."><NextPages data={data} /></Section>
      </div>

      <Section title="Which pages do they open?" note="How many times each page was opened, and how long it was on screen.">
        <Bars unit="time" rows={pages.map((page) => ({ id: page.page, name: pageLabel(page.page), note: `${times(page.people, "person", "people")}, ${page.minutes >= 1 ? times(page.minutes, "minute") : "under a minute"}`, value: page.opens }))} />
        {data.pages.length > 8 && <button className="nl-secondary mt-4" onClick={() => setEvery(!every)}>{every ? "Show fewer" : `Show all ${data.pages.length}`}</button>}
      </Section>

      <div className="ar-grid items-start">
        <Section title="What do they tap?" note="The buttons and links used most on the page you pick."><Taps data={data} /></Section>
        <Section title="What didn’t work?" note="Times the app couldn’t save or load something, or a page broke.">
          {data.trouble.length > 0
            ? <Table head={["What happened", "Times", "People"]} rows={data.trouble.map((item) => [`${item.target ? featureLabel(item.target) : "The page broke"}, on ${pageLabel(item.page)}`, item.times, item.people])} />
            : <Nothing />}
        </Section>
      </div>

      <Section title="Which tasks do people finish?" note="Setup counts budgets. Other tasks count visits that included both a start and a finish.">
        <ul className="grid gap-x-10 gap-y-6 md:grid-cols-2">
          {startedAndFinished(data).map((row) => (
            <li key={row.name}>
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span className="font-medium">{row.name}</span>
                <span className="shrink-0 tabular-nums">{row.started ? `${number.format(row.finished)} of ${number.format(row.started)} finished` : "Not started"}</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--chart-1)_18%,transparent)]" aria-hidden="true">
                <div className="h-full rounded-full bg-[var(--chart-1)]" style={{ width: row.started ? `${100 * row.finished / row.started}%` : "0%" }} />
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {row.note}.{row.stopped.length > 0 && ` Last recorded steps include ${row.stopped.map((stop) => `${stop.at} (${stop.times})`).join(", ")}.`}
              </p>
            </li>
          ))}
        </ul>
      </Section>

      <div className="ar-grid items-start">
        <Section title="Which tools do they use?" note="“Came back” means they used it on more than one day.">
          {tools.length > 0
            ? <Table head={["Tool", "Times", "People", "Came back"]} rows={tools.map((item) => [featureLabel(item.feature), item.uses, item.people, item.cameBack])} />
            : <Nothing />}
          {data.features.length > 12 && <button className="nl-secondary mt-4" onClick={() => setEveryTool(!everyTool)}>{everyTool ? "Show fewer" : `Show all ${data.features.length}`}</button>}
          {unused.length > 0 && <p className="mt-4 text-sm text-muted-foreground">No recorded use of {unused.join(", ")}.</p>}
        </Section>
        <div className="space-y-6">
          <Section title="Balance changes by source" note="These are counts of balance changes. One action can change several balances in a shared budget."><WhoChanged data={data} /></Section>
          <Section title="Which envelopes do people look at?" note={`${times(data.envelopes.looks, "look")} in all. ${number.format(data.envelopes.withoutBuying)} of them were at envelopes with no purchases in this period.`}>
            {data.mine.length > 0
              ? <Table head={["Your envelopes", "Your views", "Budget purchases"]} rows={data.mine.slice(0, 12).map((item) => [item.name, item.looks, item.purchases])} />
              : <Nothing />}
            <p className="mt-3 text-xs text-muted-foreground">This list always shows your own views and the whole budget’s purchases, even when you exclude yourself. Views cover the past {days} days up to now. Purchases use transaction dates.</p>
          </Section>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        {data.started && <>App usage recording began {new Date(data.started).toLocaleDateString("en-US", { timeZone: zone, dateStyle: "long" })}.{" "}</>}
        Setup, AI use and balance changes come from separate records and can go back further.
      </p>
    </>
  );
}

function Section({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="nl-panel ar-panel min-w-0">
      <h2>{title}</h2>
      <p>{note}</p>
      <div>{children}</div>
    </section>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <article className="ar-stat">
      <span>{label}</span>
      <strong>{value}</strong>
      <p>{note}</p>
    </article>
  );
}

const Nothing = () => <p className="text-sm text-muted-foreground">Nothing in this period.</p>;

function Bars({ rows, unit }: { rows: { id: string; name: string; note?: string; value: number; quiet?: boolean }[]; unit: string }) {
  const most = Math.max(1, ...rows.map((row) => row.value));
  if (!rows.length) return <Nothing />;
  return (
    <ul className="space-y-3">
      {rows.map((row) => (
        <li key={row.id} className="grid grid-cols-[minmax(0,45%)_1fr_auto] items-center gap-3 text-sm [overflow-wrap:anywhere]">
          <span className="min-w-0"><span className="block">{row.name}</span>{row.note && <span className="block text-xs text-muted-foreground">{row.note}</span>}</span>
          <span aria-hidden="true"><span className={cn("block h-3 min-w-1 rounded-r", row.quiet ? "bg-muted-foreground/50" : "bg-[var(--chart-1)]")} style={{ width: `${(row.value / most) * 100}%` }} /></span>
          <span className="tabular-nums" title={times(row.value, unit)}>{number.format(row.value)}<span className="sr-only"> {row.value === 1 ? unit : `${unit}s`}</span></span>
        </li>
      ))}
    </ul>
  );
}

function NextPages({ data }: { data: UsageReport }) {
  const [picked, setPicked] = useState("");
  const options = data.pages.map((page) => [page.page, pageLabel(page.page)] as const);
  const page = options.some(([id]) => id === picked) ? picked : options[0]?.[0];
  if (!page) return <Nothing />;
  return (
    <div className="space-y-4">
      <Picker label="Page" value={page} onChange={setPicked} options={options} />
      <Bars unit="time" rows={data.next.filter((row) => row.page === page).slice(0, 6).map((row) => ({
        id: row.next, name: row.next === "left" ? "Ended the visit" : row.next === page ? "Opened another one" : pageLabel(row.next), value: row.times, quiet: row.next === "left",
      }))} />
    </div>
  );
}

function Taps({ data }: { data: UsageReport }) {
  const [picked, setPicked] = useState("");
  const options = data.pages.filter((page) => data.taps.some((tap) => tap.page === page.page)).map((page) => [page.page, pageLabel(page.page)] as const);
  const page = options.some(([id]) => id === picked) ? picked : options[0]?.[0];
  if (!page) return <Nothing />;
  return (
    <div className="space-y-4">
      <Picker label="Page" value={page} onChange={setPicked} options={options} />
      <Bars unit="time" rows={data.taps.filter((tap) => tap.page === page).slice(0, 8).map((tap) => ({
        id: `${tap.kind} ${tap.label} ${tap.place}`, name: tap.label, note: tap.place ? `In “${tap.place}”` : undefined, value: tap.times,
      }))} />
    </div>
  );
}

function Table({ head, rows }: { head: string[]; rows: [string, ...number[]][] }) {
  return (
    <div className="ar-scroll" tabIndex={0} role="region" aria-label={head[0]}>
      <table className="ar-table" aria-label={head[0]}>
        <thead><tr>{head.map(name => <th key={name} scope="col">{name}</th>)}</tr></thead>
        <tbody>
          {rows.map(([name, ...values], place) => (
            <tr key={`${place} ${name}`}>
              <th scope="row">{name}</th>
              {values.map((value, index) => <td key={head[index + 1]} className={cn(!value && "nl-muted")}>{number.format(value)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const kinds = [["envelopes", "Envelopes"], ["accounts", "Accounts and cards"], ["loans_and_assets", "Loans, homes and cars"]] as const;
const makers = [["person", "Manual"], ["bank", "Bank"], ["agent", "Connected apps"], ["app", "Jarback"], ["unknown", "Unknown"]] as const;

function WhoChanged({ data }: { data: UsageReport }) {
  const count = (kind: string, who: string) => data.changes.find((item) => item.kind === kind && item.who === who)?.times ?? 0;
  const shown = makers.filter(([who]) => who !== "unknown" || data.changes.some((item) => item.who === who));
  return (
    <>
      <Table head={["What changed", ...shown.map(([, name]) => name)]} rows={kinds.map(([kind, name]) => [name, ...shown.map(([who]) => count(kind, who))])} />
      <p className="mt-3 text-xs text-muted-foreground">
        Connected apps include AI agents. Over at most 90 days, agents made {times(data.requests.agents, "request")} and other apps made {times(data.requests.apps, "request")}.
        {shown.length > 4 && " Older changes may have no recorded source."}
      </p>
    </>
  );
}

/** Phone and desktop visits, stacked. Point at, tap or arrow through the columns for the numbers. */
function VisitChart({ rows, weekly }: { rows: UsageReport["days"]; weekly: boolean }) {
  const [active, setActive] = useState<number | null>(null);
  const hint = useId();
  const most = Math.max(...rows.map((row) => row.phone + row.desktop));
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((size) => most / size <= 4) ?? Math.ceil(most / 4);
  const top = Math.max(1, Math.ceil(most / step)) * step;
  const name = (day: string) => weekly ? `Week of ${shortDay(day)}` : shortDay(day);
  const row = active === null ? null : rows[Math.min(active, rows.length - 1)];
  const labeled = [0, Math.floor((rows.length - 1) / 2), rows.length - 1];
  return (
    <div>
      <div className="mb-3 flex flex-col justify-between gap-x-6 gap-y-1.5 text-xs sm:flex-row sm:items-center">
        <div className="flex gap-4">
          <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-[var(--chart-1)]" />Phone</span>
          <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-[var(--chart-2)]" />Desktop</span>
        </div>
        <p id={hint} aria-live="polite" className="tabular-nums text-muted-foreground">
          {row ? <><span className="font-medium text-foreground">{name(row.day)}</span> · {row.phone} on a phone, {row.desktop} on a desktop</> : `Busiest ${weekly ? "week" : "day"} · ${times(most, "visit")}`}
        </p>
      </div>
      <div className="flex gap-2">
        <div className="relative h-44 w-9 shrink-0 text-right text-xs tabular-nums text-muted-foreground" aria-hidden="true">
          {Array.from({ length: top / step + 1 }, (_, index) => <span key={index} className="absolute right-0 translate-y-1/2" style={{ bottom: `${(index * step / top) * 100}%` }}>{number.format(index * step)}</span>)}
        </div>
        <div className="min-w-0 flex-1">
          <div
            role="group" tabIndex={0} aria-label={`Visits by ${weekly ? "week" : "day"}. Use the arrow keys to read each one.`} aria-describedby={hint}
            className={cn("relative flex h-44 items-stretch rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring", rows.length > 30 ? "gap-px md:gap-0.5" : "gap-0.5 md:gap-1.5")}
            onPointerLeave={(event) => { if (event.pointerType === "mouse") setActive(null); }}
            onBlur={() => setActive(null)}
            onKeyDown={(event) => {
              const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
              if (!move) return;
              event.preventDefault();
              setActive((index) => index === null ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, index + move)));
            }}
          >
            {Array.from({ length: top / step + 1 }, (_, index) => <span key={index} aria-hidden="true" className="absolute inset-x-0 border-t border-border" style={{ bottom: `${(index * step / top) * 100}%` }} />)}
            {rows.map((item, index) => (
              <div key={item.day} aria-hidden="true" onPointerEnter={() => setActive(index)} onPointerDown={() => setActive(index)} className={cn("relative flex min-w-0 flex-1 flex-col items-center justify-end", active === index && "bg-muted/70")}>
                {item.desktop > 0 && <span className={cn("block w-full max-w-6 rounded-t-[3px] bg-[var(--chart-2)]", item.phone > 0 && "mb-0.5")} style={{ height: `${(item.desktop / top) * 100}%` }} />}
                {item.phone > 0 && <span className={cn("block w-full max-w-6 bg-[var(--chart-1)]", !item.desktop && "rounded-t-[3px]")} style={{ height: `${(item.phone / top) * 100}%` }} />}
              </div>
            ))}
          </div>
          <div className="mt-2 flex justify-between text-xs text-muted-foreground" aria-hidden="true">{labeled.map((index) => <span key={index}>{shortDay(rows[index].day)}</span>)}</div>
        </div>
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-xs text-muted-foreground">Show as a table</summary>
        <div className="mt-2 max-h-64 overflow-y-auto"><Table head={[weekly ? "Week of" : "Day", "Phone", "Desktop"]} rows={rows.map((item) => [shortDay(item.day), item.phone, item.desktop])} /></div>
      </details>
    </div>
  );
}

function Bones() {
  return (
    <div aria-hidden="true" className="space-y-6">
      <div className="ar-cards">{["People recorded", "Visits", "Phone visits", "Visits using the new look"].map((label) => (
        <article key={label} className="ar-stat"><span>{label}</span><strong><span className="nl-skeleton h-8 w-16" /></strong><p><span className="nl-skeleton h-3 w-28" /></p></article>
      ))}</div>
      <Section title="How often do people visit?" note="A visit ends after 30 minutes of inactivity. A visit can include both layouts."><span className="nl-skeleton h-56 w-full" /></Section>
      <div className="ar-grid">
        <Section title="What do they open first?" note="The first page of each visit."><span className="nl-skeleton h-48 w-full" /></Section>
        <Section title="What do they do next?" note="After opening the page you pick."><span className="nl-skeleton h-48 w-full" /></Section>
      </div>
    </div>
  );
}
