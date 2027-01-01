"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFeatures } from "@/contexts/FeatureContext";
import type { Category } from "@/lib/types";
import type { EnvelopeSetupDraft } from "@/lib/budget-setup";
import { BudgetRequestError } from "@/lib/budget-request";
import {
  editPlanDraft,
  envelopePlan,
  planPayload,
  rebasePlanRow,
  type PlanEntry,
  type PlanPermissions,
  type PlanRow,
} from "@/lib/envelope-plan-draft";
import { budgetRequest, useBudget, useUnsavedChanges } from "./budget-context";
import { guardedMetadata } from "./record-guard";

type Entries = Map<number, PlanEntry>;

/** Each request is independent. Keep failures in the editor, never resubmit
 * confirmed changes, and stop the batch if access or budget scope changes. */
export async function savePlanRows(
  changed: PlanRow[],
  budgetId: number,
  permissions: PlanPermissions,
  active: () => boolean,
) {
  const failed: Entries = new Map();
  const saved = new Map<number, Category>();
  let blocked = false;
  for (const row of changed) {
    const { id, original, draft } = row;
    if (blocked || !active()) {
      failed.set(id, {
        original,
        draft,
        error: "Saving stopped. Check your access to this budget.",
      });
      continue;
    }
    try {
      const body = planPayload(row, permissions);
      const result = original
        ? await budgetRequest<Category>(
            `/api/categories/${id}`,
            {
              ...body,
              ...guardedMetadata(original, budgetId),
            },
            "PATCH",
          )
        : await budgetRequest<Category>(
            "/api/categories",
            {
              ...body,
              expectedBudgetId: budgetId,
            },
            "POST",
          );
      if (!result?.id || (original && result.id !== id))
        throw new Error(
          "The save could not be confirmed. Check the refreshed list before retrying.",
        );
      saved.set(id, result);
    } catch (err) {
      if (
        err instanceof BudgetRequestError &&
        (err.status === 401 ||
          err.status === 403 ||
          err.code === "BUDGET_CHANGED")
      )
        blocked = true;
      failed.set(id, {
        original,
        draft,
        error:
          err instanceof Error ? err.message : "Could not save this envelope.",
      });
    }
  }
  return { failed, saved };
}

/** BudgetScope remounts this editor when either the user or budget changes.
 * In-flight submissions also check that scope before every write. */
export function useEnvelopePlan() {
  const { data, canEdit: writeAccess, refresh, refreshVersion } = useBudget();
  const {
    hasPremium,
    isFeatureEnabled,
    loading,
    error: featureError,
  } = useFeatures();
  const advanced = hasPremium && isFeatureEnabled("category_types");
  const priorityEnabled = hasPremium && isFeatureEnabled("priority_system");
  const canEdit = !!data && writeAccess && !loading && !featureError;
  const [entries, setEntries] = useState<Entries>(new Map());
  const [error, setError] = useState("");
  // A refresh can include the first successful request while the rest of the
  // batch is still running. Keep showing exactly what was reviewed until the
  // final read and the failed drafts can be displayed together.
  const [submitted, setSubmitted] = useState<{
    scope: string;
    plan: ReturnType<typeof envelopePlan>;
  } | null>(null);
  const busy = useRef(false);
  const nextId = useRef(-1);
  const scope = data ? `${data.userId}:${data.identity.activeAccountId}` : "";
  const saving = submitted?.scope === scope;
  const active = useRef(scope);
  const version = useRef(refreshVersion);
  useEffect(() => {
    version.current = refreshVersion;
  }, [refreshVersion]);
  useEffect(() => {
    active.current = canEdit ? scope : "";
    return () => {
      active.current = "";
    };
  }, [canEdit, scope]);

  // A successful write followed by a failed read must not bring back the old
  // values or let a retry create a second copy. Use the returned records until
  // the next successful snapshot, then let the budget provider take over.
  const [confirmed, setConfirmed] = useState<{
    version: number;
    categories: Category[];
  } | null>(null);
  const plan = useMemo(() => {
    if (submitted?.scope === scope) return submitted.plan;
    let categories = data?.categories ?? [];
    if (confirmed && confirmed.version === refreshVersion) {
      const merged = new Map(categories.map((c) => [c.id, c]));
      for (const c of confirmed.categories) merged.set(c.id, c);
      categories = [...merged.values()];
    }
    return envelopePlan(categories, entries, {
      advanced,
      priorityEnabled,
      canEdit,
    });
  }, [
    submitted,
    scope,
    data,
    entries,
    advanced,
    priorityEnabled,
    canEdit,
    confirmed,
    refreshVersion,
  ]);
  useUnsavedChanges(plan.changed.length > 0 || saving);

  function edit(id: number, patch: Partial<EnvelopeSetupDraft>) {
    const row = plan.rows.find((r) => r.id === id);
    if (!row?.editable || busy.current) return;
    if (patch.priority !== undefined && !priorityEnabled) return;
    if (
      patch.purpose !== undefined &&
      (!advanced || patch.purpose === "system")
    )
      return;
    if (
      !row.planEditable &&
      ("monthly" in patch || "annual" in patch || "target" in patch)
    )
      return;
    setEntries((previous) => {
      const prior = previous.get(id);
      const base = prior && prior.original === row.original ? prior : row;
      const draft = editPlanDraft(base.draft, patch, base.original);
      return new Map(previous).set(id, { original: base.original, draft });
    });
    setError("");
  }

  function add(draft: EnvelopeSetupDraft) {
    if (!canEdit || busy.current)
      throw new Error("Editing is currently unavailable.");
    const id = nextId.current--;
    setEntries((previous) =>
      new Map(previous).set(id, { original: null, draft: { ...draft } }),
    );
    setError("");
    return id;
  }

  function revert(id: number) {
    if (busy.current) return;
    setEntries((previous) => {
      const next = new Map(previous);
      next.delete(id);
      return next;
    });
    setError("");
  }

  function discard() {
    if (busy.current) return;
    setEntries(new Map());
    setError("");
  }

  function rebase(id: number) {
    const row = plan.rows.find((r) => r.id === id);
    if (busy.current || !row?.editable || !row.conflict) return;
    setEntries((previous) => new Map(previous).set(id, rebasePlanRow(row)));
    setError("");
  }

  async function save() {
    if (busy.current || !data || !plan.canSave || active.current !== scope)
      return false;
    busy.current = true;
    setSubmitted({ scope, plan });
    setError("");
    try {
      const { saved, failed } = await savePlanRows(
        plan.changed,
        data.identity.activeAccountId,
        { advanced, priorityEnabled, canEdit },
        () => active.current === scope,
      );
      let refreshFailed = false;
      try {
        await refresh();
      } catch {
        refreshFailed = true;
        setConfirmed({
          version: version.current,
          categories: [...saved.values()],
        });
      }
      if (!refreshFailed) setConfirmed(null);
      setEntries(failed);
      if (failed.size) {
        setError(
          saved.size
            ? `${saved.size} saved. Review the remaining edits and try again.`
            : "Couldn’t save your edits. Review the marked envelopes and try again.",
        );
        return false;
      }
      if (refreshFailed)
        setError("Changes saved. Refresh your budget before editing again.");
      return true;
    } finally {
      busy.current = false;
      setSubmitted(null);
    }
  }
  return {
    ...plan,
    advanced,
    priorityEnabled,
    canEdit,
    saving,
    canSave: !saving && plan.canSave,
    error,
    edit,
    add,
    revert,
    discard,
    rebase,
    save,
  };
}

export type EnvelopePlan = ReturnType<typeof useEnvelopePlan>;
