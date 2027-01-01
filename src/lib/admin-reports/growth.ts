import type { ReliabilityReport } from "./reliability";

export const ranges = ["1", "7", "30", "90", "365"] as const;
export type Range = (typeof ranges)[number];

export function reportWindow(range: Range, clock = new Date()) {
  const until = clock.getTime();
  // At exactly midnight the current day hasn't started contributing yet.
  const day = 86_400_000;
  const from = (Math.floor((until - 1) / day) + 1 - Number(range)) * day;
  return {
    start: new Date(from).toISOString(), end: clock.toISOString(),
    previous: new Date(from - (until - from)).toISOString(),
  };
}

type Totals = {
  signups: number; active: number; repeat: number; contributors: number;
  opens: number; phone: number; desktop: number;
};
export interface Growth {
  current: Totals;
  previous: Totals;
  usageStart: string | null;
  trackingStart: string;
  days: { day: string; active: number | null; signups: number; savers: number | null }[];
  newUsers: { verified: number; completed: number; saved: number; subscribers: number; unverifiedDay: number };
  methods: { method: string; signups: number; verified: number; savers: number; subscribers: number }[];
  cohorts: { week: string; size: number; eligible14: number; returned14: number; eligible60: number; returned60: number }[];
  features: { tool: string; people: number; uses: number; prior: number }[];
  campaigns: { source: string; medium: string; campaign: string; landing: string; visits: number;
    starts: number; confirmed: number; completed: number; subscribers: number }[];
  plans: {
    people: number; subscribers: number; monthly: number; annual: number; trials: number;
    endingTrials: number; grants: number; delinquent: number; ending: number; unpriced: number;
    rates: { currency: string; plans: number; monthly: number; ending: number }[];
    events: { change: "activated" | "ended" | "trial" | "payment_issue"; times: number; people: number }[];
  };
  mail: { mine: boolean; configured: boolean; ready: boolean; pending: number; retrying: number;
    sent: number; review: number; lastSent: string | null };
}

export interface Reports {
  period: ReturnType<typeof reportWindow>;
  admins: boolean;
  growth: Growth | null;
  reliability: ReliabilityReport | null;
}

export function rate(value: number, total: number) {
  if (!total) return "—";
  const pct = value * 100 / total;
  if (pct > 0 && pct < 0.1) return "<0.1%";
  if (pct < 100 && pct > 99.9) return ">99.9%";
  return Number(pct.toFixed(1)) + "%";
}

export function csvCell(value: unknown) {
  const raw = String(value ?? "");
  const safe = typeof value === "string" && /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
}

// One rectangular sheet with labeled series, so date and scope stay attached to every row.
// Explicit allowlist keeps future account or delivery fields out of the export.
export function reportCSV({ period, admins, growth: g, reliability: r }: Reports) {
  const rows: unknown[][] = [["startUtc", "endExclusiveUtc", "previousStartUtc", "includesAdmins", "series", "group", "metric", "value"]];
  const add = (series: string, group: string, data: object) => {
    for (const [key, value] of Object.entries(data)) {
      if (typeof value === "number") rows.push([period.start, period.end, period.previous, admins, series, group, key, value]);
    }
  };
  if (g) {
    add("activity", "current", g.current);
    add("activity", "previous", g.previous);
    add("signupOutcomes", "current", g.newUsers);
    add("plansNow", "all", g.plans);
    g.days.forEach(row => add("daily", row.day, row));
    g.methods.forEach(row => add("signupMethod", row.method, row));
    g.features.forEach(row => add("tool", row.tool, row));
    g.cohorts.forEach(row => add("signupWeek", row.week, row));
    g.plans.rates.forEach(row => add("monthlyEstimate", row.currency, row));
    g.plans.events.forEach(row => add("planChange", row.change, row));
    g.campaigns.forEach(row => add("campaign", [row.source, row.medium, row.campaign, row.landing].join(" | "), row));
  }
  if (r) {
    for (const period of ["current", "previous"] as const) {
      add("reliability", period, r[period]);
      add("feedback", period, r[period].feedback);
    }
    r.devices.forEach(row => add("device", row.device, row));
    r.releases.forEach(row => add("release", row.release, row));
    r.issues.forEach(row => add("issue", [row.page, row.target, row.category, row.status, row.kind, row.lastRelease, row.lastSeen].join(" | "), row));
    r.slowActions.forEach(row => add("slowAction", row.target, row));
  }
  return rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
