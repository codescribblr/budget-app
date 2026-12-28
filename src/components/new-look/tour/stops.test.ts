import { describe, expect, it } from "vitest";
import type { BudgetData } from "../budget-context";
import { firstLookBack } from "@/lib/setup/schedule";
import { firstMonthSteps } from "../first-month";
import { firstOpenStop, placeCard, readPosition, tourStops } from "./stops";

const data = (patch: Partial<BudgetData> = {}) => ({
  accounts: [], cards: [], categories: [], spending: {}, summary: { current_savings: 0, monthly_net_income: 0 },
  funding: { month: "2026-06-01", categories: [] }, ...patch,
}) as unknown as BudgetData;
const context = (patch: Partial<BudgetData> = {}) => ({ data: data(patch), today: "2026-06-10", result: null });

describe("the tour", () => {
  it("has words for every stop on an empty budget", () => {
    for (const kind of ["show", "build"] as const) {
      for (const stop of tourStops(kind)) {
        expect(stop.path.startsWith("/new")).toBe(true);
        expect(stop.body(context())).not.toMatch(/undefined|NaN|null/);
      }
    }
  });
  it("picks up guided setup at the first thing not done yet", () => {
    expect(firstOpenStop("build", context())).toBe(0);
    const at = firstOpenStop("build", context({ accounts: [{ balance: 5 }] as never, cards: [{}] as never }));
    expect(tourStops("build")[at].id).toBe("income");
  });
  it("ignores a saved place it cannot use", () => {
    expect(readPosition('{"kind":"show","at":2}')).toEqual({ kind: "show", at: 2 });
    const unusable = [null, "{", '{"kind":"other","at":1}', '{"kind":"show","at":99}', '{"kind":"show","at":-1}'];
    for (const text of unusable) expect(readPosition(text)).toBeNull();
  });
  it("keeps the card on screen and off the control", () => {
    const view = { width: 1280, height: 800 }, card = { width: 368, height: 240 };
    const targets = [
      { top: 10, left: 10, width: 100, height: 40 }, { top: 740, left: 1150, width: 120, height: 40 },
      { top: 100, left: 300, width: 500, height: 600 },
    ];
    for (const target of targets) {
      const place = placeCard(target, card, view);
      expect(place.top).toBeGreaterThanOrEqual(0);
      expect(place.left).toBeGreaterThanOrEqual(0);
      expect(place.top + card.height).toBeLessThanOrEqual(view.height);
      expect(place.left + card.width).toBeLessThanOrEqual(view.width);
      const apart = place.top >= target.top + target.height || place.top + card.height <= target.top ||
        place.left >= target.left + target.width || place.left + card.width <= target.left;
      expect(apart).toBe(true);
    }
  });
  it("describes payday before, on, and after the day", () => {
    const detail = (today: string) =>
      firstMonthSteps({ budgetId: 1, status: "complete", result: { nextPayday: "2026-06-12" } }, today)[2].detail;
    expect(detail("2026-06-10")).toContain("next payday is");
    expect(detail("2026-06-12")).toBe("Your payday is today");
    expect(detail("2026-06-15")).toContain("was");
  });
  it("asks for a look back once there’s a month to look at", () => {
    expect(["2026-06-01", "2026-06-20", "2026-06-21", "2026-11-30", "2026-12-05"].map(firstLookBack)).toEqual(["2026-07-01", "2026-07-01", "2026-08-01", "2027-01-01", "2027-01-01"]);
    const step = (today: string) => firstMonthSteps({ budgetId: 1, status: "complete", since: "2026-06-03T14:00:00Z" }, today)[4];
    expect(step("2026-06-30")).toMatchObject({ detail: expect.stringContaining("Ready on"), href: "/new/reports" });
    expect(step("2026-07-01")).toMatchObject({ detail: "Fix the guesses that were off", href: "/new/reports?dateRange=last-month" });
  });
});
