import { currentPage, note, noteScroll, quietly, type Note } from "./client";

/**
 * Notes taps, fields, panels and saves for the whole app from one place, so a new
 * page or button needs nothing extra. It only watches: it never changes, delays or
 * stops what the app does.
 *
 * It never reads what's in a field. Text it does pick up from the page is swapped for
 * our own words, or left out, before anything is sent (see tidy in client.ts).
 */
const panels = "[role=dialog],[role=alertdialog],dialog";
const fields = "textarea,select,input:not([type=checkbox],[type=radio],[type=button],[type=submit],[type=reset]),[contenteditable]:not([contenteditable=false])";
const tappable = `a[href],button,summary,label,input,[role=button],[role=link],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=option],[role=switch],[role=checkbox],[role=radio],[role=combobox],[role=slider],${fields}`;
const areas = `section,article,aside,form,fieldset,details,[data-slot=card],${panels}`;
const headings = "h1,h2,h3,h4,legend,summary,[role=heading],[data-slot$=title]";

/** Text as our code wrote it: pieces that sit together in one element belong together. */
function written(element: Element) {
  const found: string[] = [], walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let parent: Node | null = null;
  for (let node = walk.nextNode(), seen = 0; node && seen < 40; node = walk.nextNode(), seen++) {
    if (node.parentNode === parent) found[found.length - 1] += node.nodeValue;
    else found.push(node.nodeValue ?? "");
    parent = node.parentNode;
  }
  return found;
}

const named = (element: Element) => [
  element.getAttribute("aria-label") ?? "",
  ...(element.getAttribute("aria-labelledby") ?? "").split(/\s+/).flatMap((id) => { const by = id && document.getElementById(id); return by ? written(by) : []; }),
];
const short = (texts: string[]) => texts.filter((text) => text.trim() && text.length <= 200).slice(0, 12);

function texts(element: Element) {
  const extra = [element.getAttribute("title") ?? ""];
  if (!element.matches(fields)) return short([...named(element), ...written(element), ...extra]);
  const labels = (element as HTMLInputElement).labels;
  return short([...named(element), ...[...(labels ?? [])].flatMap(written), element.getAttribute("placeholder") ?? "", ...extra]);
}

function places(element: Element) {
  const found: string[][] = [];
  for (let around = element.parentElement; around && around !== document.body && found.length < 5; around = around.parentElement) {
    const heading = around.matches(areas) ? around.querySelector(headings) : null;
    const group = short([...named(around), ...(heading ? written(heading) : [])]);
    if (group.length) found.push(group);
  }
  return found;
}

function kindOf(element: Element) {
  const role = element.getAttribute("role");
  if (role && /^[a-z]{2,20}$/.test(role)) return role;
  if (element instanceof HTMLInputElement) return element.type.replace(/[^a-z]/g, "") || "text";
  return { A: "link", TEXTAREA: "text" }[element.tagName] ?? (element.matches(fields) && element.tagName !== "SELECT" ? "text" : element.tagName.toLowerCase());
}

function tapOn(target: EventTarget | null): Note | null {
  if (!(target instanceof Element) || target === document.documentElement || target === document.body) return null;
  const element = target.closest(tappable);
  if (!element) {
    // A tap on something that doesn't look like a button is worth knowing: they expected it to do something.
    return { event: "tapped", kind: getComputedStyle(target).cursor === "pointer" ? "area" : "nothing", places: places(target) };
  }
  const link = element instanceof HTMLAnchorElement ? element : null;
  const to = link && { address: link.origin === window.location.origin ? link.pathname : "outside" };
  return { event: "tapped", kind: kindOf(element), texts: texts(element), places: places(element), ...(to && { to }) };
}

function watchTaps() {
  let down: { x: number; y: number; tap: Note | null } | null = null, tappedAt = 0;
  return listen({
    pointerdown: (event) => { down = event.isTrusted && event.isPrimary && event.button === 0 ? { x: event.clientX, y: event.clientY, tap: tapOn(event.target) } : null; },
    pointerup: (event) => {
      // Moving first means they were scrolling or dragging.
      if (down?.tap && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 12) note(down.tap);
      tappedAt = Date.now();
      down = null;
    },
    pointercancel: () => { down = null; },
    // A click with no pointer is the keyboard, or a label passing its tap to a checkbox.
    click: (event) => {
      if (!event.isTrusted || event.detail !== 0 || Date.now() - tappedAt < 600) return;
      const tap = tapOn(event.target);
      if (tap) note(tap);
    },
  });
}

