import {
  alreadyKnown,
  evidence,
  overWeekend,
  publicEntry,
  sameLabel,
  sameMerchant,
  splitsWithEveryTag,
  type Evidence,
  type MergeDetails,
  type ReviewEntry,
  type ScanEntry,
} from "./duplicate-review";
import type { Category } from "./types";

/**
 * likely    the evidence says it's one transaction
 * possible  the evidence fits one transaction, and two just as well
 * weak      only the amount is the same, a day apart at most
 */
export type Likelihood = "likely" | "possible" | "weak";
export type GroupEntry = ReviewEntry & {
  imported: boolean;
  pending: boolean;
  hasAccount: boolean;
  hasMerchant: boolean;
};
export type DuplicateGroup = {
  key: string;
  likelihood: Likelihood;
  /** Why they're here, the best reason first. */
  reasons: string[];
  entries: GroupEntry[];
  /** The entry that's best to keep. */
  keep: number;
};
export type DuplicateScan = { scanned: number; groups: DuplicateGroup[] };
export type GroupMerge = MergeDetails & {
  /** The entry whose account or card the merged one gets. */
  accountEntry: number;
};

const MOST_IN_GROUP = 20;
const LEVEL = { likely: 3, possible: 2, weak: 1 } as const;
interface Relation {
  level: Likelihood;
  reason: string;
  /** Two real ones are about as likely, so a group with this pair is only possible. */
  unsure?: boolean;
  /** Several days apart. Only counts when nothing closer fits either one. */
  far?: boolean;
}

const place = ({ account_id, credit_card_id }: ScanEntry) =>
  account_id != null
    ? `account-${account_id}`
    : credit_card_id != null
      ? `card-${credit_card_id}`
      : null;
const isImported = (t: ScanEntry) => t.imports.length > 0;
/** Money that moves between accounts is in both, and neither one is a copy. */
const movesMoney = (t: ScanEntry) =>
  !!t.system ||
  /\b(transfer|xfer|autopay|(card|online|mobile|e-?)\s?payment|payment\s+(thank|received))\b/i.test(
    t.description,
  );

/** Rows of one file or one bank update are different transactions. People reuse file
 * names, so a name only counts as the same file when both came in around the same time. */
function sameImport(a: ScanEntry, b: ScanEntry) {
  return a.imports.some((x) =>
    b.imports.some((y) => {
      if (!x.source_identifier || x.source_identifier !== y.source_identifier)
        return false;
      if (/^(automatic import|history:)/i.test(x.source_identifier)) return true;
      const apart = Math.abs(
        Date.parse(x.import_date ?? "") - Date.parse(y.import_date ?? ""),
      );
      return !(apart > 30 * 60 * 1000);
    }),
  );
}
/** "Harbor Cafe" and "SQ *HARBOR CAFE 118 DENVER": every word of the shorter one is in the other. */
function alikeNames(a: Evidence, b: Evidence) {
  const words = [a, b]
    .map((e) => e.label.split(" ").filter((word) => /\p{L}{3}/u.test(word)))
    .sort((x, y) => x.length - y.length);
  return (
    words[0].some((word) => word.length > 3) &&
    words[0].every((word) => words[1].includes(word))
  );
}

