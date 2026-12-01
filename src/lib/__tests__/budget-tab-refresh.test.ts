import { expect, it, vi } from "vitest";
import { connectBudgetTabs } from "../budget-tab-refresh";

it("refreshes another tab in the same budget without rebroadcasting or waking unrelated tabs", async () => {
  const dashboard = new EventTarget();
  const sender = vi.fn();
  const envelopes = vi.fn();
  const otherBudget = vi.fn();
  const otherUser = vi.fn();
  const closedTab = vi.fn();
  const disconnect = [
    connectBudgetTabs("jon", 1, dashboard, sender),
    connectBudgetTabs("jon", 1, new EventTarget(), envelopes),
    connectBudgetTabs("jon", 2, new EventTarget(), otherBudget),
    connectBudgetTabs("another-user", 1, new EventTarget(), otherUser),
  ];
  try {
    connectBudgetTabs("jon", 1, new EventTarget(), closedTab)?.();
    dashboard.dispatchEvent(new Event("budget-mutated"));
    await vi.waitFor(() => expect(envelopes).toHaveBeenCalledTimes(1));
    for (const refresh of [sender, otherBudget, otherUser, closedTab]) {
      expect(refresh).not.toHaveBeenCalled();
    }
  } finally {
    for (const close of disconnect) close?.();
  }
});
