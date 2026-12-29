import { BUDGET_COLORS, type BudgetColor } from "@/lib/budget-colors";
import "./budgets.css";

/** A budget's color with its first letter. The name is always next to it, so color is never the only clue. */
export function BudgetSwatch({ name, color, small = false }: { name: string; color: BudgetColor; small?: boolean }) {
  return (
    <span className="nl-budget-swatch" data-small={small} style={{ background: BUDGET_COLORS[color] ?? BUDGET_COLORS.green }} aria-hidden="true">
      {[...name.trim()][0]?.toUpperCase()}
    </span>
  );
}
