/** Notify other open views of this same budget after a successful mutation.
 * Each receiver reads its own authenticated snapshot. No balances or drafts cross tabs.
 */
export function connectBudgetTabs(
  userId: string,
  accountId: number,
  events: EventTarget,
  refresh: () => void,
) {
  if (typeof BroadcastChannel === "undefined") return;
  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(`budget-refresh:${userId}:${accountId}`);
  } catch {
    // Restricted browsing contexts still refresh on focus and through budget live sync.
    return;
  }
  const notify = () => channel.postMessage("refresh");
  channel.onmessage = ({ data }) => {
    if (data === "refresh") refresh();
  };
  events.addEventListener("budget-mutated", notify);
  return () => {
    events.removeEventListener("budget-mutated", notify);
    channel.close();
  };
}
