import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EnvelopeMoneyDialog } from "@/components/new-look/envelope-money-dialog";

const budget = vi.hoisted(() => vi.fn());
const run = vi.hoisted(() => vi.fn());
vi.mock("@/components/new-look/budget-context", () => ({ useBudget: budget }));
vi.mock("@/components/new-look/use-money-command", () => ({
  useMoneyCommand: () => ({ run, uncertain: false }),
}));
vi.mock("@/components/new-look/envelope-activity", () => ({
  EnvelopeActivity: ({ categoryId }: { categoryId: number }) => (
    <div>Activity for {categoryId}</div>
  ),
}));
vi.mock("@/components/ui/dialog", async (load) => ({
  ...(await load<typeof import("@/components/ui/dialog")>()),
  DialogContent: ({ children }: { children: ReactNode }) => <div role="dialog">{children}</div>,
}));

function fixture() {
  return {
    canEdit: true,
    data: {
      identity: { activeAccountId: 44 },
      userId: "user",
      summary: { current_savings: -3.05 },
      funding: { categories: [{ categoryId: 1, fundedAmount: 10.16 }] },
      spending: { 1: 20.66 },
      categories: [
        { id: 1, name: "Groceries", current_balance: -10.5, revision: "a" },
        { id: 2, name: "Movies", current_balance: 27.36, revision: "b" },
        { id: 3, name: "Income buffer", current_balance: 100, revision: "c", is_buffer: true },
        { id: 4, name: "Former category", current_balance: 0, revision: "d", is_archived: true },
      ],
    },
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  budget.mockReturnValue(fixture());
});

describe("envelope money dialog", () => {
  it("opens Cover on Adjust with an explicit, unsent zero balance and a negative savings warning", () => {
    const html = renderToStaticMarkup(<EnvelopeMoneyDialog categoryId={1} onClose={vi.fn()} />);
    expect(html).toContain("Cover shortfall");
    expect(html).toContain('value="0.00"');
    expect(html).toContain("This takes $10.50 from Available to save.");
    expect(html).toContain("-$13.55");
    expect(html).toContain("Available to save will be below zero");
    expect(html).toMatch(
      /<button type="button" class="nl-primary" aria-busy="false"[^>]*>Apply adjustment/,
    );
    expect(html).not.toContain('type="submit"');
    expect(run).not.toHaveBeenCalled();
  });
  it("keeps a transfer separate from the adjustment, starting at the shortfall", () => {
    const html = renderToStaticMarkup(
      <EnvelopeMoneyDialog categoryId={1} initialTab="transfer" onClose={vi.fn()} />,
    );
    expect(html).toContain("From envelope");
    expect(html).not.toContain("To envelope");
    expect(html).not.toContain("Direction");
    expect(html).toContain('value="10.50"');
    expect(html).toContain("Movies");
    expect(html).not.toContain("New envelope balance");
    expect(html).toMatch(/class="nl-primary" disabled/);
  });
  it("opens global Move with two unselected envelopes and no starting amount", () => {
    const html = renderToStaticMarkup(<EnvelopeMoneyDialog categoryId={null} onClose={vi.fn()} />);
    expect(html.match(/<select/g)).toHaveLength(2);
    expect(html.match(/<option value="" selected=""/g)).toHaveLength(2);
    expect(html).toContain("Movies");
    expect(html).toContain("Groceries");
    expect(html).not.toMatch(/Income buffer|Former category|Direction|Apply adjustment/);
    expect(html).toMatch(/class="nl-primary" disabled/);
    expect(run).not.toHaveBeenCalled();
  });
  it("shows the saved envelope’s history and current funding without a money action", () => {
    const html = renderToStaticMarkup(
      <EnvelopeMoneyDialog categoryId={1} initialTab="activity" onClose={vi.fn()} />,
    );
    expect(html).toContain("Activity for 1");
    expect(html).toContain("$10.16");
    expect(html).toContain("$20.66");
    expect(html).not.toContain("Apply adjustment");
  });
  it("blocks adjustments without edit permission", () => {
    budget.mockReturnValue({ ...fixture(), canEdit: false });
    const html = renderToStaticMarkup(<EnvelopeMoneyDialog categoryId={1} onClose={vi.fn()} />);
    expect(html).toContain("view-only access");
    expect(html).toMatch(/class="nl-primary" disabled/);
  });
});
