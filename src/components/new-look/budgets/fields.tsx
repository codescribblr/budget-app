"use client";
import { Check } from "lucide-react";
import { BUDGET_COLORS, budgetColors, type BudgetColor } from "@/lib/budget-colors";

export function NameField({ value, onChange }: { value: string; onChange: (name: string) => void }) {
  return (
    <label>
      Name
      <input value={value} onChange={(event) => onChange(event.target.value)} maxLength={60} placeholder="Rentals" required autoComplete="off" />
    </label>
  );
}

export function ColorField({ value, onChange }: { value: BudgetColor; onChange: (color: BudgetColor) => void }) {
  return (
    <fieldset className="nl-budget-colors">
      <legend>Color</legend>
      {budgetColors.map((color) => (
        <label key={color} style={{ background: BUDGET_COLORS[color] }} title={color[0].toUpperCase() + color.slice(1)}>
          <input type="radio" name="budget-color" value={color} checked={color === value} onChange={() => onChange(color)} aria-label={color} />
          {color === value && <Check size={16} aria-hidden="true" />}
        </label>
      ))}
    </fieldset>
  );
}
