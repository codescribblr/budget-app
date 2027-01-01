import type { RetirementBudget } from "./facts";
import type { ActualSpending } from "./spending";

/** What GET /api/new/retirement answers. `plan` is what's saved, whichever page saved it. */
export interface RetirementPage {
  budgets: RetirementBudget[];
  budgetCount: number;
  userId: string;
  birthYear: number | null;
  profileRevision: string | null;
  plan: Record<string, unknown> | null;
  planRevision: string | null;
  spending: ActualSpending | null;
}
