import type { SplitInput } from "./types";

/** Evidence used only by the finder. Raw bank references never leave the server. */
export type ImportEvidence = {
  hash: string;
  merchant?: string | null;
  source_identifier: string | null;
  originalRow: Record<string, unknown> | null;
};
export type MergeDetails = {
  description: string;
  date: string;
  merchantEntry: number;
  is_historical: boolean;
  splits: SplitInput[];
};
export type ReviewEntry = {
  splits?: (SplitInput & { name: string })[];
  merchant?: string;
  id: number;
  revision: string;
  created_at: string;
  sources: string[];
  date: string;
  description: string;
  total_amount: number;
  transaction_type: "expense" | "income";
  is_historical: boolean;
  account: string;
  envelopes: string[];
  tags: string[];
};
export type ScanEntry = ReviewEntry & {
  account_id: number | null;
  credit_card_id: number | null;
  merchant_group_id: number | null;
  merchant_override_id: number | null;
  imports: ImportEvidence[];
};
export type DuplicatePair = {
  entries: [ReviewEntry, ReviewEntry];
  reason: string;
  strength: "Strong match" | "Possible match";
  suggestedId: number | null;
};
export type DuplicateScan = {
  scanned: number;
  unassigned: number;
  pairs: DuplicatePair[];
};

/** One entry's envelopes, each with the tags that either entry has on that part. */
export function splitsWithBothTags(entry: ReviewEntry, other: ReviewEntry) {
  const left = [...(other.splits ?? [])];
  return (entry.splits ?? []).map(({ category_id, amount, tag_ids = [] }) => {
    const at = left.findIndex(
      (s) => s.category_id === category_id && s.amount === amount,
    );
    const same = at < 0 ? [] : (left.splice(at, 1)[0].tag_ids ?? []);
    return { category_id, amount, tag_ids: [...new Set([...tag_ids, ...same])] };
  });
}

