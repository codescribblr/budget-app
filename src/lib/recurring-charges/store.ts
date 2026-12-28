import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllPages } from "@/lib/supabase/fetch-all-pages";
import { defaultSettings } from "./alerts";
import { findRecurringCharges } from "./find";
import { matchSaved } from "./match";
import { carryOver, choiceFor, type OldItem, type OldItemToFind, type System } from "./old-system";
import { toPurchases, type BudgetTransaction } from "./purchases";
import { findStreams } from "./streams";
import type { Alert, AlertSettings, AlertType, Choice, DateOnly, Message, OwnSettings, Purchase, RecurringCharge } from "./types";

/**
 * Everything here reads and writes the database. It's given the server's client,
 * which can see every budget, so every query filters by `budgetId`. Whoever calls
 * it checks first that the person belongs to that budget.
 */
type Db = SupabaseClient;

/** One saved item. Its key is its row's number, so links and alerts keep working when a search changes. */
export interface SavedCharge extends RecurringCharge {
  choice: Choice | null;
}
export const isShown = ({ choice }: SavedCharge) => choice !== "hide";

async function rowsOf<T>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw error;
  return data as T;
}

interface BudgetRow {
  system: System;
  switched_at: string;
  checked_at: string | null;
  checked_day: DateOnly | null;
  checked_revision: string | null;
}

/** Which system the budget uses. One with nothing in the old system starts on the new one. */
async function openBudget(db: Db, budgetId: number, { save = true } = {}): Promise<BudgetRow | null> {
  const read = () =>
    rowsOf<BudgetRow | null>(
      db.from("recurring_charge_budgets").select("system,switched_at,checked_at,checked_day,checked_revision").eq("budget_account_id", budgetId).maybeSingle(),
    );
  const row = await read();
  if (row) return row;
  const { count, error } = await db.from("recurring_transactions").select("id", { count: "exact", head: true }).eq("budget_account_id", budgetId).eq("transaction_type", "expense");
  if (error) throw error;
  if (count) return null;
  if (!save) return { system: "new", switched_at: new Date().toISOString(), checked_at: null, checked_day: null, checked_revision: null };
  await rowsOf(db.from("recurring_charge_budgets").upsert({ budget_account_id: budgetId, system: "new" }, { onConflict: "budget_account_id", ignoreDuplicates: true }));
  return read();
}

export async function systemOf(db: Db, budgetId: number): Promise<System> {
  return (await openBudget(db, budgetId))?.system ?? "old";
}

/** Changes every time any of the budget's transactions, merchants or tags do. */
async function transactionsRevision(db: Db, budgetId: number) {
  const row = await rowsOf<{ revision: string } | null>(
    db.from("budget_resource_versions").select("revision").eq("account_id", budgetId).eq("resource", "transactions").maybeSingle(),
  );
  return row?.revision ?? null;
}

interface TransactionRow {
  id: number;
  date: string;
  description: string;
  total_amount: number;
  transaction_type: "income" | "expense";
  merchant_group_id: number | null;
  merchant_override_id: number | null;
  merchant_groups: { display_name: string; global_merchant_id: number | null; global_merchants: { display_name: string } | null } | null;
  override: { display_name: string } | null;
  accounts: { name: string } | null;
  credit_cards: { name: string } | null;
  transaction_splits: { categories: { name: string; is_system: boolean | null } | null }[];
  recurring_charge_transactions?: { charge_id: number };
}
const transactionColumns =
  "id,date,description,total_amount,transaction_type,merchant_group_id,merchant_override_id," +
  "merchant_groups(display_name,global_merchant_id,global_merchants(display_name)),override:global_merchants!merchant_override_id(display_name)," +
  "accounts(name),credit_cards(name),transaction_splits(categories(name,is_system))";

/** The shared merchant when there is one, so two people's imports match. */
const merchantKey = (groupId: number | null, globalId: number | null | undefined) =>
  globalId ? `g${globalId}` : groupId ? `m${groupId}` : null;

