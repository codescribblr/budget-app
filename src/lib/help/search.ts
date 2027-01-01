import { wordsOf } from "@/lib/words";
import { helpArticles } from "./articles";
import { plainText } from "./text";
import type { HelpArticle } from "./types";

/** Words that say nothing about the problem. */
const filler = new Set(
  ("a about all am an and any app are as at be been but by can cant could did do does doesnt dont for from get getting go has have having help how i if im in into is isnt it its ive jarback just like make me my need not of on or our please should so that the their them then there these this to too use using want was we what when where which who why will with wont work works would you your").split(" "),
);

/** “Importing”, “imported” and “imports” all look for “import”. */
const stem = (word: string) => (word.length > 4 ? word.replace(/(?:ing|ed|es|s)$/, "") : word);

/** One letter added, missing, swapped or wrong. */
function nearly(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1 || a[0] !== b[0]) return false;
  let at = 0;
  while (at < a.length && a[at] === b[at]) at++;
  const [x, y] = [a.slice(at), b.slice(at)];
  return x.slice(1) === y || x === y.slice(1) || x.slice(1) === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

const fits = (have: string, want: string) => have === want || stem(have) === stem(want) || (want.length > 2 && have.startsWith(want));

interface Indexed { article: HelpArticle; title: string[]; words: string[]; summary: string[]; body: string[] }
const index: Indexed[] = helpArticles.map((article) => ({
  article,
  title: wordsOf(article.title),
  words: wordsOf(article.words),
  summary: wordsOf(article.summary),
  body: wordsOf([article.answer, ...[...(article.steps ?? []), ...(article.more ?? [])].map((part) => `${part.title} ${part.text}`)].map(plainText).join(" ")),
}));

function wordScore({ title, words, summary, body }: Indexed, word: string) {
  const has = (list: string[]) => list.some((part) => fits(part, word));
  if (has(title)) return 10;
  if (has(words)) return 8;
  if (has(summary)) return 5;
  if (word.length > 4 && [...title, ...words].some((part) => part.length > 4 && nearly(part, word))) return 4;
  return has(body) ? 1 : 0;
}

/** The most words that are together there the way they were typed. */
function together(list: string[], typed: string[]) {
  let most = 0;
  for (let from = 0; from < typed.length; from++) for (let at = 0; at < list.length; at++) {
    let run = 0;
    while (from + run < typed.length && at + run < list.length && fits(list[at + run], typed[from + run])) run++;
    most = Math.max(most, run);
  }
  return most;
}

/** How well an article answers what was typed. Zero means it doesn't. */
function score(entry: Indexed, query: string) {
  const typed = typedWords(query), all = wordsOf(query);
  const points = typed.map((word) => wordScore(entry, word));
  const matched = points.filter(Boolean).length;
  const total = points.reduce<number>((sum, value) => sum + value, 0);
  // Most of it has to fit, and a word buried in the text isn't enough by itself.
  if (matched * 2 < typed.length || (total < 4 && typed.length > 1)) return 0;
  // “Delete category” is about deleting a category, not any page that has both words somewhere.
  const run = all.length > 1 ? Math.max(together(entry.title, all), together(entry.words, all)) : 0;
  return total * (matched / typed.length) ** 2 + Math.max(0, run - 1) + (run > 1 && run === all.length ? 4 : 0);
}

function typedWords(query: string) {
  const all = wordsOf(query);
  const useful = all.filter((word) => !filler.has(word));
  return [...new Set(useful.length ? useful : all)];
}

/** Articles for whatever somebody types, a question included. The best one is first. */
export function findHelp(query: string): HelpArticle[] {
  if (!wordsOf(query).length) return [];
  const found = index.map((entry) => ({ entry, points: score(entry, query) })).filter(({ points }) => points > 0).sort((a, b) => b.points - a.points);
  // A weak match under a strong one is only noise.
  return found.filter(({ points }) => points >= found[0].points / 4).map(({ entry }) => entry.article);
}

const byHref = new Map(index.map((entry) => [`/new/help/${entry.article.slug}`, entry]));
/** For the app-wide search. An article has to be about it, not only mention it. */
export function helpScore(href: string, query: string) {
  const entry = byHref.get(href), points = entry && wordsOf(query).length ? score(entry, query) : 0;
  return points >= 4 ? points : 0;
}
