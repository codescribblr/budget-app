import { cents } from './new-look';

/** A tag as the database links it. `split_id` is the part it is on. Without one, it is on the whole transaction. */
export interface TagLink<T> {
  split_id?: number | null;
  tags: T | null;
}

interface Tagged<T extends { id: number } = { id: number }> {
  total_amount: number | string;
  tags?: T[];
  splits: { amount: number | string; tags?: T[] }[];
}

interface Matchable extends Tagged {
  splits: (Tagged['splits'][number] & { category_id: number })[];
}

/** Puts each tag where it belongs: on the whole transaction, or on one of its parts. */
export function placeTags<T, S extends { id: number }>(
  links: TagLink<T>[] | null | undefined,
  splits: S[] | null | undefined
): { tags: T[]; splits: (S & { tags: T[] })[] } {
  const on = (part: number | null) => (links ?? []).flatMap((link) => ((link.split_id ?? null) === part && link.tags ? [link.tags] : []));
  return {
    tags: on(null),
    splits: [...(splits ?? [])].sort((a, b) => a.id - b.id).map((split) => ({ ...split, tags: on(split.id) })),
  };
}

/** Links read without their tags, for when the IDs are enough. */
export function linkIds(links: { split_id: number | null; tag_id: number }[] | null | undefined): TagLink<{ id: number }>[] {
  return (links ?? []).map(({ split_id, tag_id }) => ({ split_id, tags: { id: tag_id } }));
}

/** The parts of a transaction as a save takes them. */
export function splitsToSave(row: {
  transaction_splits: { id: number; category_id: number; amount: number }[] | null;
  transaction_tags: { split_id: number | null; tag_id: number }[] | null;
}): { category_id: number; amount: number; tag_ids: number[] }[] {
  return placeTags(linkIds(row.transaction_tags), row.transaction_splits).splits.map(({ category_id, amount, tags }) => ({
    category_id,
    amount,
    tag_ids: tags.map((tag) => tag.id),
  }));
}

/** Every tag on a transaction or on one of its parts, once each. */
export function allTags<T extends { id: number }>({ tags = [], splits }: Pick<Tagged<T>, 'tags' | 'splits'>): T[] {
  return [...new Map([...tags, ...splits.flatMap((split) => split.tags ?? [])].map((tag) => [tag.id, tag])).values()];
}

/**
 * How much of a transaction a list or report counts when it only shows some tags
 * or envelopes. A tag on the whole transaction covers all its parts. When the
 * tags are on different parts, it is how much has any of them. It is 0 when the
 * tag is on one part and the envelope is another.
 */
export function matchedAmount(transaction: Matchable, { tags = [], categories = [] }: { tags?: number[]; categories?: number[] }): number {
  const whole = new Set(transaction.tags?.map((tag) => tag.id));
  const wanted = tags.filter((id) => !whole.has(id));
  if (!wanted.length && !categories.length) return Number(transaction.total_amount);
  const parts = categories.length ? transaction.splits.filter((split) => categories.includes(split.category_id)) : transaction.splits;
  const has = (split: Matchable['splits'][number], id: number) => !!split.tags?.some((tag) => tag.id === id);
  const all = parts.filter((split) => wanted.every((id) => has(split, id)));
  const any = parts.filter((split) => wanted.some((id) => has(split, id)));
  return sum(all.length ? all : any);
}

/** How much of a transaction has a tag. One with two tags counts once. */
export function taggedAmount(transaction: Tagged): number {
  return transaction.tags?.length ? Number(transaction.total_amount) : sum(transaction.splits.filter((split) => split.tags?.length));
}

const sum = (splits: { amount: number | string }[]) => splits.reduce((total, split) => total + cents(Number(split.amount)), 0) / 100;

/** What an editor holds: the tags on the whole transaction, and those on each part. */
interface TagDraft<S extends { tag_ids?: number[] }> {
  tag_ids: number[];
  splits: S[];
}

// In an editor a tag is on the whole transaction or on some of its parts, not both.
// Choosing it in one place takes it away from the other.

export function tagWhole<S extends { tag_ids?: number[] }>({ splits }: TagDraft<S>, tag_ids: number[]): TagDraft<S> {
  return { tag_ids, splits: splits.map((split) => (split.tag_ids ? { ...split, tag_ids: split.tag_ids.filter((id) => !tag_ids.includes(id)) } : split)) };
}

export function tagPart<S extends { tag_ids?: number[] }>(draft: TagDraft<S>, index: number, tag_ids: number[]): TagDraft<S> {
  return {
    tag_ids: draft.tag_ids.filter((id) => !tag_ids.includes(id)),
    splits: draft.splits.map((split, i) => (i === index ? { ...split, tag_ids } : split)),
  };
}

/** Removes a part. When only one is left, it is the whole transaction, so its tags go there. */
export function removePart<S extends { tag_ids?: number[] }>(draft: TagDraft<S>, index: number): TagDraft<S> {
  const splits = draft.splits.filter((_, i) => i !== index);
  if (splits.length !== 1) return { ...draft, splits };
  const [{ tag_ids = [], ...last }] = splits;
  return { tag_ids: [...new Set([...draft.tag_ids, ...tag_ids])], splits: [last as S] };
}