function toTransaction(row: TransactionRow): BudgetTransaction {
  const key = merchantKey(row.merchant_group_id, row.merchant_override_id ?? row.merchant_groups?.global_merchant_id);
  const name = row.override?.display_name ?? row.merchant_groups?.global_merchants?.display_name ?? row.merchant_groups?.display_name;
  return {
    id: row.id,
    date: row.date,
    description: row.description,
    amount: Number(row.total_amount),
    type: row.transaction_type,
    merchant: key && name ? { key, name } : null,
    envelopes: row.transaction_splits.flatMap(({ categories }) => (categories ? [{ name: categories.name, system: !!categories.is_system }] : [])),
    paidFrom: row.accounts?.name ?? row.credit_cards?.name ?? null,
  };
}

const loadTransactions = (db: Db, budgetId: number, { linkedOnly = false } = {}) =>
  fetchAllPages((from, to) =>
    rowsOf<TransactionRow[]>(
      db
        .from("transactions")
        .select(linkedOnly ? `${transactionColumns},recurring_charge_transactions!inner(charge_id)` : transactionColumns)
        .eq("budget_account_id", budgetId)
        .eq("merchant_groups.account_id", budgetId)
        .eq("accounts.account_id", budgetId)
        .eq("credit_cards.account_id", budgetId)
        .eq("transaction_splits.categories.account_id", budgetId)
        .order("id")
        .range(from, to),
    ),
  );

interface ChargeRow {
  id: number;
  name: string;
  kind: RecurringCharge["kind"];
  status: RecurringCharge["status"];
  rhythm: RecurringCharge["rhythm"];
  rhythm_sure: boolean;
  price: RecurringCharge["price"];
  expected_cents: number;
  next_date: DateOnly | null;
  rule: RecurringCharge["rule"];
  because: string;
  choice: Choice | null;
}

const asSaved = (row: ChargeRow, purchases: Purchase[]): SavedCharge => {
  const last = purchases[purchases.length - 1];
  return {
    key: String(row.id),
    name: row.name,
    kind: row.kind,
    status: row.status,
    rhythm: row.rhythm,
    rhythmSure: row.rhythm_sure,
    price: row.price,
    purchases,
    expectedCents: row.expected_cents,
    nextDate: row.next_date,
    envelope: last.envelope,
    paidFrom: last.paidFrom,
    rule: row.rule,
    because: row.because,
    choice: row.choice,
  };
};

/** What the last search saved. */
async function loadCharges(db: Db, budgetId: number): Promise<SavedCharge[]> {
  const [rows, transactions] = await Promise.all([
    rowsOf<ChargeRow[]>(
      db
        .from("recurring_charges")
        .select("id,name,kind,status,rhythm,rhythm_sure,price,expected_cents,next_date,rule,because,choice")
        .eq("budget_account_id", budgetId)
        .neq("status", "no")
        .order("id"),
    ),
    loadTransactions(db, budgetId, { linkedOnly: true }),
  ]);
  const chargeOf = new Map(transactions.map((row) => [row.id, row.recurring_charge_transactions!.charge_id]));
  const purchases = new Map<number, Purchase[]>();
  for (const purchase of toPurchases(transactions.map(toTransaction)).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) {
    const charge = chargeOf.get(purchase.id)!;
    purchases.set(charge, [...(purchases.get(charge) ?? []), purchase]);
  }
  return rows.flatMap((row) => (purchases.has(row.id) ? [asSaved(row, purchases.get(row.id)!)] : []));
}

/** Looks through all of the budget's transactions, with the choices people already made. */
async function look(db: Db, budgetId: number, today: DateOnly) {
  const [transactions, rows] = await Promise.all([
    loadTransactions(db, budgetId),
    fetchAllPages((from, to) =>
      rowsOf<{ id: number; search_key: string; choice: Choice | null; recurring_charge_transactions: { transaction_id: number }[] }[]>(
        db.from("recurring_charges").select("id,search_key,choice,recurring_charge_transactions(transaction_id)").eq("budget_account_id", budgetId).order("id").range(from, to),
      ),
    ),
  ]);
  const purchases = toPurchases(transactions.map(toTransaction));
  const streams = findStreams(purchases);
  const saved = matchSaved(
    streams,
    rows.map((row) => ({ id: row.id, searchKey: row.search_key, choice: row.choice, payments: row.recurring_charge_transactions.map((link) => link.transaction_id) })),
  );
  // Only the very first search brings old choices over. After that, what they say here counts.
  const old = rows.length ? new Map<string, OldItemToFind>() : carryOver(await loadOldItems(db, budgetId), streams);
  const choiceOf = (key: string) => (saved.has(key) ? saved.get(key)!.choice : old.has(key) ? choiceFor(old.get(key)!) : null);
  // A hidden one is still followed, so it can be shown again as it is now.
  const kept = new Map(streams.flatMap(({ key }) => (choiceOf(key) === "keep" ? [[key, "keep"] as const] : [])));
  const found = findRecurringCharges({ purchases, streams, today, choices: kept }).map((charge): SavedCharge => ({ ...charge, choice: choiceOf(charge.key) }));
  return { found, rowOf: (key: string) => saved.get(key)?.id ?? null, old };
}