/** What connects two entries with the same amount and direction. `a` is the earlier one. */
function relate(a: Evidence, b: Evidence): Relation | undefined {
  const days = b.day - a.day;
  const known = alreadyKnown(a, b);
  if (known === "two") return;
  const label = sameLabel(a, b);
  const sure = label || sameMerchant(a, b);
  const named = sure || alikeNames(a, b);
  const typed = [a, b].filter((e) => !isImported(e.t)).length;
  const when =
    days === 0 ? "on the same day" : days === 1 ? "a day apart" : `${days} days apart`;
  const same = `${label ? "Same name" : sure ? "Same merchant" : "Similar name"} and amount, ${when}.`;
  const [here, there] = [place(a.t), place(b.t)];
  const elsewhere = !!here && !!there && here !== there;
  if (known)
    return {
      level: elsewhere && !named ? "possible" : "likely",
      reason: "The bank gave them the same reference number.",
    };
  // Somebody who typed two different names meant two things.
  const unnamed = (): Relation | undefined =>
    days > 1 || (typed === 2 && a.label && b.label)
      ? undefined
      : { level: "weak", reason: `Only the amount is the same, ${when}.` };
  if (elsewhere) {
    if (days > 1 || sameImport(a.t, b.t) || movesMoney(a.t) || movesMoney(b.t))
      return;
    return named
      ? {
          level: "possible",
          unsure: true,
          reason: `${same} They’re in different accounts, so one may be in the wrong place.`,
        }
      : unnamed();
  }
  if (sure && days > 0 && b.authorized.has(a.t.date))
    return {
      level: "likely",
      reason:
        "Same merchant and amount. The bank says the later one was approved on the earlier one’s date.",
    };
  if (sure && ((a.pending && !b.pending) || (days === 0 && b.pending && !a.pending)))
    return {
      level: "likely",
      reason:
        "Same merchant and amount. One was still pending, and the other is from after it went through.",
    };
  if (sameImport(a.t, b.t)) return;
  // The bank already finished the first one, so a pending one after it is new.
  if (!typed && a.pending !== b.pending) return;
  if (!named) {
    // Few purchases share an amount like $18.42 on one day, and people type names their own way.
    if (typed === 1 && days <= 1 && Math.round(a.t.total_amount * 100) % 100)
      return {
        level: "possible",
        reason: `The exact same amount, ${when}, under different names. One was typed in and the other was imported.`,
      };
    return typed ? unnamed() : undefined;
  }
  const one = `${same} One was typed in and the other was imported.`;
  if (days === 0) {
    if (typed === 1) return { level: "likely", reason: one };
    if (typed === 2)
      return {
        level: "possible",
        unsure: true,
        reason: `${same} Both were typed in.`,
      };
    return {
      level: label ? "likely" : "possible",
      unsure: !label,
      reason: `${same} They came from separate imports.`,
    };
  }
  if (days === 1) {
    if (typed === 1)
      return {
        // A bank's date is never before the purchase.
        level: sure && !isImported(a.t) ? "likely" : "possible",
        reason: one,
      };
    return typed
      ? undefined
      : {
          level: "possible",
          unsure: true,
          reason: `${same} They came from separate imports.`,
        };
  }
  if (typed === 1 && !isImported(a.t))
    return {
      level: "possible",
      far: true,
      reason: `${same} One was typed in, and banks often take a few days.`,
    };
  if (!typed && label && a.label.includes(" ") && overWeekend(a, b))
    return {
      level: "possible",
      far: true,
      reason: `${same} They came from separate imports, with a weekend between them.`,
    };
}

function groupEntry(e: Evidence): GroupEntry {
  return {
    ...publicEntry(e.t),
    imported: isImported(e.t),
    pending: e.pending,
    hasAccount: place(e.t) !== null,
    hasMerchant: !!(e.t.merchant_override_id || e.t.merchant_group_id),
  };
}
/** Settled before pending, then the one that says the most, then the oldest. */
function bestToKeep(entries: GroupEntry[]) {
  const order = [
    (e: GroupEntry) => !e.pending,
    (e: GroupEntry) => e.hasAccount,
    (e: GroupEntry) => e.imported,
    (e: GroupEntry) => e.envelopes.length > 0,
  ];
  return [...entries].sort((a, b) => {
    for (const has of order)
      if (has(a) !== has(b)) return has(a) ? -1 : 1;
    return a.id - b.id;
  })[0].id;
}

/** Puts entries that may be one transaction together, every copy at once. */
export function findDuplicateGroups(
  rows: ScanEntry[],
  reviews: number[][],
): DuplicateScan {
  const settled = new Map<number, Set<number>>();
  for (const ids of reviews)
    for (const id of ids) {
      const set = settled.get(id) ?? new Set<number>();
      for (const other of ids) set.add(other);
      settled.set(id, set);
    }
  const buckets = new Map<string, Evidence[]>();
  for (const row of rows) {
    const e = evidence(row);
    if (!Number.isInteger(e.day)) continue;
    const key = `${row.transaction_type}:${Math.round(row.total_amount * 100)}`;
    buckets.set(key, [...(buckets.get(key) ?? []), e]);
  }
  const groups: DuplicateGroup[] = [];
  for (const bucket of buckets.values())
    groups.push(...groupBucket(bucket, settled));
  const lastDay = (g: DuplicateGroup) => g.entries[g.entries.length - 1].date;
  const round = (g: DuplicateGroup) =>
    Number(Math.round(g.entries[0].total_amount * 100) % 100 === 0);
  return {
    scanned: rows.length,
    groups: groups.sort(
      (a, b) =>
        LEVEL[b.likelihood] - LEVEL[a.likelihood] ||
        // A plain $20 twice says the least.
        (a.likelihood === "weak" ? round(a) - round(b) : 0) ||
        lastDay(b).localeCompare(lastDay(a)) ||
        b.entries[0].id - a.entries[0].id,
    ),
  };
}

