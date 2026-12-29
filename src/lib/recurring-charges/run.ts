import type { SupabaseClient } from "@supabase/supabase-js";
import { NotificationService } from "@/lib/notifications/notification-service";
import { messageFor, toNotification, toOneMessage, type BudgetNews } from "./message";
import { chargesOf, claimMessage, isShown, loadPeople, startedOn, type Person } from "./store";
import type { DateOnly, RecurringCharge } from "./types";

const service = new NotificationService();
const siteUrl = () => (process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/$/, "");
/** Leaves time to tell people, and for the other daily jobs. Whatever is left goes first tomorrow. */
const longestLook = 150_000;

/** What a look at one budget found, and who should hear about it. */
interface Look {
  budgetId: number;
  name: string;
  charges: RecurringCharge[];
  since: DateOnly;
  people: Person[];
}

/** Looks for new charges in one budget. Null when it's still on the old system. Nobody is told yet. */
async function lookAt(db: SupabaseClient, budgetId: number, name: string, today: DateOnly): Promise<Look | null> {
  const charges = (await chargesOf(db, budgetId, today))?.filter(isShown);
  if (!charges) return null;
  const [since, people] = [await startedOn(db, budgetId), await loadPeople(db, budgetId)];
  return { budgetId, name, charges, since, people };
}

/** Tells one person what they want to hear about their budgets, in one message. True when there was anything. */
async function tell(db: SupabaseClient, looks: { look: Look; person: Person }[], today: DateOnly): Promise<boolean> {
  const news: BudgetNews[] = [];
  for (const { look: { budgetId, name, charges, since }, person } of looks) {
    try {
      const found = messageFor(charges, { ...person, since }, today);
      const message = found && (await claimMessage(db, budgetId, person.id, found));
      if (message) news.push({ budgetId, name, charges, message });
    } catch (error) {
      // What was claimed for their other budgets still has to go out, because it's never claimed again.
      console.error(`Could not get the news from budget ${budgetId} for one person:`, error);
    }
  }
  if (!news.length) return false;
  const userId = looks[0].person.id;
  const alerts = news.map(({ budgetId, charges, message }) => ({ ...toNotification(message, charges, budgetId, siteUrl()), userId, budgetAccountId: budgetId }));
  const ids = alerts.length > 1 ? await service.createTogether(alerts, toOneMessage(news, siteUrl())) : [await service.createNotification(alerts[0])];
  await Promise.all(news.map(({ budgetId, message }, n) =>
    db.from("recurring_charge_messages").update({ notification_id: ids[n] }).eq("id", message.id).eq("budget_account_id", budgetId)));
  return true;
}

/**
 * Every budget with this turned on, the longest unchecked first. Then each person hears about all of
 * theirs at once. A budget or a person that fails doesn't stop the rest.
 */
export async function checkEveryBudget(db: SupabaseClient, today: DateOnly) {
  const [enabled, checked] = await Promise.all([
    db.from("user_feature_flags").select("account_id,budget:budget_accounts!inner(name,deleted_at)").eq("feature_name", "recurring_transactions").eq("enabled", true).is("budget.deleted_at", null),
    db.from("recurring_charge_budgets").select("budget_account_id,checked_at"),
  ]);
  if (enabled.error) throw enabled.error;
  if (checked.error) throw checked.error;
  const lastCheck = new Map(checked.data.map((row) => [row.budget_account_id, row.checked_at ?? ""]));
  const budgets = (enabled.data as unknown as { account_id: number; budget: { name: string } }[])
    .sort((a, b) => (lastCheck.get(a.account_id) ?? "").localeCompare(lastCheck.get(b.account_id) ?? ""));
  const result = { checked: 0, sent: 0, failed: 0 };
  const looks: Look[] = [];
  const started = Date.now();
  for (const { account_id, budget } of budgets) {
    if (Date.now() - started > longestLook) break;
    try {
      const look = await lookAt(db, account_id, budget.name, today);
      if (look) looks.push(look);
      result.checked++;
    } catch (error) {
      console.error(`Could not check budget ${account_id} for subscriptions and bills:`, error);
      result.failed++;
    }
  }
  // Somebody's oldest budget comes first, however long ago each was checked.
  looks.sort((a, b) => a.budgetId - b.budgetId);
  const theirs = new Map<string, { look: Look; person: Person }[]>();
  for (const look of looks) for (const person of look.people) theirs.set(person.id, [...(theirs.get(person.id) ?? []), { look, person }]);
  for (const mine of theirs.values()) {
    try {
      if (await tell(db, mine, today)) result.sent++;
    } catch (error) {
      console.error("Could not tell one person about their subscriptions and bills:", error);
      result.failed++;
    }
  }
  return result;
}