const genericWords = new Set(
  "pending processing posted cleared purchase pos debit credit card payment transaction authorization authorised authorized hold ach recurring visa mastercard checkcard withdrawal deposit transfer from to online bank check atm sale".split(
    " ",
  ),
);
function words(description: string) {
  return (
    description
      .normalize("NFKD")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).filter((word) => !genericWords.has(word));
}
function evidence(t: ScanEntry) {
  const label = words(t.description);
  const references = new Map<string, Set<string>>();
  const batches = new Set<string>();
  const authorized = new Set<string>();
  const merchantLabels = new Set<string>();
  const hashes = new Set<string>();
  let pending = /\b(pending|authorization hold|pre-?auth)\b/i.test(
    t.description,
  );
  const add = (key: string, val: string) => {
    if (!references.has(key)) references.set(key, new Set());
    references.get(key)!.add(val);
  };
  for (const item of t.imports) {
    const merchant = words(item.merchant ?? "").join(" ");
    if (/\p{L}{2}/u.test(merchant)) merchantLabels.add(merchant);
    hashes.add(item.hash);
    if (item.source_identifier) batches.add(item.source_identifier);
    if (item.hash.startsWith("plaid:"))
      add("plaid", item.hash.split(":separate:")[0]);
    for (const [field, raw] of Object.entries(item.originalRow ?? {})) {
      const key = field.toLowerCase().replace(/[^a-z0-9]/g, "");
      const value = String(raw ?? "")
        .trim()
        .toLowerCase();
      if (
        ["fitid", "transactionid", "bankreference", "referencenumber"].includes(
          key,
        ) &&
        /^[a-z0-9-]{5,}$/i.test(value) &&
        /\d/.test(value)
      )
        add(key, value);
      if (key === "authorizeddate" && /^\d{4}-\d\d-\d\d$/.test(value))
        authorized.add(value);
      if (
        (["status", "transactionstatus"].includes(key) &&
          /^(pending|processing|authorized)$/.test(value)) ||
        (key === "pending" && value === "true")
      )
        pending = true;
    }
  }
  return {
    t,
    day: Date.parse(t.date) / 86400000,
    label: label.some((w) => /\p{L}{2}/u.test(w)) ? label.join(" ") : "",
    references,
    batches,
    hashes,
    authorized,
    merchantLabels,
    pending,
  };
}
type Evidence = ReturnType<typeof evidence>;
function intersects(a: Set<string>, b: Set<string>) {
  return [...a].some((x) => b.has(x));
}
function compare(a: Evidence, b: Evidence) {
  const days = b.day - a.day;
  let sharedRef = false;
  for (const [key, values] of a.references) {
    const other = b.references.get(key);
    if (!other) continue;
    if (intersects(values, other)) sharedRef = true;
    else if (key === "plaid" || (!a.pending && !b.pending)) return;
  }
  // A user can explicitly import a row as a separate purchase.
  if (
    [...a.hashes, ...b.hashes].some(
      (hash) =>
        hash.includes(":separate:") &&
        [a, b].every((row) =>
          [...row.hashes].some(
            (h) => h.split(":separate:")[0] === hash.split(":separate:")[0],
          ),
        ),
    )
  )
    return;
  const sameLabel = !!a.label && a.label === b.label;
  const sameMerchant =
    intersects(a.merchantLabels, b.merchantLabels) ||
    a.merchantLabels.has(b.label) ||
    b.merchantLabels.has(a.label) ||
    (a.t.merchant_override_id &&
      a.t.merchant_override_id === b.t.merchant_override_id) ||
    (!a.t.merchant_override_id &&
      !b.t.merchant_override_id &&
      a.t.merchant_group_id &&
      a.t.merchant_group_id === b.t.merchant_group_id);
  const authDay = days > 0 && b.authorized.has(a.t.date);
  const pendingCleared =
    (a.pending && !b.pending) || (days === 0 && b.pending && !a.pending);
  if (sharedRef)
    return {
      score: 4,
      reason: "Both imports carry the same bank transaction reference.",
    };
  if (!sameLabel && !sameMerchant) return;
  if (authDay)
    return {
      score: 3,
      reason:
        "The bank’s authorization date matches the earlier entry, and the merchant matches.",
    };
  if (pendingCleared)
    return {
      score: 3,
      reason:
        "One entry is marked pending and the other has a matching merchant and amount.",
    };
  if (!sameLabel || intersects(a.batches, b.batches) || a.pending !== b.pending)
    return;
  if (days === 0)
    return {
      score: 2,
      reason: "The transaction descriptions and dates match.",
    };
  // Without a bank reference or pending marker, require independent imports and
  // a detailed matching label. Only extend beyond one day across a weekend.
  if (!a.batches.size || !b.batches.size || a.label.split(" ").length < 2)
    return;
  const crossesWeekend = Array.from({ length: days }, (_, i) =>
    new Date((a.day + i + 1) * 86400000).getUTCDay(),
  ).some((d) => d === 0 || d === 6);
  if (days === 1 || crossesWeekend)
    return {
      score: 1,
      reason:
        "Separate imports have the same detailed description across a possible settlement delay.",
    };
}
function publicEntry(t: ScanEntry): ReviewEntry {
  const {
    account_id,
    credit_card_id,
    merchant_group_id,
    merchant_override_id,
    imports,
    ...entry
  } = t;
  return entry;
}
function matchBucket(row: ScanEntry) {
  return [
    row.account_id == null ? "card" : "bank",
    row.account_id ?? row.credit_card_id,
    row.transaction_type,
    Math.round(row.total_amount * 100),
  ].join(":");
}
export function scanDuplicates(
  rows: ScanEntry[],
  reviews: number[][],
): DuplicateScan {
  const ignored = new Map<number, Set<number>>();
  for (const ids of reviews)
    for (const id of ids) {
      const set = ignored.get(id) ?? new Set<number>();
      for (const other of ids) set.add(other);
      ignored.set(id, set);
    }
  let unassigned = 0;
  const buckets = new Map<string, Evidence[]>();
  for (const row of rows) {
    if ((row.account_id == null) === (row.credit_card_id == null)) {
      unassigned++;
      continue;
    }
    const key = matchBucket(row);
    if (!buckets.has(key)) buckets.set(key, []);
    const e = evidence(row);
    if (Number.isInteger(e.day)) buckets.get(key)!.push(e);
  }
  const candidates: {
    a: Evidence;
    b: Evidence;
    score: number;
    reason: string;
  }[] = [];
  const best = new Map<number, { score: number; count: number }>();
  for (const bucket of buckets.values()) {
    bucket.sort((a, b) => a.day - b.day || a.t.id - b.t.id);
    for (let i = 0; i < bucket.length; i++) {
      const a = bucket[i];
      for (
        let j = i + 1;
        j < bucket.length && bucket[j].day - a.day <= 5;
        j++
      ) {
        const b = bucket[j];
        if (ignored.get(a.t.id)?.has(b.t.id)) continue;
        const match = compare(a, b);
        if (!match) continue;
        candidates.push({ a, b, ...match });
        for (const { t } of [a, b]) {
          const old = best.get(t.id);
          if (!old || match.score > old.score)
            best.set(t.id, { score: match.score, count: 1 });
          else if (match.score === old.score) old.count++;
        }
      }
    }
  }
  const used = new Set<number>();
  const pairs: DuplicatePair[] = [];
  for (const { a, b, score, reason } of candidates.sort(
    (x, y) =>
      y.score - x.score ||
      y.b.day - x.b.day ||
      x.a.t.id - y.a.t.id ||
      x.b.t.id - y.b.t.id,
  )) {
    if (
      [a, b].some(
        ({ t }) =>
          used.has(t.id) ||
          (score < 4 &&
            (best.get(t.id)!.score > score || best.get(t.id)!.count > 1)),
      )
    )
      continue;
    used.add(a.t.id);
    used.add(b.t.id);
    pairs.push({
      entries: [publicEntry(a.t), publicEntry(b.t)],
      reason,
      strength: score >= 3 ? "Strong match" : "Possible match",
      suggestedId:
        a.pending !== b.pending
          ? (a.pending ? b : a).t.id
          : b.authorized.has(a.t.date) && a.day !== b.day
            ? b.t.id
            : null,
    });
  }
  return { scanned: rows.length, unassigned, pairs };
}

