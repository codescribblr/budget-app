"use client";
import { useState } from "react";
import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  CalendarClock,
  Check,
  List,
  LockKeyhole,
  MessageSquare,
  SlidersHorizontal,
  TrendingUp,
} from "lucide-react";
import {
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { BudgetReview } from "@/lib/budget-review";
import { money } from "@/lib/new-look";
import {
  periodLabels,
  type ReportDefinition,
  type ReportPeriod,
  type SavedReport,
  type Cadence,
} from "@/lib/ai/report-definition";
import { useBudget } from "../budget-context";
import { NativeSelect } from "../native-select";
import { useResourceVersion } from "../use-resource-version";
import { PageSkeleton } from "../page-skeleton";
import { assistantRequest, useAssistantRead } from "./use-assistant-read";
import { Retry } from "./workspace";

type ReportResponse = {
  report: SavedReport;
  definition: ReportDefinition;
  data: BudgetReview;
  period: ReportPeriod;
  envelope: number | null;
  options: { id: number; name: string }[];
};
type Block = ReportDefinition["blocks"][number];
const monthLabel = (s: string) =>
  new Date(s + "-01T12:00:00").toLocaleDateString(undefined, {
    month: "short",
    year: "2-digit",
  });
const shortDate = (s: string) =>
  new Date(s + "T12:00:00").toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const color = (i: number) => "var(--chart-" + ((i % 10) + 1) + ")";
function DataTable({
  headers,
  rows,
}: {
  headers: string[];
  rows: (string | number)[][];
}) {
  return (
    <div className="ba-table-wrap">
      <table>
        <thead>
          <tr>
            {headers.map((h) => (
              <th scope="col" key={h}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, j) =>
                j === 0 ? (
                  <th key={j} scope="row">
                    {v}
                  </th>
                ) : (
                  <td key={j}>{v}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function ReportBlock({ block, data }: { block: Block; data: BudgetReview }) {
  const [table, setTable] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const view = table ? "table" : block.view;
  const { incoming, expenses, count } = data.totals;
  const metrics = [
    { label: "Money in", value: incoming, icon: ArrowDownLeft },
    { label: "Money out", value: expenses, icon: ArrowUpRight },
    { label: "Net flow", value: incoming - expenses, icon: TrendingUp },
  ];
  const ranking = (
    block.source === "merchants" ? data.merchants : data.categories
  ).filter((row) => row.expenses > 0);
  const visible = expanded ? ranking : ranking.slice(0, 6);
  const slices = ranking
    .slice(0, 6)
    .map((r) => ({ name: r.name, expenses: r.expenses }));
  if (ranking.length > 6)
    slices.push({
      name: "Other spending",
      expenses: ranking.slice(6).reduce((n, r) => n + r.expenses, 0),
    });
  const sum = slices.reduce((n, r) => n + r.expenses, 0);
  let content;
  if (block.source === "totals" || block.source === "flow") {
    if (view === "table")
      content = (
        <DataTable
          headers={["Measure", "Amount"]}
          rows={metrics.map((m) => [m.label, money(m.value)])}
        />
      );
    else
      content = (
        <div className={view === "diagram" ? "ba-flow" : "ba-metrics"}>
          {metrics.map((m, i) => (
            <div key={m.label} className="ba-measure">
              <span>
                <m.icon size={16} />
                {m.label}
              </span>
              <strong>{money(m.value)}</strong>
              {view === "diagram" && i < 2 && (
                <i aria-hidden="true">{i === 0 ? "−" : "="}</i>
              )}
            </div>
          ))}
        </div>
      );
  } else if (!count) {
    content = (
      <p className="ba-empty">No activity matches this period and envelope.</p>
    );
  } else if (block.source === "trend") {
    content =
      view === "table" ? (
        <DataTable
          headers={["Month", "Money in", "Money out"]}
          rows={data.months.map((m) => [
            monthLabel(m.month),
            money(m.incoming),
            money(m.expenses),
          ])}
        />
      ) : (
        <>
          <div className="ba-legend">
            <span>
              <i style={{ background: color(0) }} /> Money in
            </span>
            <span>
              <i style={{ background: color(1) }} /> Money out
            </span>
          </div>
          <div className="ba-line">
            <ResponsiveContainer width="100%" height={200}>
              <LineChart
                data={data.months}
                margin={{ top: 12, right: 18, bottom: 4, left: 0 }}
              >
                <CartesianGrid
                  vertical={false}
                  stroke="var(--border)"
                  strokeDasharray="3 5"
                />
                <XAxis
                  dataKey="month"
                  tickFormatter={monthLabel}
                  minTickGap={24}
                  tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  width={56}
                  tickFormatter={(n) =>
                    new Intl.NumberFormat(undefined, {
                      notation: "compact",
                      style: "currency",
                      currency: "USD",
                    }).format(n)
                  }
                  tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  labelFormatter={(value) => monthLabel(String(value))}
                  formatter={(value) => money(Number(value))}
                  contentStyle={{
                    background: "var(--card)",
                    borderColor: "var(--border)",
                    borderRadius: 10,
                  }}
                />
                <Line
                  name="Money in"
                  dataKey="incoming"
                  stroke={color(0)}
                  strokeWidth={3}
                  dot={{ r: 3 }}
                  isAnimationActive={false}
                />
                <Line
                  name="Money out"
                  dataKey="expenses"
                  stroke={color(1)}
                  strokeWidth={3}
                  dot={{ r: 3 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </>
      );
  } else if (!ranking.length) {
    content = <p className="ba-empty">No spending in this selection.</p>;
  } else if (view === "table") {
    content = (
      <DataTable
        headers={[
          block.source === "merchants" ? "Merchant" : "Envelope",
          "Spending",
          "Share",
        ]}
        rows={ranking.map((r) => [
          r.name,
          money(r.expenses),
          Math.round((r.expenses / sum) * 100) + "%",
        ])}
      />
    );
  } else if (view === "donut") {
    const selected = slices.find((r) => r.name === highlight);
    content = (
      <div className="ba-distribution">
        <div className="ba-ring">
          <ResponsiveContainer width="100%" height={190}>
            <PieChart>
              <Pie
                data={slices}
                dataKey="expenses"
                nameKey="name"
                innerRadius={66}
                outerRadius={85}
                paddingAngle={2}
                stroke="none"
                isAnimationActive={false}
                onClick={(_, i) => setHighlight(slices[i]?.name ?? null)}
              >
                {slices.map((r, i) => (
                  <Cell
                    key={i}
                    fill={color(i)}
                    opacity={selected && selected.name !== r.name ? 0.4 : 1}
                  />
                ))}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
          <div>
            <small>{selected ? "Selected" : "Total spent"}</small>
            <strong>{money(selected?.expenses ?? sum)}</strong>
          </div>
        </div>
        <div className="ba-legend-list">
          {slices.map((r, i) => (
            <button
              key={i}
              aria-pressed={highlight === r.name}
              onClick={() => setHighlight(highlight === r.name ? null : r.name)}
            >
              <i style={{ background: color(i) }} />
              <span>{r.name}</span>
              <b>{Math.round((r.expenses / sum) * 100)}%</b>
            </button>
          ))}
        </div>
      </div>
    );
  } else {
    content = (
      <>
        <div className="ba-bars">
          {visible.map((r, i) => (
            <div key={i}>
              <span>{r.name}</span>
              <strong>{money(r.expenses)}</strong>
              <i>
                <b
                  style={{
                    width: (r.expenses / ranking[0].expenses) * 100 + "%",
                    background: color(i),
                  }}
                />
              </i>
            </div>
          ))}
        </div>
        {ranking.length > 6 && (
          <button className="ba-text" onClick={() => setExpanded(!expanded)}>
            {expanded ? "Show fewer" : "Show all " + ranking.length}
          </button>
        )}
      </>
    );
  }
  return (
    <section className={"nl-panel ba-block ba-block-" + block.source}>
      <div className="ba-block-title">
        <h2>{block.title}</h2>
        {block.view !== "table" && (
          <button
            className="ba-text"
            aria-pressed={table}
            onClick={() => setTable(!table)}
          >
            <List size={14} />
            {table ? "Chart" : "Table"}
          </button>
        )}
      </div>
      {content}
    </section>
  );
}
export function ReportBlocks({
  definition,
  data,
}: {
  definition: ReportDefinition;
  data: BudgetReview;
}) {
  return (
    <div className="ba-blocks">
      {definition.blocks.map((block, i) => (
        <ReportBlock
          key={i + block.source + block.view}
          block={block}
          data={data}
        />
      ))}
    </div>
  );
}

export function PrivateReport({ id }: { id: string }) {
  const { data: budget, today } = useBudget();
  const version = useResourceVersion("transactions", "envelopes");
  const [filter, setFilter] = useState<{ period?: string; envelope?: string }>(
    {},
  );
  const [saving, setSaving] = useState(false),
    [failure, setFailure] = useState("");
  const budgetId = budget!.identity.activeAccountId;
  const params = new URLSearchParams({
    budget: String(budgetId),
    today,
    ...filter,
  });
  const url = "/api/ai/workspace/reports/" + encodeURIComponent(id);
  const result = useAssistantRead<ReportResponse>(
    url + "?" + params,
    String(version),
  );
  // Keep the heading and filters mounted while a new selection loads.
  const [last, setLast] = useState<ReportResponse>();
  if (result.data && last !== result.data) setLast(result.data);
  if (result.error && !result.data)
    return <Retry message={result.error} retry={result.refresh} />;
  const current = result.data ?? last;
  if (!current)
    return result.error ? (
      <Retry message={result.error} retry={result.refresh} />
    ) : (
      <PageSkeleton view="assistant-report" />
    );
  const { report, definition, options } = current;
  async function schedule(cadence: Cadence | null) {
    setSaving(true);
    setFailure("");
    try {
      await assistantRequest(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          budget: budgetId,
          cadence,
          expectedDue: report.next_review,
        }),
      });
      result.refresh();
    } catch (err) {
      setFailure(
        err instanceof Error ? err.message : "Could not save schedule.",
      );
      result.refresh();
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="ba-report-page">
      <Link className="ba-back" href="/new/assistant">
        <ArrowLeft size={15} /> Assistant workspace
      </Link>
      <div className="nl-page-heading">
        <div>
          <p className="nl-eyebrow">
            <LockKeyhole size={12} /> Private report
          </p>
          <h1>{definition.title}</h1>
          <p>{definition.description}</p>
        </div>
        <Link
          className="nl-secondary"
          href={
            "/new/assistant?" +
            (report.chatRemoved
              ? ""
              : "conversation=" + report.conversation_id + "&") +
            "report=" +
            report.id
          }
        >
          <MessageSquare size={15} />{" "}
          {report.chatRemoved ? "Ask about this report" : "Conversation"}
        </Link>
      </div>
      <div className="ba-filters">
        <SlidersHorizontal size={17} />
        <label>
          Period{" "}
          <NativeSelect
            value={filter.period ?? definition.period}
            onChange={(e) => setFilter({ ...filter, period: e.target.value })}
          >
            {Object.entries(periodLabels)
              .filter(([k]) => k !== "custom" || definition.period === "custom")
              .map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
          </NativeSelect>
        </label>
        <label>
          Envelope{" "}
          <NativeSelect
            value={filter.envelope ?? definition.envelopeId ?? "all"}
            onChange={(e) => setFilter({ ...filter, envelope: e.target.value })}
          >
            <option value="all">All envelopes</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </NativeSelect>
        </label>
      </div>
      {result.error && <Retry message={result.error} retry={result.refresh} />}
      {result.data ? (
        <>
          <p className="ba-range">
            {shortDate(result.data.data.period.start!)} –{" "}
            {shortDate(result.data.data.period.end!)} ·{" "}
            {result.data.data.totals.count} recorded transactions
          </p>
          <ReportBlocks definition={definition} data={result.data.data} />
        </>
      ) : (
        !result.error && (
          <PageSkeleton view="assistant-report" heading={false} />
        )
      )}
      <section className="nl-panel ba-schedule">
        <CalendarClock size={21} />
        <div>
          <h2>Review schedule</h2>
          <p>
            {report.next_review
              ? "Next review " + shortDate(report.next_review)
              : "Add a recurring check-in to your assistant tasks."}
          </p>
        </div>
        <NativeSelect
          aria-label="Review schedule"
          value={report.cadence ?? ""}
          disabled={saving}
          onChange={(e) => void schedule((e.target.value as Cadence) || null)}
        >
          <option value="">Off</option>
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
        </NativeSelect>
        {report.cadence &&
          report.next_review &&
          report.next_review <= today && (
            <button
              className="nl-secondary"
              disabled={saving}
              onClick={() => void schedule(report.cadence)}
            >
              <Check size={15} /> Mark reviewed
            </button>
          )}
        {saving && <small role="status">Saving…</small>}
        {failure && <p role="alert">{failure}</p>}
      </section>
    </div>
  );
}
