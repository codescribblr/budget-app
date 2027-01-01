import type { SearchEntry, SearchGroup } from "./catalog";
import { searchGroups } from "./catalog";

/** Plain lowercase words, so “Café” is found by “cafe” and “Mom’s” by “moms”. */
export const wordsOf = (text: string) =>
  text.normalize("NFD").replace(/[\u0300-\u036f'’]/g, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Every word typed has to fit. Its name counts for more than the other words it goes by. Zero means it doesn't match. */
export function scoreEntry({ label, keywords = "", alias }: Pick<SearchEntry, "label" | "keywords" | "alias">, typed: string[]): number {
  if (alias) return Math.max(scoreEntry({ label, keywords }, typed), scoreEntry({ label: alias, keywords }, typed));
  const name = wordsOf(label), others = wordsOf(keywords);
  let score = 0;
  for (const word of typed) {
    const points = name.includes(word) ? 12
      : name.some((part) => part.startsWith(word)) ? 10
      : word.length > 2 && name.some((part) => part.includes(word)) ? 4
      : others.some((part) => part.startsWith(word)) ? 3 : 0;
    if (!points) return 0;
    score += points;
  }
  const whole = name.join(" "), query = typed.join(" ");
  return score + (whole === query ? 40 : whole.startsWith(query) ? 20 : 0);
}

const order = Object.keys(searchGroups) as SearchGroup[];

/** Actions all show, so typing “add” lists everything that can be added. */
const mostShown = (group: SearchGroup) => (group === "action" ? Infinity : 6);

/** The best matches, in their groups, with the group holding the best one first. */
export function findEntries(entries: readonly SearchEntry[], query: string) {
  const typed = wordsOf(query);
  if (!typed.length) return [];
  const found = new Map<SearchGroup, { entry: SearchEntry; score: number }[]>();
  for (const entry of entries) {
    const score = scoreEntry(entry, typed);
    if (score) found.set(entry.group, [...(found.get(entry.group) ?? []), { entry, score }]);
  }
  return order
    .flatMap((group) => {
      const matches = found.get(group)?.sort((a, b) => b.score - a.score);
      return matches ? [{ group, best: matches[0].score, entries: matches.slice(0, mostShown(group)).map(({ entry }) => entry) }] : [];
    })
    .sort((a, b) => b.best - a.best);
}