export type QueuedMatch = {
  entry: ReviewEntry;
  strength: DuplicatePair["strength"];
  reason: string;
};
export type QueuedMatches = Record<
  string,
  { revision: string; matches: QueuedMatch[] }
>;
/** Compare only across the queue/ledger boundary. Queue and ledger IDs are independent. */
export function queuedDuplicateMatches(
  queue: (ScanEntry & { ignored: number[] })[],
  ledger: ScanEntry[],
): QueuedMatches {
  const buckets = new Map<string, Evidence[]>();
  for (const row of ledger) {
    if ((row.account_id == null) === (row.credit_card_id == null)) continue;
    const key = matchBucket(row);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(evidence(row));
  }
  const result: QueuedMatches = {};
  for (const q of queue) {
    if ((q.account_id == null) === (q.credit_card_id == null)) continue;
    const a = evidence(q);
    const candidates = (buckets.get(matchBucket(q)) ?? [])
      .flatMap((b) => {
        if (
          q.ignored.includes(b.t.id) ||
          !Number.isInteger(a.day) ||
          !Number.isInteger(b.day) ||
          Math.abs(a.day - b.day) > 5
        )
          return [];
        if (
          b.t.imports.some((i) =>
            q.imports.some((j) => i.hash && i.hash === j.hash),
          )
        )
          return [];
        const match = a.day <= b.day ? compare(a, b) : compare(b, a);
        return match ? [{ b, ...match }] : [];
      })
      .sort((l, r) => r.score - l.score || l.b.t.id - r.b.t.id);
    const best = candidates.filter((c) => c.score === candidates[0]?.score);
    if (!best.length || (best.length > 1 && best[0].score < 3)) continue;
    result["queued-" + q.id] = {
      revision: q.revision,
      matches: best.map((c) => ({
        entry: publicEntry(c.b.t),
        reason: c.reason,
        strength: c.score >= 3 ? "Strong match" : "Possible match",
      })),
    };
  }
  return result;
}
