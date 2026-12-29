"use client";
import { BudgetSwitcher } from "@/components/new-look/budgets/switcher";
import { useBudgets } from "@/hooks/use-budgets";

/** Which budget is being set up, and the way back to the others. Somebody's first budget needs neither. */
export function SetupBudget() {
  return useBudgets().budgets.length > 1 ? <BudgetSwitcher compact="always" /> : null;
}
