/**
 * What the app's own code says: its pages, the addresses it sends to, and the words
 * on its buttons and headings. scripts/generate-app-words.mjs collects them at every
 * build. The page looks things up here before sending, and the server checks again
 * before saving, so only our own words are ever recorded.
 */
export interface AppWords {
  pages: string[];
  sends: string[];
  words: string[];
  /** The written parts around a gap: ["Edit ", ""] is any "Edit …" button. */
  parts: string[][];
}

export interface Place {
  /** The address as our code names it, like /new/budget/[id]. */
  path: string;
  /** The internal number that was in it. Never a name or anything else. */
  item?: number;
}

export type Known = ReturnType<typeof know>;

const spaces = (text: string) => text.replace(/\s+/g, " ").trim();
const wholeNumber = (text: string) => /^[1-9]\d{0,14}$/.test(text) ? Number(text) : undefined;

export function know({ pages, sends, words, parts }: AppWords) {
  const written = new Set(words);
  const withGaps = parts.map((part) => ({ part, label: spaces(part.join("…")), length: part.join("").length }))
    .sort((a, b) => b.length - a.length);
  const labels = new Set([...words, ...withGaps.map(({ label }) => label)]);
  const routes = (list: string[]) => {
    const bySize = new Map<number, string[][]>();
    for (const path of list) {
      const steps = path.split("/");
      bySize.set(steps.length, [...(bySize.get(steps.length) ?? []), steps]);
    }
    return (address: string): Place | null => {
      const steps = address.replace(/(.)\/+$/, "$1").split("/");
      const fits = (bySize.get(steps.length) ?? []).filter((path) => path.every((step, index) => step === steps[index] || (step.startsWith("[") && steps[index] !== "")));
      // /imports/history is a page of its own, not an import called "history".
      const open = (path: string[]) => path.filter((step) => step.startsWith("[")).length;
      const best = fits.sort((a, b) => open(a) - open(b))[0];
      if (!best) return null;
      const item = best.map((step, index) => step.startsWith("[") ? wholeNumber(steps[index]) : undefined).findLast((value) => value !== undefined);
      return { path: best.join("/"), ...(item && { item }) };
    };
  };
  const fits = (text: string, part: string[]) => {
    if (!text.startsWith(part[0])) return false;
    let at = part[0].length;
    for (const piece of part.slice(1, -1)) {
      const next = text.indexOf(piece, at);
      if (next < 0) return false;
      at = next + piece.length;
    }
    const end = part[part.length - 1];
    return text.length - end.length >= at && text.endsWith(end);
  };
  return {
    sends,
    page: routes(pages),
    send: routes(sends),
    isPage: (path: string) => pages.includes(path),
    isSend: (path: string) => sends.includes(path),
    isLabel: (text: string) => labels.has(text),
    /** The first of these texts that our code wrote. What it filled in comes back as "…". */
    label(texts: string[]): string | undefined {
      const clean = texts.map(spaces).filter(Boolean);
      const exact = clean.find((text) => written.has(text));
      if (exact) return exact;
      for (const text of clean) {
        const found = withGaps.find(({ part }) => fits(text, part));
        if (found) return found.label;
      }
    },
  };
}
