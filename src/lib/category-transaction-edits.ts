/** Previous calendar day for an ISO date, without UTC timezone shifts. */
export function previousCalendarDay(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;

  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  date.setDate(date.getDate() - 1);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export interface CategorySplitAmount {
  category_id: number;
  amount: number;
  tag_ids?: number[]; // Tags on this part only
}

function splitSignature(splits: CategorySplitAmount[]): string {
  const totals = new Map<number, number>();
  for (const split of splits) {
    const cents = Math.round(Number(split.amount) * 100);
    const safeCents = Number.isFinite(cents) ? cents : 0;
    totals.set(split.category_id, (totals.get(split.category_id) ?? 0) + safeCents);
  }

  return Array.from(totals.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([categoryId, cents]) => `${categoryId}:${cents}`)
    .join('|');
}

const tagKey = (tagIds: number[] = []) => [...new Set(tagIds)].sort((a, b) => a - b).join(',');

function splitRowSignature(splits: CategorySplitAmount[], withTags: boolean): string {
  return splits
    .map((split) => {
      const cents = Math.round(Number(split.amount) * 100);
      return `${split.category_id}:${Number.isFinite(cents) ? cents : 0}${withTags ? `:${tagKey(split.tag_ids)}` : ''}`;
    })
    .sort()
    .join('|');
}

/**
 * True when the stored split rows themselves changed, even if category totals did not.
 * Their tags only count when `next` says what they should be.
 */
export function splitRowsDiffer(
  previous: CategorySplitAmount[],
  next: CategorySplitAmount[],
): boolean {
  const withTags = next.some((split) => split.tag_ids);
  return splitRowSignature(previous, withTags) !== splitRowSignature(next, withTags);
}

/**
 * True when an edit changes which envelopes a transaction affects.
 * Account, date, and description edits do not.
 */
export function splitsAffectEnvelopesDifferently(
  previous: CategorySplitAmount[],
  next: CategorySplitAmount[],
  previousType: 'income' | 'expense',
  nextType: 'income' | 'expense',
): boolean {
  if (previousType !== nextType) return true;
  return splitSignature(previous) !== splitSignature(next);
}

function toMoney(value: number): number {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100) / 100;
}

/**
 * Splits to send when a category-page inline edit moves this category's portion
 * of a transaction somewhere else.
 *
 * A transaction that only belongs to the current category is replaced with one
 * split for the full amount, matching the transactions page. A transaction split
 * across categories keeps the other portions and moves only this category's amount.
 * Portions with different tags stay separate, so each tag keeps its own amount.
 *
 * Returns null when the selection does not change the splits.
 * The transactions API reverses the old splits and applies these new ones, which
 * moves the envelope balance off the old category and onto the new one.
 */
export function splitsAfterCategoryMove(input: {
  splits: (Pick<CategorySplitAmount, 'category_id' | 'amount'> & { tags?: { id: number }[] })[];
  totalAmount: number;
  fromCategoryId: number;
  toCategoryId: number;
}): CategorySplitAmount[] | null {
  const { totalAmount, fromCategoryId, toCategoryId } = input;

  if (!Number.isFinite(fromCategoryId) || !Number.isFinite(toCategoryId)) return null;
  if (fromCategoryId === toCategoryId) return null;

  const tagged = input.splits.some((split) => split.tags?.length);
  const splits = input.splits.map(({ category_id, amount, tags = [] }) => ({
    category_id,
    amount,
    ...(tagged && { tag_ids: tags.map((tag) => tag.id) }),
  }));
  const moving = splits.filter((split) => split.category_id === fromCategoryId);
  if (moving.length === 0) return null;

  const staying = splits.filter((split) => split.category_id !== fromCategoryId);
  if (staying.length === 0 && !tagged) {
    const splitTotal = toMoney(splits.reduce((sum, split) => sum + Number(split.amount), 0));
    const wholeAmount = toMoney(totalAmount) > 0 ? toMoney(totalAmount) : splitTotal;
    return [{ category_id: toCategoryId, amount: wholeAmount }];
  }

  const combined = new Map<string, CategorySplitAmount>();
  for (const split of [...staying, ...moving.map((split) => ({ ...split, category_id: toCategoryId }))]) {
    const key = `${split.category_id}:${tagKey(split.tag_ids)}`;
    combined.set(key, { ...split, amount: toMoney((combined.get(key)?.amount ?? 0) + toMoney(split.amount)) });
  }
  return [...combined.values()];
}
