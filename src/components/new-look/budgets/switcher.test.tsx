import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registerUnsavedChanges } from "@/lib/deployment/unsaved-changes";
import { BudgetSwitcher } from "./switcher";

const mocks = vi.hoisted(() => ({
  budgets: vi.fn(), push: vi.fn(), switchBudget: vi.fn(), error: vi.fn(),
  items: [] as (() => Promise<void> | void)[],
}));
vi.mock("@/hooks/use-budgets", () => ({ useBudgets: mocks.budgets }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/open-budget", () => ({ openBudget: mocks.switchBudget }));
vi.mock("sonner", () => ({ toast: { error: mocks.error } }));
vi.mock("./create-dialog", () => ({ CreateBudgetDialog: () => null }));
vi.mock("@/components/ui/dropdown-menu", () => {
  const group = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return {
    DropdownMenu: group, DropdownMenuContent: group, DropdownMenuLabel: group, DropdownMenuSeparator: () => <hr />,
    DropdownMenuTrigger: "button",
    DropdownMenuItem: ({ onSelect, ...props }: { onSelect: () => void; children: ReactNode }) => {
      mocks.items.push(onSelect);
      return <button {...props} />;
    },
  };
});

const home = { accountId: 1, accountName: "Home", isOwner: true, role: "owner", color: "green" };
const shared = { accountId: 2, accountName: "Family", isOwner: false, role: "viewer", color: "purple" };
const ready = { budgets: [home, shared], current: home, loaded: true, defaultId: 1, isAdmin: true };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.items.length = 0;
  mocks.budgets.mockReturnValue(ready);
});
afterEach(() => vi.unstubAllGlobals());

it("marks Admin as current, lists owned and shared budgets, and returns to the open budget without switching", () => {
  const close = vi.fn();
  const html = renderToStaticMarkup(<BudgetSwitcher admin onNavigate={close} />);
  expect(html).toContain('aria-label="Admin. Switch budget"');
  expect(html).toContain("Your budgets");
  expect(html).toContain("Shared with you");
  expect(html).toContain("You can view");
  expect(html).toContain("Manage budgets");
  expect(html).toContain("New budget");
  expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  expect(html.split('aria-current="true"')[1]).toContain("<span>Admin</span>");
  mocks.items[0]();
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/new");
  expect(close).toHaveBeenCalledOnce();
  expect(mocks.switchBudget).not.toHaveBeenCalled();
});

it("uses the guarded budget switch for other budgets, blocks double activation and can retry a failure", async () => {
  mocks.switchBudget.mockRejectedValueOnce(new Error("Please try again."));
  const html = renderToStaticMarkup(<BudgetSwitcher admin compact="phone" />);
  expect(html).toContain('data-compact="phone"');
  mocks.items[1]();
  mocks.items[1]();
  expect(mocks.switchBudget).toHaveBeenCalledExactlyOnceWith(shared);
  await vi.waitFor(() => expect(mocks.error).toHaveBeenCalledWith("Please try again."));
  mocks.items[1]();
  expect(mocks.switchBudget).toHaveBeenCalledTimes(2);
  expect(mocks.push).not.toHaveBeenCalled();
});

it("keeps an admin's budget selected on the budget page and honors canceled navigation", () => {
  const html = renderToStaticMarkup(<BudgetSwitcher />);
  expect(html).toContain('aria-label="Budget: Home. Switch budget"');
  expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  mocks.items[0]();
  expect(mocks.push).not.toHaveBeenCalled();
  const unregister = registerUnsavedChanges();
  vi.stubGlobal("window", { confirm: () => false });
  try { mocks.items.at(-1)!(); } finally { unregister(); }
  expect(mocks.push).not.toHaveBeenCalled();
  mocks.items.at(-1)!();
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/admin");
});

it("does not offer Admin to a regular budget user", () => {
  mocks.budgets.mockReturnValue({ ...ready, isAdmin: false });
  expect(renderToStaticMarkup(<BudgetSwitcher />)).not.toContain("Admin");
});

it("keeps the Admin destination visible when the list is loading, empty or unavailable", () => {
  for (const state of [{ loaded: false, failed: false }, { loaded: false, failed: true }, { loaded: true, failed: false }]) {
    mocks.budgets.mockReturnValue({ ...state, budgets: [], current: null, isAdmin: false });
    const html = renderToStaticMarkup(<BudgetSwitcher admin />);
    expect(html).toContain('aria-label="Admin. Switch budget"');
    expect(html).toContain("Manage budgets");
    expect(html.includes("Loading budgets")).toBe(!state.loaded && !state.failed);
    expect(html.includes("Try again")).toBe(state.failed);
    expect(html).not.toContain("Home");
  }
});
