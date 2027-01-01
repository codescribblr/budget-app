"use client";

import { useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Mail, TrendingUp } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { rate, type Growth, type Reports } from "@/lib/admin-reports/growth";
import { featureLabel } from "@/lib/usage/names";
import { followUp, writeFailureRate } from "@/lib/admin-reports/reliability";
import type { DirectoryFilter } from "@/lib/admin-reports/users";
import { CampaignLink } from "./CampaignLink";

const fmt = (n: number) => n.toLocaleString("en-US");
const shortDate = (day: string) => new Date(day).toLocaleDateString("en-US", {
  timeZone: "UTC", month: "short", day: "numeric",
});
export const dateTime = (value: string) => new Date(value).toLocaleString("en-US", {
  timeZone: "UTC", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
});
const users = (admins: boolean, filter: DirectoryFilter) =>
  "/admin/users?filter=" + filter + "&admins=" + (admins ? "include" : "exclude");

function Panel({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return <section className="nl-panel ar-panel">
    <h2>{title}</h2>{note && <p>{note}</p>}{children}
  </section>;
}

function Stat({ name, value, children }: { name: string; value: ReactNode; children: ReactNode }) {
  return <article className="ar-stat"><span>{name}</span><strong>{value}</strong><p>{children}</p></article>;
}

function Table({ name, headers, rows }: { name: string; headers: string[]; rows: ReactNode[][] }) {
  return <div className="ar-scroll" tabIndex={0} role="region" aria-label={name}>
    <table className="ar-table" aria-label={name}>
      <thead><tr>{headers.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{rows.map(([label, ...cells], index) => <tr key={index}>
        <th scope="row">{label}</th>{cells.map((cell, i) => <td key={i}>{typeof cell === "number" ? fmt(cell) : cell}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

function Trend({ days }: { days: Growth["days"] }) {
  const [series, setSeries] = useState<"active" | "signups" | "savers">("active");
  const metrics = { active: "Active people", signups: "Signups", savers: "Tool users" } as const;
  return <section className="nl-panel ar-panel">
    <div className="ar-row">
      <h2>Daily activity</h2>
      <div className="ar-segment" aria-label="Daily metric" role="group">
        {(Object.keys(metrics) as (keyof typeof metrics)[]).map(key =>
          <button key={key} aria-pressed={key === series} onClick={() => setSeries(key)}>{metrics[key]}</button>)}
      </div>
    </div>
    {series !== "signups" && days.some(d => d[series] === null) && <p>Gaps show days before activity recording began.</p>}
    <div className="ar-chart">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <LineChart data={days} margin={{ left: 0, right: 12, top: 8, bottom: 0 }} accessibilityLayer>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 4" />
          <XAxis dataKey="day" tickFormatter={shortDate} tickMargin={8} tickLine={false} axisLine={false}
            minTickGap={20} stroke="var(--muted-foreground)" />
          <YAxis allowDecimals={false} width={42} tickLine={false} axisLine={false} stroke="var(--muted-foreground)"
            domain={[0, (max: number) => Math.max(1, max)]} />
          <Tooltip contentStyle={{ background: "var(--card)", borderColor: "var(--border)", borderRadius: 8 }} />
          <Line dataKey={series} type="linear" name={metrics[series]} stroke="var(--primary)" strokeWidth={2.5}
            isAnimationActive={false} dot={days.filter(d => d[series] !== null).length <= 31 ? { r: 3, fill: "var(--card)" } : false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
    <details><summary>Daily counts in UTC · Today is still in progress</summary>
      <Table name="Daily counts" headers={["Date", "Active people", "Signups", "Tool users"]}
        rows={[...days].reverse().map(d => [d.day, d.active ?? "—", d.signups, d.savers ?? "—"])} />
    </details>
  </section>;
}

function Outcomes({ report: { newUsers: n, current } }: { report: Growth }) {
  const values: [string, number][] = [["Verified email", n.verified], ["Finished setup", n.completed],
    ["Used a tool", n.saved], ["Active Stripe Premium", n.subscribers]];
  return <Panel title="After signup" note="Outcomes so far for people who joined in this period. People can skip steps.">
    <div className="ar-bars">{values.map(([label, count]) => <div key={label}>
      <div className="ar-row"><span>{label}</span><b>{fmt(count)} of {fmt(current.signups)} · {rate(count, current.signups)}</b></div>
      <div aria-hidden="true"><div style={{ width: (current.signups ? count * 100 / current.signups : 0) + "%" }} /></div>
    </div>)}</div>
  </Panel>;
}

function SignupMail({ mail, refresh }: { mail: Growth["mail"]; refresh: () => void }) {
  const [state, setState] = useState<"idle" | "saving" | "enabled" | "failed">("idle");
  const lock = useRef(false);
  const mine = mail.mine || state === "enabled";
  async function enable() {
    if (lock.current) return;
    lock.current = true;
    setState("saving");
    try {
      const response = await fetch("/api/admin/signup-alerts", { method: "POST", signal: AbortSignal.timeout(20_000) });
      if (!response.ok || !(await response.json()).enabled) throw Error();
      setState("enabled");
      refresh();
    } catch {
      setState("failed");
    } finally {
      lock.current = false;
    }
  }
  return <section className="nl-panel ar-panel">
    <h2 className="ar-inline"><Mail size={18} /> Signup emails</h2>
    <p>One message for each new login created, including invitations and Google signups. Email verification can happen later.</p>
    <div role="status">
      {mine ? <strong className="ar-inline"><CheckCircle2 size={17} /> Enabled for your verified admin email</strong>
        : mail.configured ? "Another admin receives signup emails." :
          <button className="ar-button" disabled={state === "saving"} aria-busy={state === "saving"} onClick={enable}>
            {state === "saving" ? "Turning on…" : "Send to my verified admin email"}
          </button>}
    </div>
    {state === "failed" && <p role="alert">Couldn’t confirm enrollment. Check your verified admin login and try again.</p>}
    {!mail.ready && <p role="alert">The production mail worker isn’t configured to send from this environment.</p>}
    {mine && <p>Since enrollment · {fmt(mail.sent)} accepted by the mail service · {fmt(mail.pending)} queued · {fmt(mail.retrying)} in progress
      {mail.lastSent && <><br />Last accepted {dateTime(mail.lastSent)} UTC</>}</p>}
    {!!mail.review && <p role="alert">{fmt(mail.review)} unconfirmed after 23 hours. Check the mail service logs before retrying.</p>}
  </section>;
}

type Props = { report: Growth; admins: boolean };

export function Overview({ report: g, admins, health, refresh }: Props & {
  health: Reports["reliability"]; refresh: () => void;
}) {
  const { current: c, previous: p, plans: b, newUsers: n } = g;
  return <>
    <div className="ar-cards">
      <Stat name="New signups" value={fmt(c.signups)}>{fmt(p.signups)} prior · {fmt(n.verified)} verified now</Stat>
      <Stat name="Active people" value={fmt(c.active)}>{fmt(p.active)} prior · {fmt(c.repeat)} on multiple days</Stat>
      <Stat name="Stripe Premium now" value={fmt(b.subscribers)}>{fmt(b.trials)} trials · {fmt(b.ending)} set to end</Stat>
      <Stat name="Failed writes" value={health ? writeFailureRate(health.current) : "—"}>
        {health ? fmt(health.current.failedWrites) + " of " + fmt(health.current.writes) + " write requests" : "Reliability unavailable"}
      </Stat>
    </div>
    <div className="ar-grid ar-overview"><Trend days={g.days} /><Outcomes report={g} /></div>
    <div className="ar-grid">
      <Panel title="Where to look next">
        <div className="ar-next">
          {n.unverifiedDay > 0 && <Link href={users(admins, "unverified")}>
            <span>{fmt(n.unverifiedDay)} new signups still need verification after a day. Check email delivery and review all unverified users.</span><ArrowRight /></Link>}
          {b.delinquent > 0 && <Link href={users(admins, "delinquent")}>
            <span>Review {fmt(b.delinquent)} past-due or unpaid Stripe accounts.</span><ArrowRight /></Link>}
          {b.ending > 0 && <Link href={users(admins, "ending")}>
            <span>Review {fmt(b.ending)} active subscriptions set to end.</span><ArrowRight /></Link>}
          {c.signups > n.completed && <a href="#acquisition">
            <span>{fmt(c.signups - n.completed)} new signups have no completed setup on file. Compare signup methods and campaign results.</span><ArrowRight /></a>}
          {health && <a href="#reliability"><span>{followUp(health)}</span><ArrowRight /></a>}
          <a href="#acquisition"><span className="ar-inline"><TrendingUp size={17} /> Create a campaign link and track signups</span><ArrowRight /></a>
        </div>
      </Panel>
      <SignupMail mail={g.mail} refresh={refresh} />
    </div>
  </>;
}

export function Acquisition({ report: g }: Props) {
  const visits = g.campaigns.reduce((total, row) => total + row.visits, 0);
  const starts = g.campaigns.reduce((total, row) => total + row.starts, 0);
  const confirmed = g.campaigns.reduce((total, row) => total + row.confirmed, 0);
  const subscribers = g.campaigns.reduce((total, row) => total + row.subscribers, 0);
  return <>
    <div className="ar-cards">
      <Stat name="Visits" value={fmt(visits)}>Started in this period</Stat>
      <Stat name="Opened signup" value={fmt(starts)}>{rate(starts, visits)} of visits</Stat>
      <Stat name="Confirmed signups" value={fmt(confirmed)}>{rate(confirmed, visits)} of visits</Stat>
      <Stat name="Stripe Premium now" value={fmt(subscribers)}>{rate(subscribers, confirmed)} of confirmed signups</Stat>
    </div>
    <Panel title="Campaign results" note={"Tracking began " + dateTime(g.trackingStart) + " UTC. Each visit uses the first page and link tags for 30 minutes. Attribution requires a new account verified in the same browser during that visit."}>
      {visits ? <Table name="Campaign results" headers={["Source / medium", "Campaign", "Landing page", "Visits", "Opened signup", "Confirmed", "Visit to confirmed", "Setup done", "Premium now"]}
        rows={g.campaigns.map(v => [v.source + " / " + v.medium, v.campaign, v.landing, v.visits, v.starts,
          v.confirmed, rate(v.confirmed, v.visits), v.completed, v.subscribers])} />
        : <p>No visits recorded in this period. Use a tagged link below to measure your next ad.</p>}
      <p>Visits can include repeat visitors, bots and anonymous admin visits. Blocked cookies, delayed verification and device changes can leave signups unattributed. All signup methods are counted separately below.</p>
    </Panel>
    <CampaignLink />
    <div className="ar-grid">
      <Panel title="All signup methods" note="New accounts created in the selected period, including people without a tracked visit.">
        {g.methods.length ? <Table name="Signup methods" headers={["Method", "Signups", "Verified", "Used a tool", "Premium now"]}
          rows={g.methods.map(m => [m.method, m.signups, m.verified, m.savers, m.subscribers])} /> : <p>No new signups in this period.</p>}
      </Panel>
      <Outcomes report={g} />
    </div>
  </>;
}

function retention(count: number, total: number) {
  return total ? fmt(count) + " of " + fmt(total) + " · " + rate(count, total) : "—";
}

export function Engagement({ report: g }: Props) {
  const { current: c, previous: p } = g;
  return <>
    <div className="ar-cards">
      <Stat name="Active people" value={fmt(c.active)}>{fmt(p.active)} prior · {fmt(c.opens)} page opens</Stat>
      <Stat name="Multiple days" value={rate(c.repeat, c.active)}>{fmt(c.repeat)} of {fmt(c.active)} active people</Stat>
      <Stat name="Used a tool" value={fmt(c.contributors)}>{fmt(p.contributors)} in the prior period</Stat>
      <Stat name="Phone users" value={fmt(c.phone)}>{fmt(c.desktop)} on desktop · devices can overlap</Stat>
    </div>
    <div className="ar-grid">
      <Panel title="Tools people use" note="Each person counts once per tool. Uses count successful requests, which can include several requests per task.">
        {g.features.length ? <Table name="Tool use" headers={["Tool", "People", "Prior people", "Uses"]}
          rows={g.features.map(f => [featureLabel(f.tool), f.people, f.prior, f.uses])} /> : <p>No tool use recorded.</p>}
        <Link className="nl-secondary" href="/admin/usage">Explore screens and unfinished tasks <ArrowRight size={15} /></Link>
      </Panel>
      <Panel title="Who comes back?" note="By signup week starting Monday in UTC. Return windows cover days 7–13 and 30–59 after signup. Only people with the full window since recording began are eligible.">
        {g.cohorts.length ? <Table name="Return activity" headers={["Week of", "Joined", "Week two", "Month two"]}
          rows={g.cohorts.map(w => [w.week, w.size, retention(w.returned14, w.eligible14), retention(w.returned60, w.eligible60)])} />
          : <p>No new signups in this period.</p>}
        <p>A dash means nobody is eligible yet. Choose a longer period to see older groups. The first and last weeks can be partial.</p>
      </Panel>
    </div>
    <Trend days={g.days} />
  </>;
}

const changeNames = {
  activated: "Became active or resumed", ended: "Left active status", trial: "Entered trial", payment_issue: "Became past due or unpaid",
};
export function Subscriptions({ report: g, admins }: Props) {
  const p = g.plans;
  const money = (value: number, currency: string) => new Intl.NumberFormat("en-US", {
    style: "currency", currency, currencyDisplay: "code", minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(value);
  return <>
    <div className="ar-cards">
      <Stat name="Total users now" value={fmt(p.people)}><Link href={users(admins, "all")}>View users</Link></Stat>
      <Stat name="Stripe Premium now" value={fmt(p.subscribers)}><Link href={users(admins, "subscribed")}>{rate(p.subscribers, p.people)} of users</Link></Stat>
      <Stat name="Trials now" value={fmt(p.trials)}><Link href={users(admins, "trial")}>{fmt(p.endingTrials)} end in 7 days</Link></Stat>
      <Stat name="Complimentary now" value={fmt(p.grants)}>Active without a Stripe plan</Stat>
    </div>
    <div className="ar-grid">
      <Panel title="Estimated monthly revenue" note="Current recorded prices for active Stripe Premium plans. Annual prices are divided by 12. Discounts, refunds, tax and actual collections aren’t reflected.">
        {p.rates.length ? <Table name="Monthly recurring estimates" headers={["Currency", "Priced plans", "Monthly total", "Of which ending"]}
          rows={p.rates.map(r => [r.currency, r.plans, money(r.monthly, r.currency), money(r.ending, r.currency)])} />
          : <p>No active Stripe Premium plans with a recorded price.</p>}
        <p>{fmt(p.monthly)} monthly · {fmt(p.annual)} annual · {fmt(p.unpriced)} excluded from the estimate for missing or unsupported prices</p>
      </Panel>
      <Panel title="Renewal risks" note="The latest Stripe status saved in Jarback. A scheduled cancellation still contributes to the estimate until active status ends.">
        <div className="ar-next">
          <Link href={users(admins, "delinquent")}><span>Past due or unpaid · {fmt(p.delinquent)}</span><ArrowRight /></Link>
          <Link href={users(admins, "ending")}><span>Active, set to end · {fmt(p.ending)}</span><ArrowRight /></Link>
        </div>
      </Panel>
    </div>
    <Panel title="Stripe status changes in this period" note={"Tracking began " + dateTime(g.trackingStart) + " UTC. Repeated changes by one person count separately. Leaving active status can include a payment issue or pause."}>
      {p.events.length ? <Table name="Stripe status changes" headers={["Change", "Distinct people", "Events"]}
        rows={p.events.map(e => [changeNames[e.change], e.people, e.times])} /> : <p>No Stripe status changes recorded in this period.</p>}
    </Panel>
  </>;
}
