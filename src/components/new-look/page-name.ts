import { navigation } from "./navigation";
import { morePages } from "./search/catalog";
import { settingsHref, settingsSections } from "./settings/catalog";

/** What the menu or settings calls a page in the new look. Anything else isn't named. */
export function pageName(path: string): string | null {
  const clean = path.split(/[?#]/)[0].replace(/\/$/, "");
  const names = [
    ...[...navigation, ...morePages].filter(({ href }) => !/[?#]/.test(href)).map(({ href, label }) => ({ href, label })),
    ...settingsSections.map(({ id, title }) => ({ href: settingsHref(id), label: title })),
  ];
  return names
    .filter(({ href }) => clean === href || (href !== "/new" && clean.startsWith(`${href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0]?.label ?? null;
}
