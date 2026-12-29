import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { BUDGET_COLORS, budgetColors, isBudgetColor, unusedColor } from "../budget-colors";

const light = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);

it.each(budgetColors)("white letters are easy to read on %s", (color) => expect(1.05 / (light(BUDGET_COLORS[color]) + 0.05)).toBeGreaterThanOrEqual(4.5));
it("matches the colors the database allows", () => {
  const allowed = readFileSync("migrations/193_create_and_switch_budgets.sql", "utf8").match(/color IN \(([^)]+)\)/)![1].replaceAll("'", "").split(",");
  expect(allowed).toEqual(budgetColors);
  expect(isBudgetColor("green") && !isBudgetColor("chartreuse") && !isBudgetColor(undefined)).toBe(true);
});
it("gives a new budget a color the others don't have", () => {
  expect(unusedColor([])).toBe("green");
  expect(unusedColor([{ color: "green" }, { color: "purple" }])).toBe("blue");
  expect(unusedColor(budgetColors.map((color) => ({ color })))).toBe("green");
});
