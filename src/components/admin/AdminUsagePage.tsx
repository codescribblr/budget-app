"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { featureLabel, pageLabel } from "@/lib/usage/names";
import { byWeek, everyDay, startedAndFinished, unusedFeatures, type UsageReport } from "@/lib/usage/report";
import { cn } from "@/lib/utils";

const periods = [["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["365", "Last year"]] as const;
const groups = [["everyone", "Everyone"], ["others", "Everyone but me"]] as const;
const number = new Intl.NumberFormat("en-US");
const times = (count: number, one: string, many = `${one}s`) => `${number.format(count)} ${count === 1 ? one : many}`;
const share = (part: number, whole: number) => whole ? `${Math.round((part / whole) * 100)}%` : "0%";
const shortDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Only counts the days since recording began, so a new start doesn't look like a quiet month. */
function perWeek(data: UsageReport, days: number) {
  if (!data.people) return "None in this period";
  const recorded = Math.ceil((Date.now() - Date.parse(data.started!)) / 86_400_000);
  const each = data.visits.all / data.people / (Math.max(1, Math.min(days, recorded)) / 7);
  return `About ${each.toFixed(each < 10 ? 1 : 0)} a week per person`;
}

/** Answers questions about how people use the app, from totals alone. See docs/USAGE_TRACKING.md. */
export function AdminUsagePage() {
  const [days, setDays] = useState("30");
  const [who, setWho] = useState("everyone");
  const [report, setReport] = useState<{ days: number; data: UsageReport } | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState("loading");
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    fetch(`/api/admin/usage?${new URLSearchParams({ days, who, zone })}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        setReport({ days: Number(days), data: await response.json() });
        setState("ready");
      })
      .catch(() => { if (!controller.signal.aborted) setState("failed"); });
    return () => controller.abort();
  }, [days, who, attempt]);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 [--desktop:#f47230] [--phone:#257de0] dark:[--desktop:#e76624] dark:[--phone:#338ced]">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold">How people use the app</h1>
          <p className="mt-1 text-sm text-muted-foreground">Totals only. We never record names, amounts or anything typed.</p>
        </div>
        <div className="flex gap-2">
          <Picker label="Period" value={days} onChange={setDays} options={periods} />
          <Picker label="Who to include" value={who} onChange={setWho} options={groups} />
        </div>
      </div>
      <p role="status" className="sr-only">{state === "loading" ? "Loading the numbers" : ""}</p>
      {state === "failed" && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-sm">
          <span>{report ? "We couldn’t update the numbers. These are from before." : "We couldn’t load the numbers."}</span>
          <Button variant="outline" size="sm" onClick={() => setAttempt((count) => count + 1)}>Try again</Button>
        </div>
      )}
      {report
        ? <div aria-busy={state === "loading"} className={cn("space-y-6 transition-opacity motion-reduce:transition-none", state === "loading" && "opacity-60")}><Answers {...report} /></div>
        : state === "loading" && <Bones />}
    </div>
  );
}

function Picker({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: readonly (readonly [string, string])[] }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="min-w-0 flex-1 md:w-44 md:flex-none"><SelectValue /></SelectTrigger>
      <SelectContent>{options.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent>
    </Select>
  );
}

function Answers({ days, data }: { days: number; data: UsageReport }) {
  const [every, setEvery] = useState(false), [everyTool, setEveryTool] = useState(false);
  const unused = unusedFeatures(data), tools = everyTool ? data.features : data.features.slice(0, 12), pages = every ? data.pages : data.pages.slice(0, 8);
  const starts = data.pages.filter((page) => page.firsts).sort((a, b) => b.firsts - a.firsts).slice(0, 8);
  if (!data.started) {
    return (
      <Card><CardContent>
        <p className="font-medium">Nothing recorded yet</p>
        <p className="mt-1 text-sm text-muted-foreground">Numbers show up here soon after someone opens the app.</p>
      </CardContent></Card>
    );
  }
  return (
    <>
      {data.people === 1 && <p className="rounded-lg border p-4 text-sm">Only one person is counted here, so these numbers are all about them.</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="People" value={number.format(data.people)} note={`${number.format(data.cameBack)} came back another day`} />
        <Tile label="Visits" value={number.format(data.visits.all)} note={perWeek(data, days)} />
        <Tile label="On a phone" value={share(data.visits.phone, data.visits.all)} note={`${number.format(data.visits.desktop)} on a desktop`} />
        <Tile label="In the new look" value={share(data.visits.modern, data.visits.all)} note={`${number.format(data.visits.classic)} used classic`} />
      </div>

      <Section title="How often do people visit?" note="A visit ends after 30 minutes without doing anything.">
        <VisitChart weekly={days > 90} rows={days > 90 ? byWeek(everyDay(data, days)) : everyDay(data, days)} />
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="What do they open first?" note="The first page of each visit.">
          <Bars unit="visit" rows={starts.map((page) => ({ id: page.page, name: pageLabel(page.page), value: page.firsts }))} />
        </Section>
        <Section title="What do they do next?" note="After opening the page you pick."><NextPages data={data} /></Section>
      </div>

      <Section title="Which pages do they open?" note="How many times each page was opened, and how long it was on screen.">
        <Bars unit="time" rows={pages.map((page) => ({ id: page.page, name: pageLabel(page.page), note: `${times(page.people, "person", "people")}, ${page.minutes >= 1 ? times(page.minutes, "minute") : "under a minute"}`, value: page.opens }))} />
        {data.pages.length > 8 && <Button variant="outline" size="sm" className="mt-4" onClick={() => setEvery(!every)}>{every ? "Show fewer" : `Show all ${data.pages.length}`}</Button>}
      </Section>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Section title="What do they tap?" note="The buttons and links used most on the page you pick."><Taps data={data} /></Section>
        <Section title="What didn’t work?" note="Times the app couldn’t save or load something, or a page broke.">
          {data.trouble.length > 0
            ? <Table head={["What happened", "Times", "People"]} rows={data.trouble.map((item) => [`${item.target ? featureLabel(item.target) : "The page broke"}, on ${pageLabel(item.page)}`, item.times, item.people])} />
            : <Nothing />}
        </Section>
      </div>

      <Section title="What do they start but not finish?" note="How many got to the end, and where the others stopped.">
        <ul className="grid gap-x-10 gap-y-6 md:grid-cols-2">
          {startedAndFinished(data).map((row) => (
            <li key={row.name}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="font-medium">{row.name}</span>
                <span className="shrink-0 tabular-nums">{row.started ? `${number.format(row.finished)} of ${number.format(row.started)} finished` : "Not started"}</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--phone)_18%,transparent)]" aria-hidden="true">
                <div className="h-full rounded-full bg-[var(--phone)]" style={{ width: share(row.finished, row.started) }} />
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {row.note}.{row.stopped.length > 0 && ` Stopped at: ${row.stopped.map((stop) => `${stop.at} (${stop.times})`).join(", ")}.`}
              </p>
            </li>
          ))}
        </ul>
      </Section>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Section title="Which tools do they use?" note="“Came back” means they used it on more than one day.">
          {tools.length > 0
            ? <Table head={["Tool", "Times", "People", "Came back"]} rows={tools.map((item) => [featureLabel(item.feature), item.uses, item.people, item.cameBack])} />
            : <Nothing />}
          {data.features.length > 12 && <Button variant="outline" size="sm" className="mt-4" onClick={() => setEveryTool(!everyTool)}>{everyTool ? "Show fewer" : `Show all ${data.features.length}`}</Button>}
          {unused.length > 0 && <p className="mt-4 text-sm text-muted-foreground"><span className="font-medium text-foreground">Nobody used:</span> {unused.join(", ")}.</p>}
        </Section>
        <div className="space-y-6">
          <Section title="Who changed the numbers?" note="Each time a balance changed, and who or what did it."><WhoChanged data={data} /></Section>
          <Section title="Which envelopes do people look at?" note={`${times(data.envelopes.looks, "look")} in all. ${number.format(data.envelopes.withoutBuying)} of them were at envelopes with no purchases in this period.`}>
            {data.mine.length > 0
              ? <Table head={["Your envelopes", "You looked", "Purchases"]} rows={data.mine.slice(0, 12).map((item) => [item.name, item.looks, item.purchases])} />
              : <Nothing />}
            <p className="mt-3 text-xs text-muted-foreground">This list is from your own budget. Nobody else can see it, and you can’t see theirs.</p>
          </Section>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        Recording began {new Date(data.started).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}.{" "}
        Setup, check-ins, AI use and balance changes come from records the app already keeps, so those can go back further.
      </p>
    </>
  );
}

function Section({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <Card className="min-w-0 gap-4">
      <CardHeader className="px-4 sm:px-6"><CardTitle role="heading" aria-level={2} className="leading-snug">{title}</CardTitle><CardDescription>{note}</CardDescription></CardHeader>
      <CardContent className="px-4 sm:px-6">{children}</CardContent>
    </Card>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-xl border bg-card p-4 shadow-sm">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-3xl font-semibold">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{note}</p>
    </div>
  );
}

const Nothing = () => <p className="text-sm text-muted-foreground">Nothing in this period.</p>;

function Bars({ rows, unit }: { rows: { id: string; name: string; note?: string; value: number; quiet?: boolean }[]; unit: string }) {
  const most = Math.max(1, ...rows.map((row) => row.value));
  if (!rows.length) return <Nothing />;
  return (
    <ul className="space-y-3">
      {rows.map((row) => (
        <li key={row.id} className="grid grid-cols-[minmax(0,9.5rem)_1fr_auto] items-center gap-3 text-sm sm:grid-cols-[minmax(0,12rem)_1fr_auto]">
          <span className="min-w-0"><span className="block">{row.name}</span>{row.note && <span className="block text-xs text-muted-foreground">{row.note}</span>}</span>
          <span aria-hidden="true"><span className={cn("block h-3 min-w-1 rounded-r", row.quiet ? "bg-muted-foreground/50" : "bg-[var(--phone)]")} style={{ width: `${(row.value / most) * 100}%` }} /></span>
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
    <table className="w-full text-sm">
      <thead><tr className="border-b text-xs text-muted-foreground">{head.map((name, index) => <th key={name} scope="col" className={cn("pb-2 font-medium", index ? "pl-3 text-right" : "text-left")}>{name}</th>)}</tr></thead>
      <tbody>
        {rows.map(([name, ...values], place) => (
          <tr key={`${place} ${name}`} className="border-b last:border-0">
            <th scope="row" className="py-2 text-left font-normal">{name}</th>
            {values.map((value, index) => <td key={head[index + 1]} className={cn("py-2 pl-3 text-right tabular-nums", !value && "text-muted-foreground")}>{number.format(value)}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const kinds = [["envelopes", "Envelopes"], ["accounts", "Accounts and cards"], ["loans_and_assets", "Loans, homes and cars"]] as const;
const makers = [["person", "People"], ["bank", "Bank"], ["agent", "AI agents"], ["app", "The app"], ["unknown", "Not known"]] as const;

function WhoChanged({ data }: { data: UsageReport }) {
  const count = (kind: string, who: string) => data.changes.find((item) => item.kind === kind && item.who === who)?.times ?? 0;
  const shown = makers.filter(([who]) => who !== "unknown" || data.changes.some((item) => item.who === who));
  return (
    <>
      <Table head={["What changed", ...shown.map(([, name]) => name)]} rows={kinds.map(([kind, name]) => [name, ...shown.map(([who]) => count(kind, who))])} />
      <p className="mt-3 text-xs text-muted-foreground">
        “AI agents” includes other apps connected with a key. Connected agents asked for something {times(data.requests.agents, "time")} and other apps {times(data.requests.apps, "time")}, counting the last 90 days at most.
        {shown.length > 4 && " “Not known” is from before we kept track."}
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
          <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-[var(--phone)]" />Phone</span>
          <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-[var(--desktop)]" />Desktop</span>
        </div>
        <p id={hint} aria-live="polite" className="tabular-nums text-muted-foreground">
          {row ? <><span className="font-medium text-foreground">{name(row.day)}</span>: {row.phone} on a phone, {row.desktop} on a desktop</> : `Busiest ${weekly ? "week" : "day"}: ${times(most, "visit")}`}
        </p>
      </div>
      <div className="flex gap-2">
        <div className="relative h-44 w-6 shrink-0 text-right text-xs tabular-nums text-muted-foreground" aria-hidden="true">
          {Array.from({ length: top / step + 1 }, (_, index) => <span key={index} className="absolute right-0 translate-y-1/2" style={{ bottom: `${(index * step / top) * 100}%` }}>{number.format(index * step)}</span>)}
        </div>
        <div className="min-w-0 flex-1">
          <div
            role="group" tabIndex={0} aria-label={`Visits by ${weekly ? "week" : "day"}. Use the arrow keys to read each one.`} aria-describedby={hint}
            className={cn("relative flex h-44 items-stretch rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring", rows.length > 60 ? "gap-px" : "gap-0.5 md:gap-1.5")}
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
                {item.desktop > 0 && <span className={cn("block w-full max-w-6 rounded-t-[3px] bg-[var(--desktop)]", item.phone > 0 && "mb-0.5")} style={{ height: `${(item.desktop / top) * 100}%` }} />}
                {item.phone > 0 && <span className={cn("block w-full max-w-6 bg-[var(--phone)]", !item.desktop && "rounded-t-[3px]")} style={{ height: `${(item.phone / top) * 100}%` }} />}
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
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{["People", "Visits", "On a phone", "In the new look"].map((label) => (
        <div key={label} className="rounded-xl border bg-card p-4 shadow-sm"><p className="text-sm text-muted-foreground">{label}</p><Skeleton className="mt-2 h-8 w-16 motion-reduce:animate-none" /><Skeleton className="mt-2 h-3 w-28 motion-reduce:animate-none" /></div>
      ))}</div>
      <Section title="How often do people visit?" note="A visit ends after 30 minutes without doing anything."><Skeleton className="h-56 w-full motion-reduce:animate-none" /></Section>
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="What do they open first?" note="The first page of each visit."><Skeleton className="h-48 w-full motion-reduce:animate-none" /></Section>
        <Section title="What do they do next?" note="After opening the page you pick."><Skeleton className="h-48 w-full motion-reduce:animate-none" /></Section>
      </div>
    </div>
  );
}
