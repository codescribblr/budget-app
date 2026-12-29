"use client";
import { useBudgets } from "@/hooks/use-budgets";
import { BudgetSwatch } from "./swatch";

/** Which budget something is about, for somebody with more than one. */
export function BudgetLabel({ budgetId }: { budgetId: number | null | undefined }) {
  const { budgets } = useBudgets();
  const budget = budgets.length > 1 ? budgets.find(({ accountId }) => accountId === budgetId) : undefined;
  return budget ? <span className="nl-budget-label"><BudgetSwatch name={budget.accountName} color={budget.color} small /> <span>{budget.accountName}</span></span> : null;
}
