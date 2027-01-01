import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Category } from "../types";
import { BudgetRequestError } from "../budget-request";
import { savePlanRows } from "@/components/new-look/use-envelope-plan";
import {
  editPlanDraft,
  envelopePlan,
  planDraft,
  planIssues,
  planPayload,
  rebasePlanRow,
  type PlanEntry,
} from "../envelope-plan-draft";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/components/new-look/budget-context", () => ({
  budgetRequest: request,
}));
vi.mock("@/contexts/FeatureContext", () => ({}));

const options = { advanced: true, priorityEnabled: true, canEdit: true };
const expense: Category = {
  id: 1,
  revision: "first",
  name: "Groceries",
  monthly_amount: 250,
  current_balance: 90.12,
  notes: "Old",
  priority: 6,
  category_type: "monthly_expense",
  sort_order: 1,
  is_system: false,
  created_at: "",
  updated_at: "",
};
const yearly: Category = {
  ...expense,
  id: 2,
  name: "Car insurance",
  category_type: "accumulation",
  annual_target: 900.01,
  monthly_amount: 75,
};
function entry(
  original: Category | null,
  edits: Partial<PlanEntry["draft"]>,
): PlanEntry {
  return {
    original,
    draft: editPlanDraft(planDraft(original), edits, original),
  };
}
const create = entry(null, {
  name: "New reserve",
  purpose: "target_balance",
  target: "1000",
  monthly: "15",
});
const changes = new Map([
  [expense.id, entry(expense, { monthly: "350" })],
  [yearly.id, entry(yearly, { annual: "1000.06" })],
  [-1, create],
]);

