import { z } from "zod";
import type { Category, TransactionWithSplits } from "./types";
import { allTags } from "./split-tags";

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(value);
    return (
      value >= "0001-01-01" &&
      Number.isFinite(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === value
    );
  }, "Choose a valid date.");
export const correctionPatchSchema = z
  .object({
    date: date.optional(),
    account_id: id.nullable().optional(),
    credit_card_id: id.nullable().optional(),
    transaction_type: z.enum(["expense", "income"]).optional(),
    is_historical: z.boolean().optional(),
    // null takes the envelope away.
    category_id: id.nullable().optional(),
    add_tag_ids: z.array(id).min(1).max(100).optional(),
  })
  .strict()
  .refine(
    (patch) => Object.keys(patch).length > 0,
    "Choose at least one correction.",
  )
  .refine(
    (patch) =>
      (patch.account_id !== undefined) === (patch.credit_card_id !== undefined),
    "Choose one account or card.",
  )
  .refine(
    (patch) => !(patch.account_id != null && patch.credit_card_id != null),
    "Choose one account or card.",
  );
export const correctionRequestSchema = z
  .object({
    expectedBudgetId: id,
    operationId: z.uuid(),
    records: z
      .array(z.object({ id, revision: z.uuid() }).strict())
      .min(1)
      .max(100)
      .refine(
        (rows) => new Set(rows.map((row) => row.id)).size === rows.length,
        "Select each transaction once.",
      ),
    patch: correctionPatchSchema,
  })
  .strict();
export type TransactionCorrection = z.infer<typeof correctionPatchSchema>;
export type CorrectionRecord = Pick<
  TransactionWithSplits,
  | "id"
  | "revision"
  | "description"
  | "date"
  | "total_amount"
  | "account_id"
  | "credit_card_id"
  | "transaction_type"
  | "is_historical"
  | "splits"
  | "tags"
>;
export type CorrectionResult = {
  updated: number;
  transactionIds: number[];
  records: { id: number; revision: string }[];
};

type Parts = { category_id: number; amount: number }[];

/** What correct_transactions saves as the parts. One envelope takes the whole
 * amount, but parts with their own tags stay apart so each tag keeps its amount. */
function correctedParts(
  record: CorrectionRecord,
  category: number | null | undefined,
): Parts {
  if (category === undefined) return record.splits;
  if (category === null) return [];
  return record.splits.some((split) => split.tags?.length)
    ? record.splits.map(({ amount }) => ({ category_id: category, amount }))
    : [{ category_id: category, amount: record.total_amount }];
}

/** Several envelopes that a change of envelope would make into one. */
export const combinesSplits = (
  record: CorrectionRecord,
  patch: TransactionCorrection,
) =>
  patch.category_id !== undefined &&
  new Set(record.splits.map((split) => split.category_id)).size > 1;

export function correctionChanges(
  record: CorrectionRecord,
  patch: TransactionCorrection,
) {
  return Object.entries(patch)
    .filter(([key, value]) => {
      if (key === "category_id") {
        const parts = correctedParts(record, patch.category_id);
        return (
          parts.length !== record.splits.length ||
          parts.some((p, i) => p.category_id !== record.splits[i].category_id)
        );
      }
      if (key === "add_tag_ids") {
        const whole = new Set(record.tags?.map((tag) => tag.id));
        return patch.add_tag_ids!.some((tag) => !whole.has(tag));
      }
      const previous = record[key as keyof CorrectionRecord];
      return (previous ?? null) !== value;
    })
    .map(([field, after]) => ({
      field,
      before:
        field === "category_id"
          ? record.splits.map((split) => split.category_id)
          : field === "add_tag_ids"
            ? allTags(record).map((tag) => tag.id)
            : (record[field as keyof CorrectionRecord] ?? null),
      after,
    }));
}

/** Mirror save_transaction_command: reverse the old effect and apply the new
 * one; historical transactions and system categories never move envelope money. */
export function correctionImpact(
  records: CorrectionRecord[],
  patch: TransactionCorrection,
  categories: Pick<Category, "id" | "name" | "is_system">[],
) {
  const deltas = new Map<number, number>();
  const known = new Map(categories.map((c) => [c.id, c]));
  const apply = (
    parts: Parts,
    t: Pick<CorrectionRecord, "is_historical" | "transaction_type">,
    direction: 1 | -1,
  ) => {
    if (t.is_historical) return;
    const sign = (t.transaction_type === "income" ? 1 : -1) * direction;
    for (const part of parts) {
      const category = known.get(part.category_id);
      if (!category || category.is_system) continue;
      deltas.set(
        category.id,
        (deltas.get(category.id) ?? 0) +
          Math.round(Number(part.amount) * 100) * sign,
      );
    }
  };
  for (const record of records) {
    apply(record.splits, record, -1);
    apply(correctedParts(record, patch.category_id), { ...record, ...patch }, 1);
  }
  return [...deltas]
    .filter(([, cents]) => cents !== 0)
    .map(([id, cents]) => ({
      id,
      name: known.get(id)!.name,
      amount: cents / 100,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
