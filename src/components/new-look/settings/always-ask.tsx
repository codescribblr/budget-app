"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { OptionToggle } from "@/components/ui/option-toggle";
import { budgetRequest } from "@/lib/budget-request";
import { useBudget } from "../budget-context";
import { SkeletonRows } from "../skeleton-sections";
import { useResourceVersion } from "../use-resource-version";

type Merchant = {
  merchantId: number;
  revision: string;
  name: string;
  /** Turned off just now. It stays in the list so it can go right back on. */
  off?: boolean;
};
const api = "/api/import/always-ask";

/** The one place to see, and undo, every "Always ask me for this merchant". */
export function AlwaysAskMerchants() {
  const { data, error } = useBudget();
  if (!data && error) return null;
  const budgetId = data?.identity.activeAccountId;
  return (
    <section className="nl-settings-panel nl-always-ask" aria-labelledby="always-ask">
      <h2 id="always-ask">Merchants that always ask you</h2>
      <p>
        Imports can use your past choices to pick an envelope. These merchants
        wait for you instead, because you turned on “Always ask me” while
        reviewing an import.
      </p>
      {budgetId ? <List key={budgetId} budgetId={budgetId} /> : <Loading />}
    </section>
  );
}
const Loading = () => (
  <SkeletonRows kind="toggles" count={2} label="Loading merchants" />
);
function List({ budgetId }: { budgetId: number }) {
  const { canEdit } = useBudget();
  const [merchants, setMerchants] = useState<Merchant[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState<number | null>(null);
  const version = useResourceVersion("imports");
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const turn = ++sequence.current;
    setFailed(false);
    try {
      const { merchants: latest } = await budgetRequest<{ merchants: Merchant[] }>(
        `${api}?budgetId=${budgetId}`,
      );
      if (turn !== sequence.current) return;
      setMerchants((old) =>
        [
          ...latest,
          ...(old ?? []).filter(
            (m) => m.off && !latest.some((n) => n.merchantId === m.merchantId),
          ),
        ].sort((a, b) => a.name.localeCompare(b.name)),
      );
    } catch {
      if (turn === sequence.current) setFailed(true);
    }
  }, [budgetId]);
  useEffect(() => {
    void load();
    return () => {
      sequence.current++;
    };
  }, [load, version]);
  async function choose(merchant: Merchant, alwaysAsk: boolean) {
    if (saving !== null) return;
    setSaving(merchant.merchantId);
    try {
      const { revision } = await budgetRequest<{ revision: string }>(api, {
        expectedBudgetId: budgetId,
        merchantId: merchant.merchantId,
        revision: merchant.revision,
        alwaysAsk,
      });
      setMerchants((old) =>
        (old ?? []).map((m) =>
          m.merchantId === merchant.merchantId
            ? { ...m, revision, off: !alwaysAsk }
            : m,
        ),
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not save this choice.",
      );
      // One that was turned off comes back from the app, if it's on again.
      setMerchants((old) => old && old.filter((m) => m !== merchant || !m.off));
      void load();
    } finally {
      setSaving(null);
    }
  }
  if (!merchants)
    return failed ? (
      <div role="alert">
        <p>We couldn’t load these merchants.</p>
        <button className="nl-secondary" onClick={() => void load()}>
          Try again
        </button>
      </div>
    ) : (
      <Loading />
    );
  if (!merchants.length)
    return (
      <p className="nl-always-ask-empty">
        None yet. Turn on “Always ask me” for a merchant while you review an
        import, and it shows up here.
      </p>
    );
  return (
    <ul>
      {merchants.map((merchant) => (
        <li key={merchant.merchantId}>
          <label>
            <span>
              <strong>{merchant.name}</strong>
              <small>
                {saving === merchant.merchantId
                  ? "Saving…"
                  : merchant.off
                    ? "Off. Imports can use your past choices again."
                    : "Always asks you"}
              </small>
            </span>
            <OptionToggle
              checked={!merchant.off}
              disabled={!canEdit || saving !== null}
              onCheckedChange={(on) => void choose(merchant, on)}
            />
          </label>
        </li>
      ))}
    </ul>
  );
}