function groupBucket(bucket: Evidence[], settled: Map<number, Set<number>>) {
  type Edge = Relation & { a: Evidence; b: Evidence; days: number };
  const edges: Edge[] = [];
  const between = new Map<string, Edge>();
  const pair = (a: Evidence, b: Evidence) =>
    a.t.id < b.t.id ? `${a.t.id}-${b.t.id}` : `${b.t.id}-${a.t.id}`;
  bucket.sort((a, b) => a.day - b.day || a.t.id - b.t.id);
  for (let i = 0; i < bucket.length; i++)
    for (let j = i + 1; j < bucket.length; j++) {
      const [a, b] = [bucket[i], bucket[j]];
      if (b.day - a.day > 5) break;
      if (settled.get(a.t.id)?.has(b.t.id)) continue;
      const relation = relate(a, b);
      if (!relation) continue;
      const edge = { ...relation, a, b, days: b.day - a.day };
      edges.push(edge);
      between.set(pair(a, b), edge);
    }
  const closer = new Map<Evidence, number>();
  for (const { a, b, level, far } of edges)
    if (level !== "weak" && !far)
      for (const e of [a, b]) closer.set(e, (closer.get(e) ?? 0) + 1);
  const farCount = new Map<Evidence, number>();
  for (const { a, b, far } of edges)
    if (far) for (const e of [a, b]) farCount.set(e, (farCount.get(e) ?? 0) + 1);
  const lonely = (e: Evidence) => !closer.get(e) && farCount.get(e) === 1;

  const finished: DuplicateGroup[] = [];
  const used = new Set<Evidence>();
  for (const level of ["likely", "possible", "weak"] as const) {
    const member = new Map<Evidence, Evidence[]>();
    const open = edges
      .filter(
        (e) =>
          e.level === level &&
          !used.has(e.a) &&
          !used.has(e.b) &&
          (!e.far || (lonely(e.a) && lonely(e.b))),
      )
      .sort(
        (x, y) => x.days - y.days || y.b.day - x.b.day || x.a.t.id - y.a.t.id || x.b.t.id - y.b.t.id,
      );
    const join = (x: Evidence[], y: Evidence[]) => {
      // Every two of them have to fit. One ruled out keeps the groups apart.
      const fits = x.every((p) =>
        y.every((q) => {
          const edge = between.get(pair(p, q));
          return !!edge && (level === "weak" || edge.level !== "weak");
        }),
      );
      if (!fits || x.length + y.length > MOST_IN_GROUP) return;
      const both = [...x, ...y];
      for (const e of both) member.set(e, both);
    };
    // Closest pairs first. That way two coffees that were each typed in and imported become two pairs.
    for (const { a, b } of open)
      if (!member.has(a) && !member.has(b)) join([a], [b]);
    // Then the extra copies. An amount alone never makes a group of more than two.
    if (level !== "weak")
      for (const { a, b } of open) {
        const [x, y] = [member.get(a) ?? [a], member.get(b) ?? [b]];
        if (x !== y) join(x, y);
      }
    for (const group of new Set(member.values())) {
      for (const e of group) used.add(e);
      const inside = group
        .flatMap((x, i) => group.slice(i + 1).map((y) => between.get(pair(x, y))!))
        .sort((x, y) => LEVEL[y.level] - LEVEL[x.level] || x.days - y.days);
      const entries = group
        .sort((x, y) => x.day - y.day || x.t.id - y.t.id)
        .map(groupEntry);
      finished.push({
        key: entries.map((e) => `${e.id}-${e.revision}`).join("/"),
        likelihood:
          level === "likely" && inside.some((e) => e.unsure) ? "possible" : level,
        reasons: [...new Set(inside.map((e) => e.reason))].slice(0, 3),
        entries,
        keep: bestToKeep(entries),
      });
    }
  }
  return finished;
}

/** What the kept entry will say unless somebody changes it: its own details, with what
 * it's missing filled in from the others. */
export function mergedDetails(entries: GroupEntry[], keep: number): GroupMerge {
  const kept = entries.find((e) => e.id === keep)!;
  const order = [kept, ...entries.filter((e) => e !== kept)];
  const historical = entries.every((e) => e.is_historical);
  const withSplits = order.filter((e) => e.splits?.length);
  // Older spending may sit in an envelope that it never took money from.
  const split =
    withSplits.find((e) => historical || !e.is_historical) ?? withSplits[0];
  return {
    description: kept.description,
    date: kept.date,
    is_historical: historical,
    merchantEntry: (order.find((e) => e.hasMerchant) ?? kept).id,
    accountEntry: (order.find((e) => e.hasAccount) ?? kept).id,
    splits: split ? splitsWithEveryTag(split, entries) : [],
  };
}

/** How envelopes change: every merged entry's money goes back, then the one that stays takes its own. */
export function mergeImpact(
  merged: ReviewEntry[],
  details: Pick<MergeDetails, "splits" | "is_historical">,
  categories: Pick<Category, "id" | "name" | "is_system">[],
) {
  const known = new Map(categories.map((c) => [c.id, c]));
  const change = new Map<number, number>();
  const add = (splits: MergeDetails["splits"], sign: number) => {
    for (const { category_id, amount } of splits)
      change.set(
        category_id,
        (change.get(category_id) ?? 0) + Math.round(amount * 100) * sign,
      );
  };
  const takes = merged[0].transaction_type === "income" ? 1 : -1;
  for (const entry of merged)
    if (!entry.is_historical) add(entry.splits ?? [], -takes);
  if (!details.is_historical) add(details.splits, takes);
  return [...change]
    .filter(([id, cents]) => cents && known.has(id) && !known.get(id)!.is_system)
    .map(([id, cents]) => ({ id, name: known.get(id)!.name, amount: cents / 100 }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