describe("monthly plan drafts", () => {
  it("adds monthly contributions once and never counts system, archived, or buffer balances", () => {
    const result = envelopePlan(
      [
        expense,
        yearly,
        { ...expense, id: 3, is_goal: true },
        { ...expense, id: 4, is_archived: true },
        { ...expense, id: 5, is_buffer: true },
        { ...expense, id: 6, is_system: true },
      ],
      changes,
      options,
    );
    expect(result.total).toBe(350 + 83.34 + 250 + 15);
    expect(result.rows.map((row) => row.id)).toEqual([1, 2, 3, -1]);
    expect(result.rows[2].editable).toBe(false);
    expect(result.canSave).toBe(true);
    expect(result.rows[3].category.current_balance).toBe(0);
    expect(planPayload(result.rows[3], options)).toEqual({
      category_type: "target_balance",
      name: "New reserve",
      notes: "",
      monthly_amount: 15,
      target_balance: 1000,
      priority: 5,
    });
    expect(planPayload(result.rows[1], options)).toEqual({
      category_type: "accumulation",
      annual_target: 1000.06,
    });
  });
  it("keeps exact annual cents while editing metadata, syncing monthly amounts, or returning to the original", () => {
    const start = planDraft(yearly);
    const exact = editPlanDraft(start, { monthly: "75.00" });
    expect(exact.annual).toBe("900.01");
    const other = editPlanDraft(start, { monthly: "80.25" });
    expect(other.annual).toBe("963");
    expect(editPlanDraft(other, { monthly: "75" }, yearly).annual).toBe(
      "900.01",
    );
    const drafts = new Map<number, PlanEntry>([
      [2, { original: yearly, draft: exact }],
    ]);
    expect(envelopePlan([yearly], drafts, options).changed).toHaveLength(0);
    drafts.set(2, entry(yearly, { notes: "  New note  " }));
    const { rows } = envelopePlan([yearly], drafts, options);
    expect(planPayload(rows[0], options)).toEqual({ notes: "New note" });
  });
  it("converts an everyday plan to yearly and to reserve without submitting balances", () => {
    const toYear = entry(expense, { purpose: "accumulation" });
    const toReserve = entry(yearly, {
      purpose: "target_balance",
      target: "900",
    });
    const { rows } = envelopePlan(
      [expense, yearly],
      new Map([
        [1, toYear],
        [2, toReserve],
      ]),
      options,
    );
    expect(planPayload(rows[0], options)).toEqual({
      category_type: "accumulation",
      annual_target: 3000,
    });
    expect(planPayload(rows[1], options)).toEqual({
      category_type: "target_balance",
      monthly_amount: 75,
      target_balance: 900,
    });
  });
  it("only sends enabled fields and blocks capabilities revoked mid-edit", () => {
    const limited = { ...options, advanced: false, priorityEnabled: false };
    const drafts = new Map([[2, entry(yearly, { name: "Insurance" })]]);
    const { rows } = envelopePlan([yearly], drafts, limited);
    expect(rows[0].editable).toBe(true);
    expect(rows[0].planEditable).toBe(false);
    expect(planPayload(rows[0], limited)).toEqual({ name: "Insurance" });
    drafts.set(2, entry(yearly, { priority: 2, monthly: "80" }));
    expect(envelopePlan([yearly], drafts, limited).canSave).toBe(false);
    expect(
      envelopePlan([yearly], drafts, { ...options, canEdit: false }).canSave,
    ).toBe(false);
    expect(
      envelopePlan([{ ...yearly, is_goal: true }], drafts, options).canSave,
    ).toBe(false);
    expect(
      envelopePlan([{ ...yearly, revision: undefined }], drafts, options)
        .canSave,
    ).toBe(false);
  });
  it("lets fresh amounts replace harmless formatting on a clean row", () => {
    const edited = new Map([[1, entry(expense, { monthly: "250." })]]);
    expect(envelopePlan([expense], edited, options).rows[0].draft.monthly).toBe(
      "250.",
    );
    const latest = { ...expense, revision: "newer", monthly_amount: 320 };
    const next = envelopePlan([latest], edited, options);
    expect(next.rows[0].original).toBe(latest);
    expect(next.rows[0].draft.monthly).toBe("320");
    expect(next.changed).toHaveLength(0);
    expect(next.total).toBe(320);
    expect(envelopePlan([], edited, options).rows).toEqual([]);
  });
  it.each([{ current_balance: 70 }, { sort_order: 4 }])(
    "keeps edits across an unrelated money move or reorder, %o",
    (changed) => {
      const latest = {
        ...yearly,
        revision: "balance",
        updated_at: "later",
        ...changed,
      };
      const drafts = new Map([[2, entry(yearly, { annual: "999.99" })]]);
      const result = envelopePlan([latest], drafts, options);
      expect(result.changed[0].original).toBe(latest);
      expect(result.changed[0].draft.annual).toBe("999.99");
      expect(result.canSave).toBe(true);
      expect(planPayload(result.changed[0], options)).toEqual({
        category_type: "accumulation",
        annual_target: 999.99,
      });
      expect(
        envelopePlan([{ ...latest, annual_target: 900.02 }], drafts, options)
          .canSave,
      ).toBe(false);
      expect(
        envelopePlan([{ ...latest, notes: "Changed" }], drafts, options)
          .canSave,
      ).toBe(false);
      expect(
        envelopePlan([{ ...yearly, revision: "unknown" }], drafts, options)
          .canSave,
      ).toBe(false);
    },
  );
  it("retains the reviewed revision and merges only edited fields after explicit review", () => {
    const incoming = {
      ...expense,
      name: "Food",
      priority: 3,
      revision: "newer",
      current_balance: 27,
    };
    const drafts = new Map([[1, entry(expense, { notes: "My note" })]]);
    const result = envelopePlan([incoming], drafts, options);
    const [row] = result.changed;
    expect(row.category).toBe(incoming);
    expect(row.original).toBe(expense);
    expect(row.draft.notes).toBe("My note");
    expect(row.conflict).toBe(true);
    expect(result.canSave).toBe(false);
    expect(() => planPayload(row, options)).toThrow();
    drafts.set(1, rebasePlanRow(row));
    const reviewed = envelopePlan([incoming], drafts, options);
    expect(reviewed.canSave).toBe(true);
    expect(reviewed.rows[0].draft).toMatchObject({
      name: "Food",
      priority: 3,
      notes: "My note",
    });
    expect(planPayload(reviewed.rows[0], options)).toEqual({
      notes: "My note",
    });
    expect(
      envelopePlan([{ ...incoming, revision: "again" }], drafts, options)
        .canSave,
    ).toBe(false);
  });
  it("keeps missing edits for review while excluding their obsolete amounts from totals", () => {
    const result = envelopePlan(
      [],
      new Map([[1, entry(expense, { monthly: "350" })]]),
      options,
    );
    expect(result.total).toBe(0);
    expect(result.changed[0]).toMatchObject({
      missing: true,
      editable: false,
      monthly: 350,
    });
    expect(result.canSave).toBe(false);
  });
  it.each(["", "-5", "0.001", "1e2", "100000000"])(
    "doesn't present a made-up total for invalid amounts: %s",
    (monthly) => {
      const result = envelopePlan(
        [yearly],
        new Map([[2, entry(yearly, { monthly })]]),
        options,
      );
      expect(result.total).toBeNull();
      expect(result.canSave).toBe(false);
      expect(result.changed[0].issues.monthly).toBeTruthy();
    },
  );
  it("flags duplicate or missing names and malformed purpose settings", () => {
    expect(planIssues(planDraft(null)).name).toBeTruthy();
    expect(planIssues(create.draft, [" new reserve "]).name).toBeTruthy();
    expect(
      planIssues({ ...create.draft, target: "-1", priority: 11 }),
    ).toMatchObject({
      target: expect.any(String),
      priority: expect.any(String),
    });
    expect(
      planIssues({ ...create.draft, purpose: "system" }).purpose,
    ).toBeTruthy();
    const { canSave } = envelopePlan(
      [{ ...expense, name: "New reserve" }],
      new Map([[-1, create]]),
      options,
    );
    expect(canSave).toBe(false);
  });
});

