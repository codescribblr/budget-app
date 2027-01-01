import type { HelpArticle } from "../types";
import { account } from "./account";
import { happened } from "./happened";
import { setup } from "./setup";
import { wrong } from "./wrong";

export const helpArticles: readonly HelpArticle[] = [...wrong, ...happened, ...setup, ...account];

export const helpArticle = (slug: string) => helpArticles.find((article) => article.slug === slug);

/** Articles about the page somebody came from. The closest match is first. */
export function articlesFor(path: string): HelpArticle[] {
  const clean = path.split(/[?#]/)[0];
  const about = helpArticles.flatMap((article) => {
    const page = article.pages.filter((href) => clean === href || (href !== "/new" && clean.startsWith(`${href}/`))).sort((a, b) => b.length - a.length)[0];
    return page ? [{ article, length: page.length }] : [];
  }).sort((a, b) => b.length - a.length);
  // A page's own articles are enough. Its parent's only help when it has none.
  return about.filter(({ length }) => length === about[0].length).map(({ article }) => article);
}