/** The columns a search fills in. The database function that saves them expects these names. */
const toRow = (charge: SavedCharge) => ({
  search_key: charge.key,
  name: charge.name,
  kind: charge.kind,
  status: charge.status,
  rhythm: charge.rhythm,
  rhythm_sure: charge.rhythmSure,
  price: charge.price,
  expected_cents: charge.expectedCents,
  next_date: charge.nextDate,
  rule: charge.rule,
  because: charge.because,
  choice: charge.choice,
  payments: charge.purchases.map(({ id }) => id),
});
const saveCharges = (db: Db, budgetId: number, budget: BudgetRow, search: { revision: string | null; day: DateOnly | null }, rows: ({ id: number | null } & ReturnType<typeof toRow>)[]) =>
  rowsOf<number[] | null>(db.rpc("save_recurring_charges", { p_budget: budgetId, p_seen: budget.checked_at, p_revision: search.revision, p_day: search.day, p_charges: rows }));

/** Looks, then saves what it finds. Null when another search finished first, so what that one saved is just as fresh. */
async function search(db: Db, budgetId: number, budget: BudgetRow, revision: string | null, today: DateOnly): Promise<SavedCharge[] | null> {
  const { found, rowOf, old } = await look(db, budgetId, today);
  const ids = await saveCharges(db, budgetId, budget, { revision, day: today }, found.map((charge) => ({ id: rowOf(charge.key), ...toRow(charge) })));
  if (!ids) return null;
  const quiet = found.flatMap((charge, i) => {
    const item = old.get(charge.key);
    return item && choiceFor(item) === "keep" && !item.remind ? [{ charge_id: ids[i], user_id: item.userId, upcoming: false }] : [];
  });
  if (quiet.length) await rowsOf(db.from("recurring_charge_preferences").upsert(quiet, { onConflict: "charge_id,user_id", ignoreDuplicates: true }));
  return found.map((charge, i) => ({ ...charge, key: String(ids[i]) }));
}

/**
 * Everything found in a budget, hidden ones included. It searches again when a
 * transaction changed since the last search, on a new day, or when told to. Null
 * when the budget is still on the old system. With `save` off it changes nothing,
 * and an item's key can't be used to look it up later.
 */
export async function chargesOf(db: Db, budgetId: number, today: DateOnly, { again = false, save = true } = {}): Promise<SavedCharge[] | null> {
  const budget = await openBudget(db, budgetId, { save });
  if (budget?.system !== "new") return null;
  // Read before the transactions, so a change that lands in between gets its own search.
  const revision = await transactionsRevision(db, budgetId);
  if (!again && budget.checked_day !== null && budget.checked_day >= today && budget.checked_revision === revision) return loadCharges(db, budgetId);
  if (!save) return (await look(db, budgetId, today)).found;
  return (await search(db, budgetId, budget, revision, today)) ?? loadCharges(db, budgetId);
}

/** What the new system would find, for a budget that hasn't moved yet. Nothing is saved. */
export const previewOf = async (db: Db, budgetId: number, today: DateOnly) =>
  findRecurringCharges({ purchases: toPurchases((await loadTransactions(db, budgetId)).map(toTransaction)), today });

