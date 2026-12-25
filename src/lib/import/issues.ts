/**
 * Every row that needs a person's eye, or was left out, with the reason in plain words. Imports
 * never drop a row silently: it becomes a transaction or it is listed here.
 */
export interface IssueEntry { date: string; description: string; /** Always positive. Null when nobody knows yet. */ amount: number | null; direction: "in" | "out" }
export interface RowIssue {
  id: string;
  /** fix: can't be imported as it is. check: imported, but we worked something out. left: not a transaction. */
  kind: "fix" | "check" | "left";
  message: string;
  /** What the file says, so nobody has to open it. */
  original: string;
  /** Position in the table, for writing a correction back. Null when the file format has no such row. */
  row: number | null;
  entry: IssueEntry | null;
  /** Whether it is part of the import when nobody changes anything. */
  include: boolean;
}
export interface RowFix { include: boolean; entry: IssueEntry }
export type RowFixes = Record<string, RowFix>;

export const originalText = (cells: (string | null | undefined)[]) => cells.map((cell) => cell?.replace(/\s+/g, " ").trim()).filter(Boolean).join(" · ").slice(0, 300);
export const entryReady = (entry: IssueEntry) => /^\d{4}-\d{2}-\d{2}$/.test(entry.date) && !!entry.amount && entry.amount > 0 && entry.amount < 100_000_000;
export const openIssues = (issues: RowIssue[]) => issues.filter((issue) => issue.kind !== "left");
/** Left-out rows usually share a handful of reasons, so they are listed by reason. */
export function leftOut(issues: RowIssue[]) {
  const groups = new Map<string, RowIssue[]>();
  for (const issue of issues) if (issue.kind === "left") groups.set(issue.message, [...groups.get(issue.message) ?? [], issue]);
  return [...groups].map(([message, rows]) => ({ message, rows }));
}
