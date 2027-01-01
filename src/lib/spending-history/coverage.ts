import { daysIn, median, type SpendingLedger } from "./ledger";

/** Why a month does or doesn't count in an average. */
export type MonthState =
  | "counted"
  /** The budget had no transactions yet. */
  | "before"
  /** The history starts partway through it. */
  | "partial"
  | "empty"
  /** Nothing is recorded near its end, so an import is probably missing. */
  | "unfinished";

export type CoverageNote =
  | { kind: "empty"; month: number }
  | { kind: "partial"; month: number }
  | { kind: "unfinished"; month: number; latest: string }
  | { kind: "thin"; month: number; count: number; usual: number }
  | { kind: "quiet"; month: number; source: { kind: "account" | "card"; id: number }; usual: number };

export interface Coverage {
  /** One for each complete month, oldest first. */
  states: MonthState[];
  /** The newest month that counts, or -1. */
  last: number;
  notes: CoverageNote[];
}

/** A missing import or an unfinished month can look just like a trend, so find them first. */
export function readCoverage({ months, recorded }: SpendingLedger): Coverage {
  const complete = months.slice(0, -1), { first, latest } = recorded;
  const states = complete.map((month, i): MonthState => {
    if (!first || first.slice(0, 7) > month) return "before";
    if (first > `${month}-01` && first.slice(0, 7) === month) return "partial";
    if (!recorded.counts[i]) return "empty";
    // Something in a later month means this one is behind us.
    if (latest?.slice(0, 7) === month && Number(latest.slice(8)) < daysIn(month) - 4) return "unfinished";
    return "counted";
  });
  const counted = states.flatMap((state, i) => (state === "counted" ? [i] : []));
  const notes: CoverageNote[] = states.flatMap((state, month): CoverageNote[] =>
    state === "empty" || state === "partial" ? [{ kind: state, month }] : state === "unfinished" ? [{ kind: state, month, latest: latest! }] : [],
  );
  const usual = median(counted.map((i) => recorded.counts[i]));
  if (usual >= 10)
    for (const month of counted)
      if (recorded.counts[month] < usual * 0.4) notes.push({ kind: "thin", month, count: recorded.counts[month], usual });
  for (const { counts, ...source } of recorded.sources)
    counted.forEach((month, i) => {
      const before = counted.slice(Math.max(0, i - 3), i).map((m) => counts[m]);
      const normal = median(before);
      // A card somebody stopped using goes quiet for good. Only the newest month asks about that.
      const cameBack = counts.slice(month + 1).some(Boolean);
      if (!counts[month] && before.length === 3 && normal >= 3 && (cameBack || i === counted.length - 1))
        notes.push({ kind: "quiet", month, source, usual: normal });
    });
  return { states, last: counted.at(-1) ?? -1, notes: notes.sort((a, b) => b.month - a.month) };
}