export async function loadOldItems(db: Db, budgetId: number): Promise<OldItemToFind[]> {
  const rows = await rowsOf<{
    id: number; user_id: string; merchant_name: string; expected_amount: number | null; frequency: string; tracking_status: string | null;
    status_reason: string | null; is_active: boolean; is_confirmed: boolean; reminder_enabled: boolean; merchant_group_id: number | null;
    merchant_groups: { global_merchant_id: number | null } | null; recurring_transaction_matches: { transaction_id: number }[];
  }[]>(
    db
      .from("recurring_transactions")
      .select(
        "id,user_id,merchant_name,expected_amount,frequency,tracking_status,status_reason,is_active,is_confirmed,reminder_enabled,merchant_group_id," +
          "merchant_groups(global_merchant_id),recurring_transaction_matches(transaction_id)",
      )
      .eq("budget_account_id", budgetId)
      .eq("merchant_groups.account_id", budgetId)
      // Paychecks have their own page.
      .eq("transaction_type", "expense")
      .order("merchant_name"),
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.merchant_name,
    cents: Math.round(Math.abs(Number(row.expected_amount ?? 0)) * 100),
    frequency: row.frequency,
    status:
      row.tracking_status === "dismissed" ? "dismissed"
      : row.tracking_status === "paused" || row.status_reason === "user_paused" ? "paused"
      : !row.is_active ? "inactive"
      : row.is_confirmed ? "confirmed"
      : "suggested",
    remind: row.reminder_enabled,
    userId: row.user_id,
    merchantKey: merchantKey(row.merchant_group_id, row.merchant_groups?.global_merchant_id),
    payments: row.recurring_transaction_matches.map((match) => match.transaction_id),
  }));
}

// ---- What each person wants to hear about ----

export const alertTypeIds: Record<AlertType, string> = {
  upcoming: "recurring_charge_upcoming",
  increased: "recurring_charge_increased",
  unusual: "recurring_charge_unusual",
};
interface PreferenceRow {
  user_id: string;
  notification_type_id: string;
  email_enabled: boolean;
  in_app_enabled: boolean;
  settings: { on?: boolean; weekday?: number } | null;
}

/**
 * Settings live with every other notification's. Whether a kind is on is kept
 * apart from where it goes, because one item can stay on when its kind is off.
 */
function toSettings(rows: PreferenceRow[]): AlertSettings {
  const of = (type: AlertType) => rows.find((row) => row.notification_type_id === alertTypeIds[type]);
  const upcoming = of("upcoming");
  return {
    upcoming: upcoming?.settings?.on ?? defaultSettings.upcoming,
    increased: of("increased")?.settings?.on ?? defaultSettings.increased,
    unusual: of("unusual")?.settings?.on ?? defaultSettings.unusual,
    weekday: upcoming?.settings?.weekday ?? defaultSettings.weekday,
    email: upcoming?.email_enabled ?? defaultSettings.email,
    push: upcoming?.in_app_enabled ?? defaultSettings.push,
  };
}
const loadPreferences = (db: Db, userIds: string[]) =>
  rowsOf<PreferenceRow[]>(
    db
      .from("user_notification_preferences")
      .select("user_id,notification_type_id,email_enabled,in_app_enabled,settings")
      .in("user_id", userIds)
      .in("notification_type_id", Object.values(alertTypeIds)),
  );

export async function saveSettings(db: Db, userId: string, patch: Partial<AlertSettings>) {
  const settings = { ...toSettings(await loadPreferences(db, [userId])), ...patch };
  await rowsOf(
    db.from("user_notification_preferences").upsert(
      (Object.keys(alertTypeIds) as AlertType[]).map((type) => ({
        user_id: userId,
        notification_type_id: alertTypeIds[type],
        email_enabled: settings.email,
        // The app sends to phones when this is on.
        in_app_enabled: settings.push,
        settings: { on: settings[type], ...(type === "upcoming" && { weekday: settings.weekday }) },
        updated_at: new Date().toISOString(),
      })),
      { onConflict: "user_id,notification_type_id" },
    ),
  );
}

type OwnRow = Record<AlertType, boolean | null> & { charge_id: number; user_id: string };
const toOwn = (rows: OwnRow[]) =>
  new Map(
    rows.map(({ charge_id, upcoming, increased, unusual }): [string, OwnSettings] => [
      String(charge_id),
      Object.fromEntries(Object.entries({ upcoming, increased, unusual }).filter(([, value]) => value !== null)),
    ]),
  );
const loadOwn = (db: Db, budgetId: number) =>
  db.from("recurring_charge_preferences").select("charge_id,user_id,upcoming,increased,unusual,recurring_charges!inner(budget_account_id)").eq("recurring_charges.budget_account_id", budgetId);

