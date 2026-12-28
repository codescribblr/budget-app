/**
 * Lively, a health savings account, splits what a transaction is over two columns: "Contribution"
 * in one and the employer in the other. It has no status column. A row that has not posted yet has
 * "Pending" in front of its name.
 */
const NAMES = { date: "date", name: "transaction name", type: "transaction type", detail: "transaction description 1", amount: "amount" };
export type LivelyColumns = Record<keyof typeof NAMES, number>;

/** Where Lively's columns are, or null when these are not the headings of a Lively file. */
export function livelyColumns(headings: string[] | undefined): LivelyColumns | null {
  const plain = (headings ?? []).map((heading) => (heading ?? "").trim().toLowerCase().replace(/\s+/g, " "));
  const found = Object.entries(NAMES).map(([key, heading]) => [key, plain.indexOf(heading)] as const);
  return found.every(([, index]) => index >= 0) ? Object.fromEntries(found) as LivelyColumns : null;
}

/** "Contribution - Employer", or the name alone when the detail adds nothing. */
export function livelyDescription(name = "", detail = ""): string {
  const [one, other] = [name.trim(), detail.trim()];
  return one && other && one !== other ? `${one} - ${other}` : one || other;
}

/** Why a row is not a transaction yet, going by Lively's own labels and never by the employer's name. */
export function livelyStanding(name = "", type = ""): "pending" | "declined" | null {
  const label = `${name} ${type}`;
  return /\b(?:declined|cancell?ed|rejected)\b/i.test(label) ? "declined" : /\b(?:pending|scheduled|processing)\b/i.test(label) ? "pending" : null;
}