function watchFields() {
  let last: Element | null = null;
  let open: { panel: Element; texts: string[] }[] = [];
  const used = (field: Element, kind = kindOf(field)) => note({ event: "field_used", kind, texts: texts(field), places: places(field) });
  return listen({
    focusin: (event) => {
      if (!(event.target instanceof Element)) return;
      if (event.target !== last) last = null;
      const here = event.target.closest(panels);
      open = open.filter(({ panel, texts: name }) => {
        const still = here && panel.isConnected && panel.getAttribute("data-state") !== "closed";
        if (!still) note({ event: "panel_closed", texts: name });
        return still;
      });
      if (!here || open.some(({ panel }) => panel === here)) return;
      const heading = here.querySelector(headings), name = short([...named(here), ...(heading ? written(heading) : [])]);
      open.push({ panel: here, texts: name });
      note({ event: "panel_opened", texts: name });
    },
    // The first change says they used it. What they typed is never looked at.
    input: (event) => {
      const field = event.target instanceof Element ? event.target.closest(fields) : null;
      if (!event.isTrusted || !field || field === last) return;
      last = field;
      used(field);
    },
    drop: (event) => { if (event.isTrusted && event.target instanceof Element && event.dataTransfer?.types.includes("Files")) used(event.target, "file"); },
  });
}

function watchScrolling() {
  let checked = 0;
  return listen({ scroll: (event) => {
    const now = Date.now(), page = event.target === document ? document.scrollingElement : event.target;
    if (now - checked < 250 || !(page instanceof Element) || page.clientHeight < window.innerHeight / 2) return;
    checked = now;
    noteScroll(((page.scrollTop + page.clientHeight) / page.scrollHeight) * 100);
  } });
}

function watchProblems() {
  const seen = new Set<string>();
  const problem = (error: unknown) => quietly(() => {
    // Only what sort of error. Its message could hold anything.
    const name = error instanceof Error ? error.name : "", kind = /^(Type|Range|Reference|Syntax|URI|Chunk\w*)Error$/.test(name) ? name.toLowerCase() : "error";
    const once = `${window.location.pathname} ${kind}`;
    if (name === "AbortError" || seen.has(once)) return;
    seen.add(once);
    note({ event: "problem", kind });
  });
  const thrown = (event: ErrorEvent) => problem(event.error), rejected = (event: PromiseRejectionEvent) => problem(event.reason);
  window.addEventListener("error", thrown);
  window.addEventListener("unhandledrejection", rejected);
  return () => { window.removeEventListener("error", thrown); window.removeEventListener("unhandledrejection", rejected); };
}

/** Not something the person did: our own sending, and the check for a new version. */
const background = /^\/api\/(usage|version)$/;

/** Looks at where each request went and whether it worked. The app gets the very same answer back. */
export function watchRequests() {
  const real = window.fetch;
  let on = true;
  const follow = (sent: Parameters<typeof fetch>, answer: Promise<Response>) => {
    const [input, init] = sent, asked = input instanceof Request ? input : null;
    const url = new URL(asked?.url ?? String(input), window.location.href), method = (init?.method ?? asked?.method ?? "GET").toUpperCase();
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/") || background.test(url.pathname) || !/^(GET|POST|PUT|PATCH|DELETE)$/.test(method)) return;
    // A slow response can arrive after navigation. Keep it with the page that asked.
    const from = currentPage(), began = Date.now(), to = { method, address: url.pathname };
    const done = (status: number, worked: boolean) => quietly(() => {
      // Reading is part of opening a page. It's only worth noting when it fails.
      if (on && (!worked || method !== "GET")) note({ event: worked ? "saved" : "failed", to, details: { status, took: Math.min(600_000, Date.now() - began) } }, from);
    });
    answer.then((response) => done(response.status, response.ok), (error) => { if ((error as Error | null)?.name !== "AbortError") done(0, false); });
  };
  const watched: typeof fetch = (...sent) => {
    const answer = real.apply(window, sent);
    if (on) quietly(() => follow(sent, answer));
    return answer;
  };
  window.fetch = watched;
  return () => {
    on = false;
    // Something else may have added itself since. Then this just steps aside.
    if (window.fetch === watched) window.fetch = real;
  };
}

function listen(handlers: { [name in keyof WindowEventMap]?: (event: WindowEventMap[name]) => void }) {
  const added = Object.entries(handlers).map(([name, act]) => {
    const safely = (event: Event) => quietly(() => (act as (event: Event) => void)(event));
    window.addEventListener(name, safely, { capture: true, passive: true });
    return () => window.removeEventListener(name, safely, { capture: true });
  });
  return () => added.forEach((remove) => remove());
}

export function watchUse() {
  const stops: (() => void)[] = [];
  for (const start of [watchTaps, watchFields, watchScrolling, watchProblems, watchRequests]) quietly(() => stops.push(start()));
  return () => stops.forEach(quietly);
}
