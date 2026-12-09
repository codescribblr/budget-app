"use client";
import { useState } from "react";
import Link from "next/link";
import { BrandLogo } from "@/components/brand-logo";
import {
  ArrowRight,
  FlaskConical,
  Moon,
  Sun,
} from "lucide-react";
import { useTheme } from "next-themes";
import {
  summarizeBudgetReview,
  type ReportTransaction,
} from "@/lib/budget-review";
import {
  periodLabels,
  reportDates,
  type ReportDefinition,
} from "@/lib/ai/report-definition";
import { NativeSelect } from "@/components/new-look/native-select";
import { ReportBlocks } from "@/components/new-look/assistant/report";

const definition: ReportDefinition = {
  title: "Where your money goes",
  description:
    "Income, spending, and the envelopes behind your everyday purchases.",
  period: "half",
  blocks: [
    { source: "totals", view: "metrics", title: "At a glance" },
    { source: "envelopes", view: "donut", title: "Spending by envelope" },
    { source: "merchants", view: "bars", title: "Top merchants" },
    { source: "trend", view: "line", title: "Income and spending over time" },
    { source: "flow", view: "diagram", title: "Money flow" },
  ],
};
const today = "2026-11-28";
const categories = [
  "Housing",
  "Groceries",
  "Getting around",
  "Eating out",
  "Leisure",
  "Income",
].map((name, i) => ({
  name,
  id: i + 1,
  current_balance: 0,
  monthly_amount: 0,
}));
const months = [
  "2026-06",
  "2026-07",
  "2026-08",
  "2026-09",
  "2026-10",
  "2026-11",
];
const records: ReportTransaction[] = months.flatMap((month, m) =>
  categories.map((c, i) => {
    const amount = Math.round(
      [1450, 580, 320, 240, 160, 3500][i] * (1 + ((m * 7 + i * 3) % 6) * 0.04),
    );
    return {
      id: 10 * m + i,
      date: month + "-06",
      transaction_type: i === 5 ? "income" : "expense",
      total_amount: amount,
      merchant_name: [
        "Oak Street rent",
        "Corner Market",
        "Metro Transit",
        "Park Café",
        "The Playhouse",
        "Payroll",
      ][i],
      splits: [{ category_id: c.id, amount }],
    };
  }),
);
export function SampleReport() {
  const [period, setPeriod] = useState<"month" | "quarter" | "half">("half"),
    [envelope, setEnvelope] = useState("");
  const { resolvedTheme, setTheme } = useTheme();
  const range = reportDates(period, today, definition);
  const data = summarizeBudgetReview(
    records.filter((r) => r.date >= range.start && r.date <= range.end),
    categories,
    range,
    null,
    months.filter((m) => m >= range.start.slice(0, 7)),
    false,
    envelope ? Number(envelope) : null,
  );
  return (
    <main className="new-look ba-preview">
      <header>
        <span>
          <BrandLogo className="h-7" />
        </span>
        <button
          className="ba-icon"
          aria-label="Switch light or dark theme"
          onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
        >
          {resolvedTheme === "dark" ? <Sun /> : <Moon />}
        </button>
      </header>
      <div className="ba-report-page">
        <div className="nl-page-heading">
          <div>
            <p className="nl-eyebrow">
              <FlaskConical size={13} /> Sample budget · local preview
            </p>
            <h1>{definition.title}</h1>
            <p>{definition.description}</p>
          </div>
          <Link className="nl-primary" href="/new/assistant">
            Open assistant <ArrowRight size={15} />
          </Link>
        </div>
        <div className="ba-filters">
          <label>
            Period{" "}
            <NativeSelect
              value={period}
              onChange={(e) => setPeriod(e.target.value as typeof period)}
            >
              {(["month", "quarter", "half"] as const).map((p) => (
                <option key={p} value={p}>
                  {periodLabels[p]}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label>
            Envelope{" "}
            <NativeSelect
              value={envelope}
              onChange={(e) => setEnvelope(e.target.value)}
            >
              <option value="">All envelopes</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          </label>
        </div>
        <p className="ba-range">
          {data.totals.count} sample transactions · {range.start} to {range.end}
        </p>
        <ReportBlocks definition={definition} data={data} />
      </div>
    </main>
  );
}
