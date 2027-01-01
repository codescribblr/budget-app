import { prepareEnvelopeSetup, type EnvelopeSetupDraft } from "./budget-setup";
import { cents, ordinaryEnvelopes, parseMoney } from "./new-look";
import type { Category } from "./types";

type Draft = EnvelopeSetupDraft;
type Issues = Partial<Record<keyof Draft, string>>;
export type PlanPermissions = {
  canEdit: boolean;
  advanced: boolean;
  priorityEnabled: boolean;
};
export interface PlanEntry {
  original: Category | null;
  draft: Draft;
  error?: string;
}
export interface PlanRow extends PlanEntry {
  id: number;
  category: Category;
  monthly: number | null;
  dirty: boolean;
  editable: boolean;
  planEditable: boolean;
  issues: Issues;
  error: string;
  missing: boolean;
  conflict: boolean;
}

const maxAmount = 99_999_999.99;
const format = (value: number) => String(cents(value) / 100);
const monthShare = (annual: number) => Math.round(cents(annual) / 12) / 100;
const normalized = (name: string) => name.trim().toLowerCase();

function amount(value: string) {
  const number = parseMoney(value);
  return number !== null && number >= 0 && number <= maxAmount ? number : null;
}

export function planDraft(category: Category | null): Draft {
  const purpose = category?.category_type || "monthly_expense";
  const monthly = category?.monthly_amount ?? 0;
  const annual =
    purpose === "accumulation" && category?.annual_target != null
      ? category.annual_target
      : (cents(monthly) * 12) / 100;
  return {
    name: category?.name ?? "",
    purpose,
    monthly: format(purpose === "accumulation" ? monthShare(annual) : monthly),
    annual: format(annual),
    target: format(category?.target_balance ?? 0),
    priority: category?.priority ?? 5,
    notes: category?.notes ?? "",
  };
}

/** The last amount edited drives its counterpart. Don't turn an exact yearly
 * target into twelve rounded monthly payments when editing unrelated fields. */
export function editPlanDraft(
  previous: Draft,
  patch: Partial<Draft>,
  original?: Category | null,
): Draft {
  const next = { ...previous, ...patch };
  if (patch.annual !== undefined) {
    const annual = amount(next.annual);
    next.monthly = annual === null ? "" : format(monthShare(annual));
  } else if (patch.monthly !== undefined) {
    const monthly = amount(next.monthly);
    const oldAnnual = amount(previous.annual);
    if (monthly === null) next.annual = "";
    else if (oldAnnual === null || monthShare(oldAnnual) !== monthly) {
      const exact =
        original?.category_type === "accumulation"
          ? original.annual_target
          : undefined;
      next.annual =
        exact != null && monthShare(exact) === monthly
          ? format(exact)
          : format((cents(monthly) * 12) / 100);
    }
  }
  return next;
}

export function planIssues(draft: Draft, otherNames: string[] = []): Issues {
  const issues: Issues = {};
  if (!draft.name.trim() || draft.name.trim().length > 100)
    issues.name = "Enter a name of up to 100 characters.";
  else if (
    otherNames.some((name) => normalized(name) === normalized(draft.name))
  )
    issues.name = "Choose a different envelope name.";
  const invalid = "Enter $0 to $99,999,999.99 with up to two decimals.";
  if (amount(draft.monthly) === null) issues.monthly = invalid;
  if (draft.purpose === "accumulation" && amount(draft.annual) === null)
    issues.annual = invalid;
  if (draft.purpose === "target_balance" && amount(draft.target) === null)
    issues.target = invalid;
  if (draft.purpose === "system")
    issues.purpose = "Set up report-only categories separately.";
  if (draft.notes.length > 5000)
    issues.notes = "Use 5,000 characters or fewer.";
  if (
    !Number.isInteger(draft.priority) ||
    draft.priority < 1 ||
    draft.priority > 10
  )
    issues.priority = "Choose a priority from 1 to 10.";
  return issues;
}

/** Compare to the first edited revision, never an unseen background refresh.
 * Type-specific values travel together when the user changes purpose. */
function changes({ original, draft }: PlanEntry): Partial<Draft> {
  if (!original) return draft;
  const before = planDraft(original);
  const fields: Partial<Draft> = {};
  if (before.name.trim() !== draft.name.trim()) fields.name = draft.name;
  if (before.notes.trim() !== draft.notes.trim()) fields.notes = draft.notes;
  if (before.priority !== draft.priority) fields.priority = draft.priority;
  const newPurpose = before.purpose !== draft.purpose;
  if (newPurpose) fields.purpose = draft.purpose;
  const basis = draft.purpose === "accumulation" ? "annual" : "monthly";
  if (newPurpose || amount(before[basis]) !== amount(draft[basis]))
    fields[basis] = draft[basis];
  if (
    draft.purpose === "target_balance" &&
    (newPurpose || amount(before.target) !== amount(draft.target))
  )
    fields.target = draft.target;
  return fields;
}

function hasTargetChange(fields: Partial<Draft>) {
  return (
    fields.purpose !== undefined ||
    fields.monthly !== undefined ||
    fields.annual !== undefined ||
    fields.target !== undefined
  );
}

export function rebasePlanRow(row: PlanRow): PlanEntry {
  const fields = changes(row);
  const latest = planDraft(row.category);
  // If a different device changed the purpose, an explicit yearly or reserve
  // edit still refers to that purpose. Never silently drop that field.
  if (fields.annual !== undefined || fields.target !== undefined)
    fields.purpose = row.draft.purpose;
  return { original: row.category, draft: editPlanDraft(latest, fields) };
}

