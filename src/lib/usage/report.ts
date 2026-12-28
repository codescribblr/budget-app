import type { Cadence } from "@/lib/new-look";
import { checkinSteps } from "@/lib/checkins";
import { featureLabels, pageLabels, usageFeatures, type UsageFeature, type UsagePage } from "./names";

/** What the database adds up (migrations 176 and 177). Totals only. */
export interface UsageReport {
  firstDay: string;
  started: string | null;
  turnedOff: number;
  people: number;
  cameBack: number;
  activeDays: number;
  visits: { all: number; phone: number; desktop: number; modern: number; classic: number };
  days: { day: string; phone: number; desktop: number }[];
  pages: { page: string; opens: number; people: number; firsts: number }[];
  next: { page: string; next: string; times: number }[];
  features: { feature: string; uses: number; people: number; cameBack: number }[];
  flows: Record<"fund" | "import" | "review", [opened: number, finished: number]>;
  setups: { status: "draft" | "guided" | "skipped" | "complete"; step: string | null; times: number }[];
  checkins: { cadence: Cadence; done: boolean; lastStep: string | null; times: number }[];
  envelopes: { looks: number; people: number; opened: number; withoutBuying: number };
  changes: { kind: "envelopes" | "accounts" | "loans_and_assets"; who: "person" | "bank" | "agent" | "app" | "unknown"; times: number }[];
  requests: { agents: number; apps: number };
  /** The reader's own envelopes, and nobody else's. */
  mine: { category_id: number; name: string; looks: number; last_looked: string | null; purchases: number }[];
}

// These two come from records the app already keeps about AI use, so nothing extra is sent.
const fromAiRecords = { assistant: "Ask the assistant", ai_envelope_picks: "Have AI pick envelopes" };
const features: Record<string, string> = { ...featureLabels, ...fromAiRecords };

export const pageLabel = (page: string) => pageLabels[page as UsagePage] ?? page;
export const featureLabel = (feature: string) => features[feature as UsageFeature] ?? feature;

export function unusedFeatures(report: Pick<UsageReport, "features">) {
  const used = new Set(report.features.map((item) => item.feature));
  return [...usageFeatures, ...Object.keys(fromAiRecords)].filter((feature) => !used.has(feature)).map(featureLabel);
}

/** Every day in the period, including the quiet ones. */
export function everyDay(report: Pick<UsageReport, "firstDay" | "days">, count: number) {
  const found = new Map(report.days.map((day) => [day.day, day]));
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(`${report.firstDay}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + index);
    const day = date.toISOString().slice(0, 10);
    return found.get(day) ?? { day, phone: 0, desktop: 0 };
  });
}

/** A long period is easier to read by week than as hundreds of thin lines. The newest week is always a full one. */
export function byWeek(days: UsageReport["days"]) {
  const weeks: UsageReport["days"] = [];
  days.forEach((day, index) => {
    if (!index || (days.length - index) % 7 === 0) weeks.push({ ...day });
    else {
      const week = weeks[weeks.length - 1];
      week.phone += day.phone;
      week.desktop += day.desktop;
    }
  });
  return weeks;
}

const setupSteps: Record<string, string> = {
  start: "Getting started", about: "About you", how: "How envelopes work", boost: "A head start", home: "Your household",
  life: "Your life", list: "Your categories", bring: "Your old budget", better: "Your old budget", accounts: "Accounts", cards: "Cards",
  income: "Income", bills: "Bills", spending: "Everyday spending", yearly: "Once-a-year costs", gaps: "Anything missing",
  plan: "Your plan", fund: "First money in", done: "Last step",
};
export const setupStep = (step: string | null) => (step && setupSteps[step]) || "Another step";

/** Each thing people start, how often it's finished, and where the rest stopped. */
export function startedAndFinished(report: Pick<UsageReport, "flows" | "setups" | "checkins">) {
  const rows: { name: string; note: string; started: number; finished: number; stopped: { at: string; times: number }[] }[] = [];
  const setups = report.setups.filter((item) => item.status === "draft" || item.status === "complete");
  rows.push({
    name: "Set up a budget", note: "Guided questions, start to finish",
    started: setups.reduce((sum, item) => sum + item.times, 0),
    finished: setups.filter((item) => item.status === "complete").reduce((sum, item) => sum + item.times, 0),
    stopped: setups.filter((item) => item.status === "draft").map((item) => ({ at: setupStep(item.step), times: item.times })),
  });
  const flows = [
    ["import", "Import a file", "Chose a file, then saved it to review"],
    ["review", "Review purchases", "Opened an import, then approved some of it"],
    ["fund", "Put money in envelopes", "Opened Allocate paycheck, then saved it"],
  ] as const;
  for (const [key, name, note] of flows) rows.push({ name, note, started: report.flows[key][0], finished: report.flows[key][1], stopped: [] });
  for (const cadence of ["daily", "weekly", "monthly"] as const) {
    const found = report.checkins.filter((item) => item.cadence === cadence);
    rows.push({
      name: `${cadence[0].toUpperCase()}${cadence.slice(1)} check-in`, note: "Did one step, then all of them",
      started: found.reduce((sum, item) => sum + item.times, 0),
      finished: found.filter((item) => item.done).reduce((sum, item) => sum + item.times, 0),
      stopped: found.filter((item) => !item.done).map((item) => ({ at: checkinSteps(cadence, true).find((step) => step.key === item.lastStep)?.label ?? "Another step", times: item.times })),
    });
  }
  return rows;
}