describe("saving a plan", () => {
  const plan = envelopePlan([expense, yearly], changes, options);
  beforeEach(() => {
    request.mockReset();
  });
  it("retains every failed edit including a new envelope and only retries failures", async () => {
    request
      .mockResolvedValueOnce({
        ...expense,
        monthly_amount: 350,
        revision: "new",
      })
      .mockRejectedValueOnce(Error("Try later"))
      .mockRejectedValueOnce(Error("No response"));
    const { failed, saved } = await savePlanRows(
      plan.changed,
      31,
      options,
      () => true,
    );
    expect([...failed.keys()]).toEqual([2, -1]);
    expect(failed.get(-1)?.draft).toEqual(create.draft);
    expect(failed.get(2)?.original?.revision).toBe("first");
    expect(request.mock.calls[0]).toEqual([
      "/api/categories/1",
      {
        category_type: "monthly_expense",
        monthly_amount: 350,
        expectedRevision: "first",
        expectedBudgetId: 31,
      },
      "PATCH",
    ]);
    expect(request.mock.calls[2]).toEqual([
      "/api/categories",
      expect.objectContaining({ name: "New reserve", expectedBudgetId: 31 }),
      "POST",
    ]);
    request
      .mockReset()
      .mockResolvedValueOnce({ ...yearly, revision: "new" })
      .mockResolvedValueOnce({ id: 14 });
    const next = envelopePlan([saved.get(1)!, yearly], failed, options);
    expect(next.total).toBe(plan.total);
    const retry = await savePlanRows(next.changed, 31, options, () => true);
    expect(retry.failed.size).toBe(0);
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      "/api/categories/2",
      "/api/categories",
    ]);
  });
  it("does not retry a new envelope if a lost response is followed by a matching name", async () => {
    request.mockRejectedValueOnce(Error("Connection interrupted"));
    const result = await savePlanRows(
      [plan.changed[2]],
      31,
      options,
      () => true,
    );
    const { canSave, changed } = envelopePlan(
      [{ ...expense, id: 14, name: "New reserve" }],
      result.failed,
      options,
    );
    expect(canSave).toBe(false);
    expect(changed[0].issues.name).toBeTruthy();
  });
  it("stops when the budget is no longer available", async () => {
    request.mockRejectedValueOnce(
      new BudgetRequestError("Switched", 409, "BUDGET_CHANGED"),
    );
    const result = await savePlanRows(plan.changed, 31, options, () => true);
    expect(request).toHaveBeenCalledTimes(1);
    expect(result.failed.size).toBe(3);
  });
  it("guards remaining requests on an in-flight scope change", async () => {
    let active = true;
    request.mockImplementationOnce(async () => {
      active = false;
      return expense;
    });
    const result = await savePlanRows(plan.changed, 31, options, () => active);
    expect(request).toHaveBeenCalledTimes(1);
    expect([...result.failed.keys()]).toEqual([2, -1]);
  });
});
