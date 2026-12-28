"use client";
import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { defaultSettings } from "@/lib/recurring-charges/alerts";
import { findRecurringCharges } from "@/lib/recurring-charges/find";
import { messageFor } from "@/lib/recurring-charges/message";
import type { System } from "@/lib/recurring-charges/old-system";
import { sampleOldItems, samplePurchases } from "@/lib/recurring-charges/sample";
import { weekdayOf } from "@/lib/recurring-charges/schedule";
import type { AlertSettings, AlertType, Choice, OwnSettings } from "@/lib/recurring-charges/types";
import { useBudget } from "../budget-context";
import { NativeSelect } from "../native-select";
import { PageSkeleton } from "../page-skeleton";

/**
 * STUB: the pages read made-up purchases through the real engine, and saves
 * only change this page's memory. To go live, keep this shape and fill it from
 * the database. Pages use nothing else, so they won't need to change.
 */
const previews = {
  list: "Everything it found",
  move: "Offer to move over",
  none: "Nothing found yet",
  empty: "No transactions yet",
  loading: "Loading",
  error: "Can't load",
  unsaved: "Saving fails",
};
type Preview = keyof typeof previews;
const isPreview = (value: string | null): value is Preview => !!value && Object.hasOwn(previews, value);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function useSample() {
  const { today } = useBudget();
  const asked = useSearchParams().get("preview");
  const [preview, setPreview] = useState<Preview>(isPreview(asked) ? asked : "list");
  const [system, setSystem] = useState<System>(preview === "move" ? "old" : "new");
  const [choices, setChoices] = useState(new Map<string, Choice>());
  const [settings, setSettings] = useState<AlertSettings>(defaultSettings);
  const [own, setOwn] = useState(new Map<string, OwnSettings>());

  const found = useMemo(() => {
    const purchases = preview === "none" || preview === "empty" ? [] : samplePurchases(today);
    const everything = findRecurringCharges({ purchases, today });
    return {
      charges: findRecurringCharges({ purchases, today, choices }),
      hidden: everything.filter((charge) => choices.get(charge.key) === "hide"),
    };
  }, [preview, today, choices]);

  /** What was sent stays as it was, whatever gets switched off afterward. */
  const message = useMemo(() => {
    const charges = findRecurringCharges({ purchases: preview === "none" || preview === "empty" ? [] : samplePurchases(today), today });
    return messageFor(charges, { settings: { ...defaultSettings, weekday: weekdayOf(today) }, own: new Map(), lastRoundup: null }, today);
  }, [preview, today]);

  /** Nothing on the page changes until the save is done. */
  async function save() {
    await pause(600);
    if (preview === "unsaved") throw new Error("Preview: this save fails on purpose");
  }
  return {
    preview,
    showPreview(next: Preview) {
      setPreview(next);
      setSystem(next === "move" ? "old" : "new");
    },
    today,
    ...found,
    hasTransactions: preview !== "empty",
    settings,
    own,
    /** This person's latest message, newest first. The page for an older one loads it by its id. */
    messages: message ? [{ ...message, id: "sample" }] : [],
    system,
    oldItems: preview === "move" ? sampleOldItems : [],
    async choose(key: string, choice: Choice | null) {
      await save();
      setChoices((all) => changed(all, key, choice));
    },
    async saveSettings(patch: Partial<AlertSettings>) {
      await save();
      setSettings((all) => ({ ...all, ...patch }));
    },
    /** The same as the usual setting means it follows that again. No type clears every one. */
    async saveOwn(key: string, type?: AlertType, value: boolean | null = null) {
      await save();
      setOwn((all) => {
        const mine = { ...(type && all.get(key)) };
        if (type && value !== null && value !== settings[type]) mine[type] = value;
        else if (type) delete mine[type];
        return changed(all, key, Object.keys(mine).length ? mine : null);
      });
    },
    async switchSystem(next: System) {
      await save();
      setSystem(next);
    },
  };
}
function changed<T>(all: Map<string, T>, key: string, value: T | null) {
  const next = new Map(all);
  if (value === null) next.delete(key);
  else next.set(key, value);
  return next;
}

const SubscriptionsContext = createContext<ReturnType<typeof useSample> | null>(null);
export function useSubscriptions() {
  const context = useContext(SubscriptionsContext);
  if (!context) throw new Error("SubscriptionsProvider is required");
  return context;
}

export function SubscriptionsProvider({ children }: { children: ReactNode }) {
  const data = useSample();
  const { preview, showPreview } = data;
  return (
    <SubscriptionsContext.Provider value={data}>
      <div className="nl-notice nl-subs-preview">
        <label>
          Preview{" "}
          <NativeSelect aria-label="Preview" value={preview} onChange={(event) => showPreview(event.target.value as Preview)}>
            {Object.entries(previews).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </NativeSelect>
        </label>
        <span>Made-up data. Nothing is saved or sent.</span>
      </div>
      {preview === "loading" ? (
        <PageSkeleton />
      ) : preview === "error" ? (
        <section className="nl-panel" role="alert">
          <h2>We couldn’t load your subscriptions</h2>
          <p>Nothing is lost. Check your connection and try again.</p>
          <button type="button" className="nl-primary" onClick={() => showPreview("list")}>Try again</button>
        </section>
      ) : (
        children
      )}
    </SubscriptionsContext.Provider>
  );
}

/** One save at a time per control. A second tap does nothing until the first settles. */
export function useSaving() {
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  async function run(save: () => Promise<void>, done?: () => void) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      await save();
      done?.();
    } catch {
      toast.error("That didn’t save. Please try again.");
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  return [saving, run] as const;
}
