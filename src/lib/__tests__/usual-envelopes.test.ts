import { expect, it } from "vitest";
import { usualEnvelopes } from "../usual-envelopes";
const row = (...ids: number[]) => ({ splits: ids.map((category_id) => ({ category_id })) });
it("counts a transaction once per envelope and shows the three used most", () => {
  expect(usualEnvelopes([row(1), row(1, 1), row(1, 2), row(2), row(3), row(4), row(), { splits: null }])).toEqual({
    envelopes: [
      { categoryId: 1, times: 3 },
      { categoryId: 2, times: 2 },
      { categoryId: 3, times: 1 },
    ],
    outOf: 6,
  });
  expect(usualEnvelopes([])).toEqual({ envelopes: [], outOf: 0 });
});
