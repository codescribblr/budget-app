import { describe, expect, it } from 'vitest';
import { allTags, matchedAmount, placeTags, removePart, splitsToSave, tagPart, taggedAmount, tagWhole } from '../split-tags';

const [IRENE, KILLARNEY, HOME] = [1, 2, 3];
const [REPAIRS, TOOLS] = [10, 11];
const tag = (id: number) => ({ id });
/** $100 at Lowe's: $60 for one house and $40 for the other, both in Repairs. */
const lowes = {
  total_amount: 100,
  tags: [] as { id: number }[],
  splits: [
    { category_id: REPAIRS, amount: 60, tags: [tag(IRENE)] },
    { category_id: REPAIRS, amount: 40, tags: [tag(KILLARNEY)] },
  ],
};

describe('how much of a transaction a tag counts', () => {
  it('counts only the parts with the tag', () => {
    expect(matchedAmount(lowes, { tags: [IRENE] })).toBe(60);
    expect(matchedAmount(lowes, { tags: [KILLARNEY] })).toBe(40);
  });
  it('counts all of it for a tag on the whole transaction', () => {
    const both = { ...lowes, tags: [tag(HOME)] };
    expect(matchedAmount(both, { tags: [HOME] })).toBe(100);
    expect(matchedAmount(both, { tags: [HOME, IRENE] })).toBe(60);
  });
  it('counts each part once when several tags are chosen', () => {
    expect(matchedAmount(lowes, { tags: [IRENE, KILLARNEY] })).toBe(100);
    const shared = { ...lowes, splits: [{ category_id: REPAIRS, amount: 60, tags: [tag(IRENE), tag(HOME)] }, lowes.splits[1]] };
    expect(matchedAmount(shared, { tags: [IRENE, HOME] })).toBe(60);
  });
  it('adds every part in an envelope, and combines envelopes with tags', () => {
    expect(matchedAmount(lowes, { categories: [REPAIRS] })).toBe(100);
    expect(matchedAmount(lowes, { categories: [TOOLS] })).toBe(0);
    const mixed = { ...lowes, splits: [...lowes.splits, { category_id: TOOLS, amount: 25.1, tags: [tag(IRENE)] }], total_amount: 125.1 };
    expect(matchedAmount(mixed, { categories: [TOOLS], tags: [IRENE] })).toBe(25.1);
    expect(matchedAmount(mixed, { tags: [IRENE] })).toBe(85.1);
    expect(matchedAmount(mixed, { categories: [TOOLS], tags: [KILLARNEY] })).toBe(0);
  });
  it('counts all of it when nothing is chosen', () => {
    expect(matchedAmount(lowes, {})).toBe(100);
  });
  it('counts money with two tags once in the total', () => {
    expect(taggedAmount(lowes)).toBe(100);
    expect(taggedAmount({ ...lowes, splits: [lowes.splits[0], { ...lowes.splits[1], tags: [] }] })).toBe(60);
    expect(taggedAmount({ ...lowes, tags: [tag(HOME)] })).toBe(100);
  });
  it('lists a tag once when two parts have it', () => {
    expect(allTags({ tags: [tag(HOME)], splits: [{ amount: 1, tags: [tag(IRENE)] }, { amount: 2, tags: [tag(IRENE)] }] })).toEqual([tag(HOME), tag(IRENE)]);
  });
});

describe('reading and saving split tags', () => {
  const splits = [
    { id: 8, category_id: REPAIRS, amount: 40 },
    { id: 7, category_id: REPAIRS, amount: 60 },
  ];
  it('puts each tag on the whole transaction or on its part', () => {
    const links = [{ split_id: null, tags: tag(HOME) }, { split_id: 7, tags: tag(IRENE) }, { split_id: 8, tags: null }];
    expect(placeTags(links, splits)).toEqual({
      tags: [tag(HOME)],
      splits: [{ ...splits[1], tags: [tag(IRENE)] }, { ...splits[0], tags: [] }],
    });
  });
  it('gives a save the tags of each part', () => {
    const transaction_tags = [{ split_id: null, tag_id: HOME }, { split_id: 8, tag_id: KILLARNEY }];
    expect(splitsToSave({ transaction_splits: splits, transaction_tags })).toEqual([
      { category_id: REPAIRS, amount: 60, tag_ids: [] },
      { category_id: REPAIRS, amount: 40, tag_ids: [KILLARNEY] },
    ]);
  });
});

describe('choosing tags in an editor', () => {
  const draft = { tag_ids: [HOME], splits: [{ amount: 60, tag_ids: [IRENE] }, { amount: 40 }] };
  it('moves a tag from the whole transaction to a part', () => {
    expect(tagPart(draft, 1, [HOME])).toEqual({ tag_ids: [], splits: [{ amount: 60, tag_ids: [IRENE] }, { amount: 40, tag_ids: [HOME] }] });
  });
  it('moves a tag from a part to the whole transaction', () => {
    expect(tagWhole(draft, [HOME, IRENE])).toEqual({ tag_ids: [HOME, IRENE], splits: [{ amount: 60, tag_ids: [] }, { amount: 40 }] });
  });
  it('keeps the last part\'s tags when it becomes the whole transaction', () => {
    expect(removePart(draft, 1)).toEqual({ tag_ids: [HOME, IRENE], splits: [{ amount: 60 }] });
    expect(removePart({ ...draft, splits: [...draft.splits, { amount: 5 }] }, 1).splits).toHaveLength(2);
  });
});
