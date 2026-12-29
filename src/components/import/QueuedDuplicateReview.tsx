"use client";
import { useEffect, useState, useRef } from "react";
import type { ParsedTransaction } from "@/lib/import-types";
import type { Category } from "@/lib/types";
import type {
  ReviewEntry,
  QueuedMatch,
  QueuedMatches,
  MergeDetails,
} from "@/lib/duplicate-review";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { MergeEntryForm } from "@/components/new-look/duplicate-merge-editor";
import { budgetRequest, BudgetRequestError } from "@/lib/budget-request";
import { money } from "@/lib/new-look";
import { useResourceVersion } from "@/components/new-look/use-resource-version";


const api = "/api/import/duplicate-review";
export function useQueuedMatches(
  budgetId: number | undefined,
  batchId: string,
  items: ParsedTransaction[],
) {
  const version = useResourceVersion("transactions", "imports");
  const [attempt, retry] = useState(0);
  const revisions = items.map((t) => t.id + ":" + t.revision).join(",");
  const scope = budgetId + ":" + batchId;
  const [state, setState] = useState<{
    scope: string;
    matches: QueuedMatches | null;
    error: boolean;
    loading: boolean;
  }>({ scope: "", matches: null, error: false, loading: true });
  useEffect(() => {
    let active = true;
    if (!budgetId || !batchId || !revisions) {
      setState({ scope, matches: {}, error: false, loading: false });
      return;
    }
    setState((s) => ({
      scope,
      matches: s.scope === scope ? s.matches : null,
      error: s.scope === scope && s.error,
      loading: true,
    }));
    budgetRequest<QueuedMatches>(
      api + "?" + new URLSearchParams({ budgetId: String(budgetId), batchId }),
    )
      .then((matches) => {
        if (active) setState({ scope, matches, error: false, loading: false });
      })
      .catch(() => {
        if (active)
          setState((s) => ({ ...s, error: true, loading: false }));
      });
    return () => {
      active = false;
    };
  }, [scope, budgetId, batchId, revisions, version, attempt]);
  return {
    matches: state.scope === scope ? state.matches ?? {} : {},
    initial: state.scope !== scope || state.matches === null,
    loading: state.loading || state.scope !== scope,
    error: state.error && state.scope === scope,
    refresh: () => retry((x) => x + 1),
  };
}

export function QueuedDuplicateReview({
  row,
  matches,
  batchId,
  categories,
  onClose,
  onSaved,
  onStale,
}: {
  row: ParsedTransaction;
  matches: QueuedMatch[];
  batchId: string;
  categories: Category[];
  onClose: () => void;
  onSaved: (action: string) => void;
  onStale: () => void;
}) {
  const [index, setIndex] = useState(0),
    [editing, setEditing] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [uncertain, setUncertain] = useState(false);
  const pending = useRef<Record<string, unknown> | null>(null);
  const match = matches[index],
    posted = match.entry;
  const queued: ReviewEntry = {
    id: -Number(row.id.slice(7)),
    description: row.description,
    date: row.date,
    revision: row.revision!,
    total_amount: row.amount,
    transaction_type: row.transaction_type,
    is_historical: !!row.is_historical,
    account: posted.account,
    created_at: "",
    envelopes: row.splits.map((s) => s.categoryName + " · " + money(s.amount)),
    splits: row.splits.map((s) => ({
      category_id: s.categoryId,
      amount: s.amount,
      name: s.categoryName,
      tag_ids: s.tag_ids,
    })),
    tags: [],
    sources: [],
  };
  async function decide(
    action: "skip" | "separate" | "merge",
    details?: MergeDetails,
  ) {
    if (busy) return;
    const patch = details
      ? {
          date: details.date,
          description: details.description,
          is_historical: details.is_historical,
          splits: details.splits,
        }
      : undefined;
    const command = pending.current ?? {
      operationId: crypto.randomUUID(),
      expectedBudgetId: row.budgetId,
      batchId,
      action,
      queueId: -queued.id,
      queueRevision: row.revision,
      postedId: posted.id,
      postedRevision: posted.revision,
      patch,
    };
    pending.current = command;
    setBusy(true);
    setError("");
    try {
      const result = await budgetRequest<{ status: string; action: string }>(
        api,
        command,
      );
      if (result.status !== "saved")
        throw new Error("Could not confirm the decision.");
      pending.current = null;
      onSaved(result.action);
    } catch (e) {
      if (e instanceof BudgetRequestError && e.status < 500) {
        pending.current = null;
        setUncertain(false);
        if (e.status === 409) {
          onStale();
          return;
        }
      } else setUncertain(true);
      setError(
        e instanceof Error ? e.message : "Could not save this decision.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle>Review possible duplicate</DialogTitle>
          <DialogDescription>
            {match.strength} · {match.reason}
          </DialogDescription>
        </DialogHeader>
        <p>
          {posted.account} · {money(posted.total_amount)}{" "}
          {posted.transaction_type}
        </p>
        {matches.length > 1 && !editing && (
          <div className="nl-dupe-nav">
            <button
              aria-label="Previous match"
              disabled={busy || uncertain || index === 0}
              onClick={() => setIndex(index - 1)}
            >
              ←
            </button>
            Match {index + 1} of {matches.length}
            <button
              aria-label="Next match"
              disabled={busy || uncertain || index + 1 === matches.length}
              onClick={() => setIndex(index + 1)}
            >
              →
            </button>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {[posted, queued].map((entry, i) => (
            <section
              className="rounded-lg border p-3 min-w-0 break-words"
              key={entry.id}
            >
              <h3 className="font-semibold">
                {i ? "Queued for import" : "Already in your budget"}
              </h3>
              <p>{entry.description}</p>
              <p>{entry.date}</p>
              <p>{entry.envelopes.join(", ") || "No envelope"}</p>
              {entry.is_historical && <p>Historical</p>}
            </section>
          ))}
        </div>
        {error && <p role="alert">{error}</p>}
        {uncertain ? (
          <button
            className="nl-primary"
            disabled={busy}
            onClick={() => void decide("skip")}
          >
            Retry decision
          </button>
        ) : editing ? (
          <MergeEntryForm
            queued
            availableCategories={categories}
            pair={{
              ...match,
              entries: [posted, queued],
              suggestedId: posted.id,
            }}
            base={posted}
            disabled={busy}
            onCancel={() => setEditing(false)}
            onSave={(details) => void decide("merge", details)}
          />
        ) : (
          <>
            <p>
              Skip the queued copy to keep the saved transaction as it is, or
              merge to choose which details to keep.
            </p>
            <div className="nl-dupe-actions">
              <button
                className="nl-primary"
                disabled={busy}
                onClick={() => setEditing(true)}
              >
                Merge details…
              </button>
              <button
                className="nl-secondary"
                disabled={busy}
                onClick={() => void decide("skip")}
              >
                Skip queued duplicate
              </button>
              <button
                className="nl-secondary"
                disabled={busy}
                onClick={() => void decide("separate")}
              >
                These are separate
              </button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
