"use client";
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { budgetRequest } from "@/lib/budget-request";
import type { SetupState } from "@/lib/setup/types";
import { useBudget } from "../budget-context";
import { firstOpenStop, placeCard, readPosition, tourStops, type TourKind, type TourPosition, type TourStop } from "./stops";
import styles from "./tour.module.css";

/** Points at real controls, one page at a time. Nothing is blocked: every button still works during a stop. */
export function Tour() { return <Suspense fallback={null}><TourController /></Suspense>; }

function TourController() {
  const { data, today, canEdit } = useBudget();
  const pathname = usePathname(), router = useRouter(), params = useSearchParams();
  const [position, setPosition] = useState<TourPosition | null>(null);
  const [result, setResult] = useState<SetupState["result"] | null>(null);
  const [paused, setPaused] = useState(false);
  const asked = params.get("tour");
  const budgetId = data?.identity.activeAccountId, key = data ? `jarback-tour:${data.userId}:${budgetId}` : null;
  const remember = useCallback((next: TourPosition | null) => {
    setPosition(next);
    if (!key) return;
    try { if (next) localStorage.setItem(key, JSON.stringify(next)); else localStorage.removeItem(key); } catch { /* The tour still runs; it just won't resume after a reload. */ }
  }, [key]);
  const loaded = useRef<string | null>(null);
  useEffect(() => {
    if (!data || !key || loaded.current === key) return;
    loaded.current = key;
    let saved: TourPosition | null = null;
    try { saved = readPosition(localStorage.getItem(key)); } catch { /* Storage is off. */ }
    setPosition(saved); setPaused(!!saved);
  }, [data, key]);
  useEffect(() => {
    if (!data || (asked !== "show" && asked !== "build")) return;
    const empty = !data.accounts.length && !data.categories.some((row) => !row.is_system);
    const kind: TourKind = asked === "show" && empty && canEdit ? "build" : asked;
    remember({ kind, at: firstOpenStop(kind, { data, today, canEdit, result: null }) }); setPaused(false);
    const next = new URLSearchParams(params.toString());
    next.delete("tour");
    // Straight to the browser's history: a reload while a server round trip was pending would restart the tour.
    window.history.replaceState(null, "", `${pathname}${next.size ? `?${next}` : ""}`);
  }, [asked, data, today, canEdit, params, pathname, remember]);
  const active = position && !paused;
  useEffect(() => {
    if (!active || !budgetId) return;
    let current = true;
    budgetRequest<SetupState>("/api/setup").then((state) => { if (current && state.budgetId === budgetId) setResult(state.result); }).catch(() => { /* Dates are a nicety; the tour reads fine without them. */ });
    return () => { current = false; };
  }, [active, budgetId]);
  const stops = position ? tourStops(position.kind) : [], stop = position ? stops[position.at] : null;
  // Follow the tour to its page once per stop. After that the person is free to wander.
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (!position || !stop || paused) { sent.current = null; return; }
    const id = `${position.kind}:${stop.id}`;
    if (sent.current === id || asked) return;
    sent.current = id;
    if (pathname !== stop.path) router.push(stop.path);
  }, [position, stop, paused, pathname, router, asked]);
  if (!data || !position || !stop) return null;
  const finish = () => {
    remember(null);
    // The card is about to disappear; leave keyboard and screen reader users at the page, not at the top of the document.
    const main = document.getElementById("new-look-main");
    if (main) { main.tabIndex = -1; main.style.outline = "none"; main.focus({ preventScroll: true }); }
    if (canEdit) void budgetRequest("/api/setup", { budgetId, milestones: { tour: true } }, "PUT").then(() => window.dispatchEvent(new Event("setup-progress"))).catch(() => { /* Only the checklist tick is lost. */ });
  };
  const last = position.at === stops.length - 1, name = position.kind === "build" ? "Guided setup" : "Tour";
  if (paused || pathname !== stop.path) return (
    <div className={styles.pill} role="region" aria-label={name}>
      <StepControl href={stop.path} go={() => { sent.current = `${position.kind}:${stop.id}`; setPaused(false); }} className={styles.resume}>{name} · Back to step {position.at + 1} of {stops.length}</StepControl>
      <button type="button" aria-label={`End ${name.toLowerCase()}`} onClick={() => remember(null)}><X size={16} aria-hidden /></button>
    </div>
  );
  return (
    <TourStopCard key={`${position.kind}:${stop.id}`} name={name} stop={stop} at={position.at} total={stops.length} context={{ data, today, result, canEdit }}
      back={position.at > 0 ? { href: stops[position.at - 1].path, go: () => remember({ ...position, at: position.at - 1 }) } : null}
      next={last ? { href: "/new", go: finish } : { href: stops[position.at + 1].path, go: () => remember({ ...position, at: position.at + 1 }) }} last={last} pause={() => setPaused(true)} />
  );
}