/** The same as the usual setting means it follows that again. No type clears every one. */
export async function saveOwn(db: Db, userId: string, chargeId: number, type: AlertType | undefined, value: boolean | null) {
  if (!type) return void (await rowsOf(db.from("recurring_charge_preferences").delete().eq("charge_id", chargeId).eq("user_id", userId)));
  const usual = toSettings(await loadPreferences(db, [userId]))[type];
  await rowsOf(
    db.from("recurring_charge_preferences").upsert(
      { charge_id: chargeId, user_id: userId, [type]: value === usual ? null : value, updated_at: new Date().toISOString() },
      { onConflict: "charge_id,user_id" },
    ),
  );
}

export interface Person {
  id: string;
  settings: AlertSettings;
  own: Map<string, OwnSettings>;
  /** The week of the last roundup this person got for this budget. */
  lastRoundup: DateOnly | null;
}

/** Everyone who can open the budget, with what they want to hear about it. */
export async function loadPeople(db: Db, budgetId: number): Promise<Person[]> {
  const [budget, members, own, messages] = await Promise.all([
    rowsOf<{ owner_id: string } | null>(db.from("budget_accounts").select("owner_id").eq("id", budgetId).is("deleted_at", null).maybeSingle()),
    rowsOf<{ user_id: string }[]>(db.from("account_users").select("user_id").eq("account_id", budgetId).eq("status", "active")),
    rowsOf<OwnRow[]>(loadOwn(db, budgetId)),
    rowsOf<{ user_id: string; week_of: DateOnly }[]>(
      db.from("recurring_charge_messages").select("user_id,week_of").eq("budget_account_id", budgetId).not("week_of", "is", null).order("week_of", { ascending: false }).limit(200),
    ),
  ]);
  if (!budget) return [];
  const ids = [...new Set([budget.owner_id, ...members.map((member) => member.user_id)])];
  const preferences = await loadPreferences(db, ids);
  return ids.map((id) => ({
    id,
    settings: toSettings(preferences.filter((row) => row.user_id === id)),
    own: toOwn(own.filter((row) => row.user_id === id)),
    lastRoundup: messages.find((message) => message.user_id === id)?.week_of ?? null,
  }));
}

/** The day this budget started here. Price changes up to then are old news. */
export async function startedOn(db: Db, budgetId: number): Promise<DateOnly> {
  return (await openBudget(db, budgetId))!.switched_at.slice(0, 10);
}

/**
 * Saves a message with only what this person hasn't been told, and gives back that.
 * The database decides (`claim_recurring_message`), so two runs can't both send.
 */
export async function claimMessage(db: Db, budgetId: number, userId: string, message: Message): Promise<(Message & { id: number }) | null> {
  const id = await rowsOf<number | null>(
    db.rpc("claim_recurring_message", {
      p_user: userId,
      p_budget: budgetId,
      p_day: message.day,
      p_week_of: message.weekOf,
      p_alerts: message.alerts.map(({ chargeKey, type, occasion, date, cents }) => ({ charge_id: Number(chargeKey), type, occasion, date, cents })),
    }),
  );
  if (!id) return null;
  const told = await rowsOf<{ charge_id: number; type: AlertType }[]>(db.from("recurring_charge_alerts").select("charge_id,type").eq("message_id", id));
  const isNew = (alert: Alert) => told.some((row) => String(row.charge_id) === alert.chargeKey && row.type === alert.type);
  return { ...message, id, alerts: message.alerts.filter(isNew) };
}

// ---- What the pages show ----

export interface SubscriptionsData {
  system: System;
  charges: RecurringCharge[];
  hidden: RecurringCharge[];
  hasTransactions: boolean;
  /** What's in the old system. It's still there after a move, so they can go back. */
  oldItems: OldItem[];
  settings: AlertSettings;
  own: Record<string, OwnSettings>;
  /** This person's own, newest first. */
  messages: (Message & { id: number })[];
}

