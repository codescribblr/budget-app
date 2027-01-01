import type { EventKind, UsageEvent } from "./events";
import { know, type AppWords, type Known } from "./known";

/**
 * Keeps what happened for a few seconds, then sends it together. Nothing waits for
 * this, nothing is kept on the device, and trouble is dropped without a word: losing
 * some of it is always better than bothering someone about it.
 *
 * Until it's sent, a note can hold text from the page. `tidy` keeps only words our own
 * code wrote. If someone also uses one of those as a name, the database leaves it out.
 */
const PAUSE = 10_000;
const MOST_SENT = 150;
const MOST_KEPT = 400;
const AWAY = 30 * 60_000;
const version = (process.env.NEXT_PUBLIC_RELEASE_ID || "unknown").slice(0, 80);

export interface Note {
  event: EventKind;
  kind?: string;
  /** Text to look for among our own words, best guess first. */
  texts?: string[];
  /** The same for what's around it, nearest first. */
  places?: string[][];
  /** Where a link goes, or what a request was sent to. */
  to?: { method?: string; address: string };
  item?: number;
  details?: UsageEvent["details"];
}
type Kept = Note & { at: number; path: string; tried?: boolean };

let kept: Kept[] = [];
let known: Known | null = null;
let loading = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let leaving: ReturnType<typeof setTimeout> | undefined;
let tab = "";
let path = "";
let items = new Set<string>();
let seenSince = 0;
let hiddenAt = 0;
let scrolled = 0;

export function quietly(work: () => void) {
  try { work(); } catch { /* Never the person's problem. */ }
}

const soon = (pause = PAUSE) => { timer ??= setTimeout(sendUsage, pause); };

export const currentPage = () => path;

export function note(what: Note, from = path) {
  if (!from || kept.length >= MOST_KEPT) return;
  kept.push({ ...what, at: Date.now(), path: from });
  soon();
}

function load() {
  if (loading) return;
  loading = true;
  fetch(`/app-words.json?v=${encodeURIComponent(version)}`, { cache: process.env.NODE_ENV === "production" ? "force-cache" : "no-store", priority: "low" })
    .then(async (response) => {
      if (!response.ok) return;
      known = know(await response.json() as AppWords);
      if (document.hidden) sendUsage();
    })
    .catch(() => {})
    .finally(() => { loading = false; if (kept.length) soon(); });
}

/** What's left once only our own words, page names and internal numbers are kept. */
export function tidy({ at, path: from, event, kind, texts, places, to, item, details }: Kept, words: Known, now: number): UsageEvent {
  const page = words.page(from), goes = to && (to.method ? words.send(to.address) : words.page(to.address));
  const label = texts && words.label(texts);
  let place: string | undefined;
  for (const group of places ?? []) if ((place = words.label(group)) && place !== label) break;
  const number = item ?? (to ? goes?.item : page?.item);
  return {
    event, ago: Math.min(86_400_000, Math.max(0, now - at)), page: page?.path ?? "other",
    ...(kind && { kind }), ...(label && { label }), ...(place && place !== label && { place }),
    ...(to && { target: `${to.method ? `${to.method} ` : ""}${goes?.path ?? "other"}` }),
    ...(number && { item: number }), ...(details && { details }),
  };
}

export function sendUsage() {
  quietly(() => {
    clearTimeout(timer);
    timer = undefined;
    if (!kept.length) return;
    if (!known) return load();
    const words = known, now = Date.now(), notes = kept.splice(0, MOST_SENT);
    const device = window.matchMedia("(max-width: 700px)").matches ? "phone" : "desktop";
    const again = () => {
      // One more try, for a phone that lost its signal for a minute.
      kept.unshift(...notes.filter((item) => !item.tried).map((item) => ({ ...item, tried: true })));
      if (kept.length) soon(60_000);
    };
    // Keepalive lets the last few go out while the page is closing.
    fetch("/api/usage", {
      method: "POST", keepalive: true, priority: "low", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device, version, tab: (tab ||= crypto.randomUUID()), events: notes.map((item) => tidy(item, words, now)) }),
    }).then((response) => { if (response.status >= 500) again(); }, again);
    if (kept.length) soon(0);
  });
}

/** How long the page was really on screen, and how far down they got. */
function leavePage() {
  if (!path || !seenSince) return;
  note({ event: "page_left", details: { seconds: Math.min(86_400, Math.round((Date.now() - seenSince) / 1000)), ...(scrolled && { scrolled }) } });
  seenSince = 0;
}

const thing = /^(envelope|category|goal|account|card|transaction|loan|asset|batch|merchant|tag|subscription|charge|income|check)$|_id$|Id$/;

/** Numbers of things an address points at, like envelope=7. Searches, amounts and dates are ignored. */
export function itemsIn(search: string) {
  return [...new URLSearchParams(search)].flatMap(([name, value]) => {
    const kind = name.replace(/_id$|Id$/, "").replace(/[^a-z]/gi, "").toLowerCase();
    return thing.test(name) && /^[a-z]{2,20}$/.test(kind) && /^[1-9]\d{0,14}$/.test(value) ? [{ kind, item: Number(value) }] : [];
  });
}

/** The page on screen. Changing a filter or a tab on the same page isn't another visit to it. */
export function notePage(nextPath: string, search: string) {
  quietly(() => {
    const changed = nextPath !== path, found = itemsIn(search);
    if (changed) {
      leavePage();
      path = nextPath;
      seenSince = document.hidden ? 0 : Date.now();
      scrolled = 0;
      note({ event: "page_opened", details: {
        width: window.innerWidth, height: window.innerHeight,
        installed: window.matchMedia("(display-mode: standalone)").matches,
        dark: document.documentElement.classList.contains("dark"),
      } });
    }
    for (const { kind, item } of found) if (changed || !items.has(`${kind} ${item}`)) note({ event: "item_opened", kind, item });
    items = new Set(found.map(({ kind, item }) => `${kind} ${item}`));
    if (!known) load();
  });
}

export function noteScroll(percent: number) {
  scrolled = Math.max(scrolled, Math.min(100, Math.round(percent)));
}

/** Someone left the app or signed out without a reload, so nothing carries over to whoever comes next. */
function forget() {
  leavePage();
  sendUsage();
  path = ""; tab = "";
  items = new Set();
  hiddenAt = 0;
}

/** Sends what's waiting when the page is hidden, and counts coming back much later as a new visit. */
export function watchVisibility() {
  clearTimeout(leaving);
  const change = () => quietly(() => {
    if (document.hidden) {
      hiddenAt = Date.now();
      leavePage();
      return sendUsage();
    }
    const away = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = 0;
    if (away > AWAY) {
      path = "";
      return notePage(window.location.pathname, window.location.search);
    }
    if (path && !seenSince) {
      seenSince = Date.now();
      note({ event: "page_returned" });
    }
  });
  const close = () => quietly(() => { leavePage(); sendUsage(); });
  document.addEventListener("visibilitychange", change);
  window.addEventListener("pagehide", close);
  return () => {
    document.removeEventListener("visibilitychange", change);
    window.removeEventListener("pagehide", close);
    // React can remove this and put it straight back, which isn't leaving.
    leaving = setTimeout(forget, 0);
  };
}
