/** The colors a budget can have. White letters are easy to read on all of them. The database keeps the same list. */
export const BUDGET_COLORS = {
  green: "#245b47",
  blue: "#1f5fa6",
  purple: "#6b48a8",
  orange: "#9c4a0a",
  teal: "#0d6a72",
  pink: "#a63767",
  red: "#a8362e",
  gray: "#55606b",
} as const;
export type BudgetColor = keyof typeof BUDGET_COLORS;
export const budgetColors = Object.keys(BUDGET_COLORS) as BudgetColor[];
export const isBudgetColor = (value: unknown): value is BudgetColor => budgetColors.includes(value as BudgetColor);
/** The first color none of these budgets has, so a new one looks different from the start. */
export const unusedColor = (budgets: { color: BudgetColor }[]) => budgetColors.find((color) => !budgets.some((budget) => budget.color === color)) ?? "green";
