import { APP_URL } from "@/lib/branding";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { canMatchAccount, type Kind } from "./account-types";
import { balanceTime } from "./balance-age";
import { getUserSubscription, isPremiumUser } from "@/lib/subscription-utils";
import {
  provider,
  seal,
  unseal,
  readChanges,
  budgetBalance,
  reconcileAccounts,
  needsReconnect,
  ProviderError,
  kind,
} from "./provider";
import type { Item, Credentials, BankAccount, Mapping } from "./provider";

export const db = createServiceRoleClient;
export const settingsPath = "/settings/automatic-imports";
export const settingsUrl = () =>
  new URL(settingsPath, process.env.NEXT_PUBLIC_APP_URL || APP_URL).href;
export function checked<T>(r: { data: T; error: unknown }) {
  if (r.error) throw Error("Connection storage is unavailable");
  return r.data;
}
interface Access {
  account_id: number;
  owner_id: string;
  credentials: string;
}
/** Bank connections work in all of a person's budgets once they work in one. Each budget keeps its own sealed copy of the keys. */
async function fromAnotherBudget(budget: number): Promise<Access | null> {
  const storage = db();
  const owned = checked(
    await storage.from("budget_accounts").select("id, owner_id").is("deleted_at", null).eq("id", budget).maybeSingle(),
  );
  if (!owned) return null;
  const others = checked(
    await storage.from("budget_accounts").select("id").eq("owner_id", owned.owner_id).is("deleted_at", null),
  );
  const [found] = checked(
    await storage.from("plaid_pilots").select("*").eq("owner_id", owned.owner_id).in("account_id", (others ?? []).map(({ id }) => id)).limit(1),
  ) as Access[];
  if (!found) return null;
  const keys = unseal<Credentials>("plaid-client:" + found.account_id + ":" + owned.owner_id, found.credentials);
  const copy = { account_id: budget, owner_id: owned.owner_id, credentials: seal("plaid-client:" + budget + ":" + owned.owner_id, keys) };
  checked(await storage.from("plaid_pilots").upsert(copy, { onConflict: "account_id", ignoreDuplicates: true }));
  return copy;
}
/** How to reach the bank provider for a budget, even a deleted one. That's enough to end a connection, not to use it. */
async function bankAccess(budget: number) {
  const storage = db();
  const pilot: Access | null = checked(
    await storage
      .from("plaid_pilots")
      .select("*")
      .eq("account_id", budget)
      .maybeSingle(),
  ) ?? (await fromAnotherBudget(budget));
  if (!pilot) return null;
  const owner = checked(
    await storage
      .from("budget_accounts")
      .select("owner_id")
      .eq("id", budget)
      .single(),
  );
  if (!owner || owner.owner_id !== pilot.owner_id) return null;
  const creds = unseal<Credentials>(
    "plaid-client:" + budget + ":" + owner.owner_id,
    pilot.credentials,
  );
  return { budget, owner: owner.owner_id as string, call: provider(creds) };
}
/** Bank connections for a budget that has Premium and hasn't been deleted. */
export async function pilot(budget: number, user?: string) {
  const access = await bankAccess(budget);
  if (!access || (user && user !== access.owner)) return null;
  return isPremiumUser(await getUserSubscription(budget)) ? access : null;
}
export type Pilot = NonNullable<Awaited<ReturnType<typeof pilot>>>;
export async function listItems(budget: number): Promise<Item[]> {
  return (
    checked(
      await db().from("plaid_items").select("*").eq("account_id", budget),
    ) ?? []
  );
}
export function access(item: Item) {
  return unseal<string>(
    "plaid-item:" + item.account_id + ":" + item.item_id,
    item.access_secret,
  );
}
export function sealedAccess(budget: number, id: string, token: string) {
  return seal("plaid-item:" + budget + ":" + id, token);
}
export async function targets(
  budget: number,
): Promise<{ id: number; name: string; kind: Kind; updatedAt: string }[]> {
  const [cash, cards] = await Promise.all([
    db()
      .from("accounts")
      .select("id,name,account_type,updated_at")
      .eq("account_id", budget)
      .in("account_type", ["checking", "savings"]),
    db()
      .from("credit_cards")
      .select("id,name,updated_at")
      .eq("account_id", budget),
  ]);
  return [
    ...(checked(cash) ?? []).map((a) => ({
      id: a.id,
      name: a.name,
      updatedAt: a.updated_at,
      kind: a.account_type,
    })),
    ...(checked(cards) ?? []).map((a) => ({
      id: a.id,
      name: a.name,
      updatedAt: a.updated_at,
      kind: "credit_card" as const,
    })),
  ];
}
export async function sync(
  p: Pilot,
  item: Item,
  {
    force = false,
    repaired = false,
    liveBalance = false,
  }: { force?: boolean; repaired?: boolean; liveBalance?: boolean } = {},
) {
  if (item.lifecycle && item.lifecycle !== "active")
    return { status: item.lifecycle, code: null, posted: 0 };
  const token = access(item),
    observed = new Date();
  let mappings = item.mappings.map((m) => ({ ...m })),
    status = "connected",
    code: string | null = null;
  const updates: {
    remote: string;
    posted: unknown[];
    removed: string[];
    current: number | null;
    available: number | null;
    limit: number | null;
  }[] = [];
  try {
    const { item: health, status: bankStatus } = await p.call<{
      status?: {
        transactions?: { last_successful_update?: string | null } | null;
      } | null;
      item: {
        item_id: string;
        error: { error_code: string } | null;
        consent_expiration_time: string | null;
      };
    }>("/item/get", { access_token: token });
    if (health.item_id !== item.item_id)
      throw new ProviderError("ACCOUNT_MISMATCH");
    if (health.error) throw new ProviderError(health.error.error_code);
    const refresh =
      liveBalance ||
      force ||
      !item.last_success ||
      item.status === "retry" ||
      observed.toISOString().slice(0, 10) !== item.last_success.slice(0, 10);
    const { accounts } = await p.call<{ accounts: BankAccount[] }>(
      liveBalance ? "/accounts/balance/get" : "/accounts/get",
      { access_token: token },
    );
    mappings = reconcileAccounts(mappings, accounts);
    const validTargets = await targets(p.budget);
    const looks = checked(
      await db().rpc("latest_account_checks", { p_budget: p.budget }),
    ) as {
      kind: string;
      record_id: number;
      topic: string;
      result: string;
      observed_at: string | null;
    }[];
    let missing = false;
    for (const m of mappings) {
      if (!m.target) continue;
      const a = accounts.find(
        (a) =>
          a.account_id === m.remote &&
          kind(a) === (m.sourceKind ?? m.kind) &&
          a.balances.iso_currency_code === "USD",
      );
      if (!a) {
        missing = true;
        continue;
      }
      const target = validTargets.find(
        (t) => t.kind === m.kind && t.id === m.target,
      );
      if (!target) {
        m.target = null;
        m.cursor = null;
        continue;
      }
      if (refresh) {
        const change = await readChanges(p.call, token, item.item_id, m);
        const amount = budgetBalance(m.kind, a.balances);
        const sourceTime =
          a.balances.last_updated_datetime ??
          (liveBalance
            ? observed.toISOString()
            : bankStatus?.transactions?.last_successful_update);
        const reported = Date.parse(sourceTime ?? "");
        const previousTime = balanceTime(m.balanceSnapshot);
        // Plaid doesn't always say when it read the bank. A changed amount is then
        // new as of this sync; the same amount keeps the time it first arrived.
        const dated = Number.isFinite(reported);
        const unchanged =
          amount === m.balanceSnapshot?.amount && Number.isFinite(previousTime);
        const time = dated
          ? reported
          : unchanged
            ? previousTime
            : observed.getTime();
        const newer = !Number.isFinite(previousTime) || time >= previousTime;
        if (amount !== null && newer) {
          const at = new Date(time).toISOString();
          m.balanceSnapshot = dated
            ? { amount, asOf: at }
            : { amount, asOf: null, since: at };
        }
        // An agent may have seen the same balance at the bank after this one was read.
        const look = looks.find(
          (one) =>
            one.topic === "balance" &&
            one.result === "verified" &&
            one.record_id === target.id &&
            one.kind ===
              (m.kind === "credit_card" ? "credit_card" : "bank_account"),
        );
        const settled = Math.max(
          Date.parse(target.updatedAt),
          Date.parse(look?.observed_at ?? "") || 0,
        );
        updates.push({
          remote: m.remote,
          posted: change.posted,
          removed: change.removed,
          current:
            !m.holdBalance && newer && time >= settled ? amount : null,
          available: a.balances.available,
          limit: a.balances.limit,
        });
        m.cursor = change.cursor;
        m.transactionsAsOf =
          bankStatus?.transactions?.last_successful_update ?? null;
      }
    }
    if (
      mappings.some((m) => !m.target && !m.excluded) ||
      !mappings.some((m) => m.target)
    )
      status = "mapping";
    if (
      !repaired &&
      item.status === "reconnect" &&
      [
        "PENDING_DISCONNECT",
        "PENDING_EXPIRATION",
        "USER_ACCOUNT_REVOKED",
        "USER_PERMISSION_REVOKED",
      ].includes(item.error_code || "")
    ) {
      status = "reconnect";
      code = item.error_code;
    }
    if (missing) {
      status = "reconnect";
      code = "ACCOUNT_MISSING";
    }
    if (
      health.consent_expiration_time &&
      Date.parse(health.consent_expiration_time) < Date.now() + 7 * 86400_000
    ) {
      status = "reconnect";
      code = "CONSENT_EXPIRING";
    }
  } catch (e) {
    code = e instanceof ProviderError ? e.code : "PROVIDER_UNAVAILABLE";
    status = needsReconnect(code) ? "reconnect" : "retry";
    updates.length = 0;
    mappings = item.mappings;
  }
  const applied = checked(
    await db().rpc("apply_plaid_sync", {
      p_id: item.id,
      p_revision: item.revision,
      p_updates: updates,
      p_mappings: mappings,
      p_observed: observed.toISOString(),
      p_status: status,
      p_code: code,
      p_url: settingsUrl(),
    }),
  );
  return {
    status: applied ? status : "changed",
    code: applied ? code : null,
    posted: applied ? updates.reduce((n, u) => n + u.posted.length, 0) : 0,
  };
}
export async function mapAccounts(
  p: Pilot,
  item: Item,
  choices: Pick<
    Mapping,
    | "remote"
    | "target"
    | "holdBalance"
    | "dateField"
    | "descriptionField"
    | "reverseAmounts"
  >[],
) {
  const allowed = await targets(p.budget);
  if (
    choices.length !== item.mappings.length ||
    new Set(choices.map((c) => c.remote)).size !== choices.length
  )
    throw Error("Review all accounts before saving");
  const mappings: Mapping[] = item.mappings.map((m) => {
    const c = choices.find((c) => c.remote === m.remote);
    const sourceKind = m.sourceKind ?? m.kind;
    const destination = allowed.find(
      (a) => a.id === c?.target && canMatchAccount(sourceKind, a.kind),
    );
    if (!c || (c.target !== null && !destination))
      throw Error("Choose a matching account in your budget");
    return {
      ...m,
      sourceKind,
      kind: destination?.kind ?? sourceKind,
      target: c.target,
      cursor: m.target === null && c.target !== null ? null : m.cursor,
      // An undated balance is only applied once, so let a new match receive it.
      balanceSnapshot:
        c.target !== m.target && !m.balanceSnapshot?.asOf
          ? undefined
          : m.balanceSnapshot,
      excluded: c.target === null,
      dateField: c.dateField ?? m.dateField,
      descriptionField: c.descriptionField ?? m.descriptionField,
      reverseAmounts: c.reverseAmounts ?? m.reverseAmounts,
      holdBalance: c.holdBalance,
    };
  });
  const mapped = mappings
    .filter((m) => m.target !== null)
    .map((m) => m.kind + ":" + m.target);
  if (new Set(mapped).size !== mapped.length)
    throw Error("Choose a different target for each account");
  await editItem(p, item, item.lifecycle ?? "active", mappings);
}
export async function editItem(
  p: Pilot,
  item: Item,
  lifecycle: NonNullable<Item["lifecycle"]>,
  mappings: Mapping[] | null = null,
) {
  const applied = checked(
    await db().rpc("edit_plaid_item", {
      p_budget: p.budget,
      p_id: item.id,
      p_revision: item.revision,
      p_lifecycle: lifecycle,
      p_mappings: mappings,
    }),
  );
  if (!applied) throw Error("Connection changed. Reload and try again.");
}
export async function refreshAccounts(p: Pilot, item: Item) {
  const result = await p.call<{ accounts: BankAccount[] }>("/accounts/get", {
    access_token: access(item),
  });
  const mappings = reconcileAccounts(item.mappings, result.accounts);
  await editItem(p, item, item.lifecycle ?? "active", mappings);
}
export async function disconnect(p: Pilot, item: Item) {
  if (item.lifecycle === "disconnected") return;
  if (item.lifecycle !== "disconnecting")
    await editItem(p, item, "disconnecting");
  const fresh = (await listItems(p.budget)).find((i) => i.id === item.id);
  if (!fresh || fresh.lifecycle === "disconnected") return;
  if (fresh.lifecycle !== "disconnecting")
    throw Error("Connection changed. Reload and try again.");
  try {
    await p.call("/item/remove", { access_token: access(fresh) });
  } catch (e) {
    if (!(e instanceof ProviderError && e.code === "ITEM_NOT_FOUND")) throw e;
  }
  await editItem(p, fresh, "disconnected");
}
/**
 * Finishes connections that are being disconnected, such as those of a deleted budget.
 * One the bank provider won't end yet is tried again in an hour.
 */
export async function finishDisconnects(budgets?: number[]) {
  const waiting = db().from("plaid_items").select("*").eq("lifecycle", "disconnecting");
  const items: Item[] =
    checked(
      budgets
        ? await waiting.in("account_id", budgets)
        : // A minute's grace, so this never races the person who just pressed Disconnect.
          await waiting.lte("next_check", new Date(Date.now() - 60_000).toISOString()).order("next_check").limit(10),
    ) ?? [];
  for (const item of items) {
    try {
      const access = await bankAccess(item.account_id);
      if (!access) throw Error("No access to this bank connection");
      await disconnect(access, item);
    } catch {
      console.error("A bank connection couldn't be ended yet:", item.id);
      await db()
        .from("plaid_items")
        .update({ next_check: new Date(Date.now() + 3_600_000).toISOString() })
        .eq("id", item.id);
    }
  }
}