interface Move { href: string; go: () => void }
/** A step on the same page leaves the filters and unsaved edits where they are. */
function StepControl({ href, go, children, className }: Move & { children: ReactNode; className: string }) {
  return usePathname() === href
    ? <button type="button" className={className} onClick={go}>{children}</button>
    : <Link href={href} className={className} onClick={go}>{children}</Link>;
}

type Box = { top: number; left: number; width: number; height: number };
function TourStopCard({ name, stop, at, total, context, back, next, last, pause }: { name: string; stop: TourStop; at: number; total: number; context: Parameters<TourStop["body"]>[0]; back: Move | null; next: Move; last: boolean; pause: () => void }) {
  const { canEdit } = context;
  const card = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const [form, setForm] = useState(false);
  const [low, setLow] = useState(false);
  const done = !!stop.done?.(context);
  const why = typeof stop.why === "function" ? stop.why(context) : stop.why;
  useLayoutEffect(() => {
    let scrolled = false, last = "";
    const measure = () => {
      setForm(!!document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]'));
      const element = stop.target ? [...document.querySelectorAll<HTMLElement>(`[data-tour="${stop.target}"]`)].find((entry) => entry.offsetParent !== null) : null;
      if (!element) { if (last) { last = ""; setBox(null); setPlace(null); } return; }
      if (!scrolled) {
        scrolled = true;
        element.scrollIntoView({ block: window.innerWidth <= 700 ? "start" : "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      }
      const rect = element.getBoundingClientRect(), size = card.current?.getBoundingClientRect();
      const height = document.querySelector('[data-tour="envelope-draft"]')?.getBoundingClientRect().top ?? innerHeight;
      const signature = [rect.top, rect.left, rect.width, rect.height, size?.height, innerWidth, height].map((value) => Math.round(value ?? 0)).join();
      if (signature === last) return;
      last = signature;
      const area = { top: rect.top - 6, left: rect.left - 6, width: rect.width + 12, height: rect.height + 12 };
      setBox(area); setLow(rect.top + rect.height / 2 > height * 0.55);
      setPlace(size && innerWidth > 700 ? placeCard(area, size, { width: innerWidth, height }) : null);
    };
    measure();
    const timer = setInterval(measure, 200);
    addEventListener("scroll", measure, true); addEventListener("resize", measure);
    return () => { clearInterval(timer); removeEventListener("scroll", measure, true); removeEventListener("resize", measure); };
  }, [stop.target]);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"]')) pause(); };
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, [pause]);
  // A form owns the screen while it is open. The tip sits beside it and never takes a click.
  if (form) return stop.form ? <aside className={styles.tip} aria-hidden="true"><strong>{stop.title}</strong><p>{stop.form}</p></aside> : null;
  return (
    <>
      {box ? <div className={styles.light} style={box} aria-hidden="true" /> : null}
      <div ref={card} role="dialog" aria-modal="false" aria-labelledby="tour-title" aria-describedby="tour-body" className={styles.card} data-envelopes={stop.path === "/new/budget" || undefined} data-top={low || undefined} data-floating={place ? true : undefined} style={place ?? undefined}>
        <div className={styles.head}><span>{name} · {at + 1} of {total}</span><button type="button" onClick={pause} aria-label={`Pause ${name.toLowerCase()}`}><X size={17} aria-hidden /></button></div>
        <h2 id="tour-title" ref={title} tabIndex={-1}>{done && <Check size={19} aria-hidden />}{stop.title}{done && <span className="sr-only">, done</span>}</h2>
        <div id="tour-body" aria-live="polite">
          <p>{done && stop.doneText ? stop.doneText(context) : stop.body(context)}</p>
          {stop.compactHint && canEdit && <p className={styles.compactHint}>{stop.compactHint}</p>}
          {why && !done && <p className={styles.why}>{why}</p>}
          {!canEdit && stop.done && <p className={styles.why}>You can view this budget but not change it.</p>}
        </div>
        <div className={styles.actions}>
          {back && <StepControl {...back} className={styles.back}><ArrowLeft size={16} aria-hidden />Back</StepControl>}
          <StepControl {...next} className={stop.done && !done ? styles.skip : styles.next}>{last ? "Finish" : stop.done && !done ? stop.skip ?? "Skip this" : "Next"}{!last && !(stop.done && !done) && <ArrowRight size={16} aria-hidden />}</StepControl>
        </div>
      </div>
    </>
  );
}
