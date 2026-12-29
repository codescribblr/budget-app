import type { CategoryReview } from "./categorization";

type NewIds = Map<number, number>;

/** The restored records these saved IDs became. Any that weren't restored are left out. */
export const restoredIds = (saved: number[] | null | undefined, ids: NewIds) => (saved ?? []).flatMap((id) => ids.get(id) ?? []);

/**
 * What a person decided about a waiting import, pointing at the restored envelopes, account and tags.
 * Null when they need to review it again, because the backup doesn't have an envelope or account they chose.
 * The computer's suggestion is left out: a backup can be edited, and this is saved past the check that
 * keeps people from writing one (see migration 151).
 */
export function restoreCategoryReview(
  saved: CategoryReview | null | undefined,
  ids: { categories: NewIds; accounts: NewIds; creditCards: NewIds; tags: NewIds },
  userId: string,
): CategoryReview | null {
  if ((saved?.state !== "reviewed" && saved?.state !== "skipped") || !Array.isArray(saved.patch?.splits)) return null;
  const { state, merchant, forceImport, savedAt, patch } = saved;
  const splits = patch.splits.flatMap((split) => {
    const category_id = ids.categories.get(split.category_id);
    return category_id ? [{ ...split, category_id, ...(split.tag_ids && { tag_ids: restoredIds(split.tag_ids, ids.tags) }) }] : [];
  });
  const account_id = ids.accounts.get(patch.account_id ?? 0) ?? null;
  const credit_card_id = ids.creditCards.get(patch.credit_card_id ?? 0) ?? null;
  const lost = splits.length < patch.splits.length || (patch.account_id && !account_id) || (patch.credit_card_id && !credit_card_id);
  if (state === "reviewed" && lost) return null;
  return {
    state, merchant, forceImport: !!forceImport, actor: userId, savedAt, suggestion: null,
    patch: { ...patch, account_id, credit_card_id, tag_ids: restoredIds(patch.tag_ids, ids.tags), splits },
  };
}
