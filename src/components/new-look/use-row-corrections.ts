"use client";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { BudgetRequestError } from "@/lib/budget-request";
import { isMoneyCommandRejected } from "@/lib/money-command-errors";
import type {
  CorrectionResult,
  TransactionCorrection,
} from "@/lib/transaction-corrections";
import { useMoneyCommand } from "./use-money-command";

interface Correction {
  id: number;
  revision?: string;
  patch: TransactionCorrection;
  field: "envelope" | "account";
  /** Shown in the row while it saves. */
  showing: string;
  onSaved: (revision: string) => void;
}

/** Changes made right in the list. They save one after another, so somebody can go
 * down the list without waiting, and each one is checked against the version they saw. */
export function useRowCorrections(
  budgetId: number | undefined,
  onChangedElsewhere: () => void,
) {
  const command = useMoneyCommand(budgetId);
  const last = useRef<Promise<void>>(Promise.resolve());
  const [saving, setSaving] = useState<
    ReadonlyMap<number, { field: Correction["field"]; name: string }>
  >(new Map());
  const stuck = useRef<Correction | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const done = (id: number) =>
    setSaving((old) => new Map([...old].filter(([key]) => key !== id)));
  function finish(correction: Correction, result: CorrectionResult) {
    done(correction.id);
    const saved = result.records?.find((r) => r.id === correction.id);
    if (saved) correction.onSaved(saved.revision);
    else onChangedElsewhere();
  }
  function fail(correction: Correction, error: unknown) {
    const message =
      error instanceof Error ? error.message : "Could not confirm this change.";
    if (isMoneyCommandRejected(error)) {
      done(correction.id);
      if (
        error instanceof BudgetRequestError &&
        error.code === "STALE_RECORD"
      ) {
        toast.error(
          "Somebody changed this transaction since you opened the list. Nothing was saved. The list now has the latest version.",
        );
        onChangedElsewhere();
      } else toast.error(message);
      return;
    }
    // It may have been saved. Nothing else goes out until that's known.
    stuck.current = correction;
    setUnconfirmed(message);
  }
  function save(correction: Correction) {
    setSaving((old) =>
      new Map(old).set(correction.id, {
        field: correction.field,
        name: correction.showing,
      }),
    );
    last.current = last.current.then(async () => {
      if (stuck.current || !correction.revision) {
        done(correction.id);
        toast.error(
          stuck.current
            ? "Check the unfinished change first. This one wasn’t saved."
            : "Refresh the list before changing this transaction.",
        );
        return;
      }
      try {
        finish(
          correction,
          await command.run<CorrectionResult>("/api/transactions/corrections", {
            records: [{ id: correction.id, revision: correction.revision }],
            patch: correction.patch,
          }),
        );
      } catch (error) {
        fail(correction, error);
      }
    });
  }
  async function check() {
    const correction = stuck.current;
    if (!correction || checking) return;
    setChecking(true);
    try {
      const result = await command.retry<CorrectionResult>();
      stuck.current = null;
      setUnconfirmed(null);
      finish(correction, result);
    } catch (error) {
      if (isMoneyCommandRejected(error)) {
        stuck.current = null;
        setUnconfirmed(null);
      }
      fail(correction, error);
    } finally {
      setChecking(false);
    }
  }
  return { save, saving, unconfirmed, check, checking };
}
