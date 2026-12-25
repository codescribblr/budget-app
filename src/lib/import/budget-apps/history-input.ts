import { z } from "zod";
import { isDate } from "@/lib/setup/schedule";

/** What the server accepts, kept beside the code that builds it so tests can hold the two together. */
export const recordId = z.number().int().positive();
const id = recordId, amount = z.number().positive().max(999_999_999);
export const historyInput = z.object({
  budgetId: z.number(), importId: z.string().uuid(), app: z.string().regex(/^[a-z]{2,20}$/), last: z.boolean().optional(),
  rows: z.array(z.object({
    hash: z.string().min(8).max(200), date: z.string().refine(isDate), description: z.string().trim().min(1).max(500), type: z.enum(["income", "expense"]), amount,
    accountId: id.optional(), cardId: id.optional(), tags: z.array(z.string().max(200)).max(12),
    splits: z.array(z.union([z.object({ amount, categoryId: id }).strict(), z.object({ amount, archive: z.string().trim().min(1).max(100) }).strict(), z.object({ amount, system: z.enum(["income", "transfer"]) }).strict()])).min(1).max(60),
    original: z.record(z.string().max(80), z.string().max(1500)),
  })).min(1).max(500),
});
