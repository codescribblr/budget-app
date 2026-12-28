import { usageEnvelope, usageFeature, usagePage, type UsageEvent, type UsageFeature } from "./names";

/**
 * Sends a few named events after the page has finished its own work. Nothing waits
 * for this, nothing is kept on the device, and a failure is dropped without a word:
 * losing some events is always better than bothering someone about them.
 */
const PAUSE = 4_000;
const MOST = 40;
const AWAY = 30 * 60_000;

let waiting: UsageEvent[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let off = false;
let path = "";
let envelope: number | null = null;
let hiddenAt = 0;
let leaving: ReturnType<typeof setTimeout> | undefined;
const lastUsed = new Map<UsageFeature, number>();

function quietly(work: () => void) {
  try { work(); } catch { /* Never the person's problem. */ }
}

function add(event: UsageEvent) {
  if (off || waiting.length >= MOST) return;
  waiting.push(event);
  timer ??= setTimeout(sendUsage, PAUSE);
}

export function sendUsage() {
  quietly(() => {
    clearTimeout(timer);
    timer = undefined;
    if (off || !waiting.length) return;
    const events = waiting;
    waiting = [];
    const device = window.matchMedia("(max-width: 700px)").matches ? "phone" : "desktop";
    // Keepalive lets the last few go out while the page is closing.
    fetch("/api/usage", {
      method: "POST", keepalive: true, priority: "low",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ device, events }),
    }).then(async (response) => {
      if (response.ok && (await response.json()).on === false) usageTurned(false);
    }).catch(() => {});
  });
}

/** The person's choice, from Settings or from the server's answer. */
export function usageTurned(on: boolean) {
  off = !on;
  waiting = [];
}

/** The page on screen. Changing a filter or a tab on the same page isn't another visit. */
export function notePage(nextPath: string, search: string) {
  quietly(() => {
    const page = usagePage(nextPath), nextEnvelope = usageEnvelope(nextPath, search);
    // Moving around classic stays one line until they leave it.
    const changed = nextPath !== path && !(page === "classic" && path && usagePage(path) === "classic");
    if (changed) add({ event: "page_opened", page });
    if (nextEnvelope && (changed || nextEnvelope !== envelope)) add({ event: "envelope_opened", page, envelope: nextEnvelope });
    path = nextPath;
    envelope = nextEnvelope;
  });
}

/** Someone used a tool in the new interface. A burst of saves for one action counts once. */
export function noteFeature(feature: UsageFeature) {
  quietly(() => {
    const page = usagePage(window.location.pathname), now = Date.now();
    const again = now - (lastUsed.get(feature) ?? 0) < 3_000;
    lastUsed.set(feature, now);
    if (page !== "classic" && !again) add({ event: "feature_used", page, feature });
  });
}

/** A save that worked. Only its address is looked at. */
export function noteSave(url: string, method: string) {
  quietly(() => {
    const feature = usageFeature(url, method);
    if (feature) noteFeature(feature);
  });
}

/**
 * Someone left the app or signed out without a reload, so nothing carries over to
 * whoever comes next. The server still knows if that person turned this off.
 */
function forget() {
  sendUsage();
  off = false;
  path = "";
  envelope = null;
  hiddenAt = 0;
  lastUsed.clear();
}

/** Sends what's waiting when the page is hidden, and counts coming back much later as a new visit. */
export function watchVisibility() {
  clearTimeout(leaving);
  const change = () => quietly(() => {
    if (document.hidden) {
      hiddenAt = Date.now();
      return sendUsage();
    }
    if (hiddenAt && Date.now() - hiddenAt > AWAY) {
      path = "";
      envelope = null;
      notePage(window.location.pathname, window.location.search);
    }
    hiddenAt = 0;
  });
  document.addEventListener("visibilitychange", change);
  window.addEventListener("pagehide", sendUsage);
  return () => {
    document.removeEventListener("visibilitychange", change);
    window.removeEventListener("pagehide", sendUsage);
    // React can remove this and put it straight back, which isn't leaving.
    leaving = setTimeout(forget, 0);
  };
}