export async function readSubscriptions(db: Db, budgetId: number, userId: string, today: DateOnly, options?: { again: boolean }): Promise<SubscriptionsData> {
  const found = await chargesOf(db, budgetId, today, options);
  const [charges, preferences, transactions, oldItems, mine] = await Promise.all([
    found ?? previewOf(db, budgetId, today),
    loadPreferences(db, [userId]),
    rowsOf<unknown[]>(db.from("transactions").select("id").eq("budget_account_id", budgetId).limit(1)),
    loadOldItems(db, budgetId),
    readOwn(db, budgetId, userId),
  ]);
  return {
    system: found ? "new" : "old",
    charges: found ? found.filter(isShown) : charges,
    hidden: found?.filter((charge) => !isShown(charge)) ?? [],
    hasTransactions: transactions.length > 0,
    oldItems: oldItems.map(({ id, name, cents, frequency, status, remind }) => ({ id, name, cents, frequency, status, remind })),
    settings: toSettings(preferences),
    ...mine,
  };
}

async function readOwn(db: Db, budgetId: number, userId: string) {
  const [own, messages] = await Promise.all([
    rowsOf<OwnRow[]>(loadOwn(db, budgetId).eq("user_id", userId)),
    rowsOf<{
      id: number; day: DateOnly; week_of: DateOnly | null;
      recurring_charge_alerts: { charge_id: number; type: AlertType; occasion: string; date: DateOnly; cents: number }[];
    }[]>(
      db
        .from("recurring_charge_messages")
        .select("id,day,week_of,recurring_charge_alerts(charge_id,type,occasion,date,cents)")
        .eq("budget_account_id", budgetId)
        .eq("user_id", userId)
        .order("day", { ascending: false })
        .limit(100),
    ),
  ]);
  return {
    own: Object.fromEntries(toOwn(own)),
    messages: messages.map(({ id, day, week_of, recurring_charge_alerts: alerts }) => ({
      id, day, weekOf: week_of,
      alerts: alerts
        // The page puts today's name on it, so a renamed item still makes sense.
        .map((alert): Alert => ({ type: alert.type, chargeKey: String(alert.charge_id), name: "", occasion: alert.occasion, date: alert.date, cents: alert.cents }))
        .sort((a, b) => a.date.localeCompare(b.date)),
    })),
  };
}

// ---- Backups ----

/** What one person's backup keeps of an item: how it was found, what they chose, and which payments it was. */
export type ChargeBackup = ReturnType<typeof toRow> & { own: OwnSettings | null };

export async function backUpCharges(db: Db, budgetId: number, userId: string): Promise<ChargeBackup[]> {
  if ((await openBudget(db, budgetId, { save: false }))?.system !== "new") return [];
  const rows = await fetchAllPages((from, to) =>
    rowsOf<(Omit<ChargeBackup, "payments" | "own"> & { recurring_charge_transactions: { transaction_id: number }[]; recurring_charge_preferences: OwnSettings[] })[]>(
      db
        .from("recurring_charges")
        .select(
          "search_key,name,kind,status,rhythm,rhythm_sure,price,expected_cents,next_date,rule,because,choice," +
            "recurring_charge_transactions(transaction_id),recurring_charge_preferences(upcoming,increased,unusual)",
        )
        .eq("budget_account_id", budgetId)
        .eq("recurring_charge_preferences.user_id", userId)
        .order("id")
        .range(from, to),
    ),
  );
  return rows.map(({ recurring_charge_transactions: payments, recurring_charge_preferences: [own], ...row }) => ({ ...row, payments: payments.map((link) => link.transaction_id), own: own ?? null }));
}

/** Puts a backup's items back in place of what's there. The next look at the page searches again from them. */
export async function restoreCharges(db: Db, budgetId: number, userId: string, backup: ChargeBackup[], newIds: Map<number, number>) {
  await rowsOf(db.from("recurring_charges").delete().eq("budget_account_id", budgetId));
  await rowsOf(db.from("recurring_charge_budgets").upsert({ budget_account_id: budgetId, system: "new" }, { onConflict: "budget_account_id" }));
  const budget = (await openBudget(db, budgetId))!;
  const ids = await saveCharges(
    db, budgetId, budget, { revision: null, day: null },
    backup.map(({ own: _, ...row }) => ({ ...row, id: null, payments: row.payments.flatMap((id) => newIds.get(id) ?? []) })),
  );
  if (!ids) throw new Error("The budget's subscriptions and bills changed during the restore");
  const own = backup.flatMap((row, i) => (row.own ? [{ ...row.own, charge_id: ids[i], user_id: userId }] : []));
  if (own.length) await rowsOf(db.from("recurring_charge_preferences").insert(own));
}