function newCategory(id: number, draft: Draft): Category {
  return {
    id,
    name: draft.name,
    monthly_amount: 0,
    current_balance: 0,
    sort_order: Number.MAX_SAFE_INTEGER,
    is_system: false,
    category_type:
      draft.purpose === "system" ? "monthly_expense" : draft.purpose,
    created_at: "",
    updated_at: "",
  };
}

/** An adjustment or reorder changes the record revision without changing
 * the plan. Require positive evidence of that change and compare every
 * other field, including goal flags and exact targets, before accepting it. */
function onlyBalanceOrOrderChanged(before: Category, latest: Category) {
  if (!before.revision || !latest.revision) return false;
  if (
    before.current_balance === latest.current_balance &&
    before.sort_order === latest.sort_order
  )
    return false;
  const keys = new Set([
    ...Object.keys(before),
    ...Object.keys(latest),
  ] as (keyof Category)[]);
  for (const key of keys) {
    if (
      key === "current_balance" ||
      key === "sort_order" ||
      key === "revision" ||
      key === "updated_at"
    )
      continue;
    if (before[key] !== latest[key]) return false;
  }
  return true;
}

export function envelopePlan(
  categories: Category[],
  drafts: ReadonlyMap<number, PlanEntry>,
  { canEdit, advanced, priorityEnabled }: PlanPermissions,
) {
  const active = ordinaryEnvelopes(categories);
  const current = new Map(active.map((c) => [c.id, c]));
  // Keep harmless formatting like "25." while typing. Once the record
  // changes remotely, only genuine edits can override the refreshed value.
  const entries = new Map(drafts);
  for (const [id, entry] of entries) {
    const latest = current.get(id);
    if (!entry.original || latest?.revision === entry.original.revision)
      continue;
    if (!Object.keys(changes(entry)).length) entries.delete(id);
    else if (latest && onlyBalanceOrOrderChanged(entry.original, latest))
      entries.set(id, { ...entry, original: latest });
  }
  const ids = new Set([...current.keys(), ...entries.keys()]);
  const names = new Map<string, number>();
  for (const id of ids) {
    const name = normalized(
      entries.get(id)?.draft.name ?? current.get(id)!.name,
    );
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  const rows: PlanRow[] = [];
  let total: number | null = 0;
  for (const id of ids) {
    const latest = current.get(id);
    const entry = entries.get(id);
    const original = entry ? entry.original : latest!;
    const draft = entry?.draft ?? planDraft(original);
    const category = latest ?? original ?? newCategory(id, draft);
    const fields = entry ? changes(entry) : {};
    const dirty = !original || Object.keys(fields).length > 0;
    const missing = !!original && (!latest || !!latest.recordMissing);
    const conflict =
      dirty && !missing && !!original && original.revision !== latest?.revision;
    const editable =
      canEdit &&
      !missing &&
      !category.is_goal &&
      (!original || !!category.revision);
    const planEditable =
      editable &&
      (advanced ||
        !category.category_type ||
        category.category_type === "monthly_expense");
    const issues = dirty ? planIssues(draft) : {};
    if (
      fields.name !== undefined &&
      (names.get(normalized(draft.name)) ?? 0) > 1
    )
      issues.name = "Choose a different envelope name.";
    const locked =
      original?.category_type && original.category_type !== "monthly_expense";
    if (
      !advanced &&
      ((locked && hasTargetChange(fields)) ||
        (fields.purpose !== undefined && draft.purpose !== "monthly_expense"))
    )
      issues.purpose = "Enable envelope types to save this change.";
    if (!priorityEnabled) {
      if (
        fields.priority !== undefined &&
        draft.priority !== (original?.priority ?? 5)
      )
        issues.priority = "Enable funding priorities to save this change.";
      else delete issues.priority;
    }
    let error = entry?.error ?? "";
    if (missing)
      error =
        "This envelope is no longer available. Your edits are still here for review.";
    else if (dirty && category.is_goal)
      error = "This envelope is now managed by a goal.";
    else if (original && !category.revision)
      error = "Refresh the envelope before editing.";
    else if (conflict)
      error =
        "This envelope changed elsewhere. Review the latest values before saving.";
    const monthly = amount(draft.monthly);
    rows.push({
      id,
      category,
      original,
      draft,
      monthly,
      dirty,
      editable,
      planEditable,
      issues,
      error,
      conflict,
      missing,
    });
    if (!missing && total !== null)
      total = monthly === null ? null : total + cents(monthly);
  }
  const changed = rows.filter((row) => row.dirty);
  const canSave =
    changed.length > 0 &&
    changed.every(
      (row) => row.editable && !row.conflict && !Object.keys(row.issues).length,
    );
  return { rows, changed, total: total === null ? null : total / 100, canSave };
}

/** Guarded writes must carry the purpose when a number changes so the server
 * recalculates its linked targets. The yearly target alone is authoritative. */
export function planPayload(row: PlanRow, permissions: PlanPermissions) {
  if (
    !permissions.canEdit ||
    !row.dirty ||
    !row.editable ||
    row.missing ||
    row.conflict ||
    Object.keys(row.issues).length
  )
    throw new Error("Review this envelope before saving.");
  const { draft, original } = row;
  const body = prepareEnvelopeSetup(
    draft,
    original,
    permissions.advanced,
    permissions.priorityEnabled,
  );
  if (!original) return { ...body, monthly_amount: row.monthly! };
  const fields = changes(row);
  if (fields.name === undefined) delete body.name;
  if (fields.notes === undefined) delete body.notes;
  if (fields.priority === undefined) delete body.priority;
  if (fields.annual === undefined) delete body.annual_target;
  if (fields.monthly === undefined) delete body.monthly_amount;
  if (fields.target === undefined) delete body.target_balance;
  if (!hasTargetChange(fields)) delete body.category_type;
  return body;
}
