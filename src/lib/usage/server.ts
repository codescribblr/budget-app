import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tellsMethod, type UsageEvent } from "./events";
import { know, type AppWords, type Known } from "./known";

let known: Known | null = null;

/** The same list the page used, read once. Without it, events are still counted but carry no words. */
export function knownWords(): Known {
  if (known) return known;
  try {
    known = know(JSON.parse(readFileSync(join(process.cwd(), "public/app-words.json"), "utf8")) as AppWords);
  } catch {
    console.error("public/app-words.json is missing, so usage is saved without words. Run scripts/generate-app-words.mjs.");
    known = know({ pages: [], sends: [], words: [], parts: [] });
  }
  return known;
}

/** Leaves out anything our own code didn't write, whatever the page sent. */
export function onlyOurWords(event: UsageEvent, words: Known): UsageEvent {
  const { label, place, target, ...rest } = event;
  const [, method, address] = target?.match(tellsMethod) ?? [];
  return {
    ...rest,
    page: words.isPage(event.page) ? event.page : "other",
    ...(label && words.isLabel(label) && { label }),
    ...(place && words.isLabel(place) && { place }),
    ...(target && { target: method ? `${method} ${words.isSend(address) ? address : "other"}` : words.isPage(target) ? target : "other" }),
  };
}
