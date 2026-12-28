import type { SupabaseClient } from "@supabase/supabase-js";
import { NotificationService } from "@/lib/notifications/notification-service";
import { messageFor, toNotification } from "./message";
import { chargesOf, claimMessage, isShown, loadPeople, startedOn } from "./store";
import type { DateOnly } from "./types";

const service = new NotificationService();
const siteUrl = () => (process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/$/, "");
/** Leaves time for the other daily jobs. Whatever is left goes first tomorrow. */
const longestRun = 150_000;

/** One budget: look for new charges, then tell each person what they want to hear. Gives back how many messages went out. */
export async function checkBudget(db: SupabaseClient, budgetId: number, today: DateOnly): Promise<number> {
  const charges = (await chargesOf(db, budgetId, today))?.filter(isShown);
  if (!charges) return 0;
  const since = await startedOn(db, budgetId);
  let sent = 0;
  for (const person of await loadPeople(db, budgetId)) {
    const message = messageFor(charges, { ...person, since }, today);
    const claimed = message && (await claimMessage(db, budgetId, person.id, message));
    if (!claimed) continue;
    const notificationId = await service.createNotification({ ...toNotification(claimed, charges, budgetId, siteUrl()), userId: person.id, budgetAccountId: budgetId });
    await db.from("recurring_charge_messages").update({ notification_id: notificationId }).eq("id", claimed.id).eq("budget_account_id", budgetId);
    sent++;
  }
  return sent;
}

/** Every budget with this turned on, the longest unchecked first. One that fails doesn't stop the rest. */
export async function checkEveryBudget(db: SupabaseClient, today: DateOnly) {
  const [enabled, checked] = await Promise.all([
    db.from("user_feature_flags").select("account_id,budget_accounts!inner(deleted_at)").eq("feature_name", "recurring_transactions").eq("enabled", true).is("budget_accounts.deleted_at", null),
    db.from("recurring_charge_budgets").select("budget_account_id,checked_at"),
  ]);
  if (enabled.error) throw enabled.error;
  if (checked.error) throw checked.error;
  const lastCheck = new Map(checked.data.map((row) => [row.budget_account_id, row.checked_at ?? ""]));
  const budgets = enabled.data.map((row) => row.account_id as number).sort((a, b) => (lastCheck.get(a) ?? "").localeCompare(lastCheck.get(b) ?? ""));
  const result = { checked: 0, sent: 0, failed: 0 };
  const started = Date.now();
  for (const budgetId of budgets) {
    if (Date.now() - started > longestRun) break;
    try {
      result.sent += await checkBudget(db, budgetId, today);
      result.checked++;
    } catch (error) {
      console.error(`Could not check budget ${budgetId} for subscriptions and bills:`, error);
      result.failed++;
    }
  }
  return result;
}
