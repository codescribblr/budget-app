import type { Kind } from "./account-types";
import type { BalanceSnapshot } from "./balance-age";
import { createHash } from "node:crypto";
import { encrypt, decrypt } from "@/lib/encryption";

export interface Credentials {
  client: string;
  secret: string;
}
export type { Kind } from "./account-types";
export interface Mapping {
  remote: string;
  name: string;
  mask: string | null;
  kind: Kind;
  sourceKind?: Kind;
  target: number | null;
  cursor: string | null;
  holdBalance?: boolean;
  balanceSnapshot?: BalanceSnapshot;
  /** When the bank last gave Plaid its transactions. Null when Plaid doesn't say. */
  transactionsAsOf?: string | null;
  dateField?: "posted" | "authorized";
  descriptionField?: "bank" | "merchant";
  reverseAmounts?: boolean;
  excluded?: boolean;
}
export interface Item {
  id: string;
  account_id: number;
  institution: string;
  institution_id: string;
  lifecycle?: "active" | "paused" | "disconnecting" | "disconnected";
  item_id: string;
  access_secret: string;
  client_user_id: string;
  mappings: Mapping[];
  revision: string;
  status: string;
  error_code: string | null;
  last_success: string | null;
}
export interface BankAccount {
  account_id: string;
  name: string;
  mask: string | null;
  type: string;
  subtype: string;
  balances: {
    last_updated_datetime?: string | null;
    current: number | null;
    limit: number | null;
    available: number | null;
    iso_currency_code: string | null;
  };
}
interface Transaction {
  account_id: string;
  transaction_id: string;
  pending: boolean;
  authorized_date?: string | null;
  date: string;
  name: string;
  merchant_name: string | null;
  amount: number;
  iso_currency_code: string;
}
interface SyncPage {
  added: Transaction[];
  modified: Transaction[];
  removed: { transaction_id: string }[];
  next_cursor: string;
  has_more: boolean;
  transactions_update_status?: string;
}
export class ProviderError extends Error {
  constructor(public code: string) {
    super(code);
  }
}
export const needsReconnect = (code: string) =>
  [
    "ITEM_LOGIN_REQUIRED",
    "USER_PERMISSION_REVOKED",
    "ACCESS_NOT_GRANTED",
    "ITEM_LOCKED",
    "ITEM_NOT_FOUND",
    "INVALID_ACCESS_TOKEN",
    "NO_ACCOUNTS",
    "NO_AUTH_ACCOUNTS",
    "CONSENT_EXPIRING",
    "ACCOUNT_MISSING",
    "INVALID_UPDATED_USERNAME",
    "USER_ACCOUNT_REVOKED",
    "ADDITIONAL_CONSENT_REQUIRED",
  ].includes(code);

export function seal<T>(purpose: string, data: T) {
  if (!/^[a-f\d]{64}$/i.test(process.env.ENCRYPTION_KEY || ""))
    throw Error("Connector encryption unavailable");
  return encrypt(JSON.stringify({ purpose, data }));
}
export function unseal<T>(purpose: string, cipher: string): T {
  if (!/^[a-f\d]{64}$/i.test(process.env.ENCRYPTION_KEY || ""))
    throw Error("Connector encryption unavailable");
  const value = JSON.parse(decrypt(cipher));
  if (value.purpose !== purpose)
    throw Error("Connection belongs to another account or purpose");
  return value.data;
}
export function provider(credentials: Credentials) {
  return async function call<T>(
    path: string,
    body: Record<string, unknown>,
  ): Promise<T> {
    const res = await fetch("https://production.plaid.com" + path, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
      headers: {
        "Content-Type": "application/json",
        "Plaid-Version": "2020-09-14",
        "PLAID-CLIENT-ID": credentials.client,
        "PLAID-SECRET": credentials.secret,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const result = await res.json().catch(() => ({}));
      throw new ProviderError(
        /^[A-Z_0-9]+$/.test(result.error_code)
          ? result.error_code
          : "PROVIDER_UNAVAILABLE",
      );
    }
    return res.json();
  };
}
export type Call = ReturnType<typeof provider>;
export function kind(a: BankAccount): Kind | null {
  if (a.type === "credit" && a.subtype === "credit card") return "credit_card";
  if (
    a.type === "depository" &&
    (a.subtype === "checking" || a.subtype === "savings")
  )
    return a.subtype;
  return null;
}
export function budgetBalance(
  accountKind: Kind,
  { current, available }: BankAccount["balances"],
) {
  // A card's available credit is separate from the amount owed.
  return accountKind === "credit_card" ? current : (available ?? current);
}
export function reconcileAccounts(
  mappings: Mapping[],
  accounts: BankAccount[],
) {
  const next = mappings.map((m) => ({ ...m }));
  for (const a of accounts) {
    const type = kind(a);
    if (!type || a.balances.iso_currency_code !== "USD") continue;
    const existing = next.find((m) => m.remote === a.account_id);
    if (existing) {
      if ((existing.sourceKind ?? existing.kind) === type) {
        existing.name = a.name;
        existing.mask = a.mask;
      }
      continue;
    }
    next.push({
      remote: a.account_id,
      name: a.name,
      mask: a.mask,
      kind: type,
      target: null,
      cursor: null,
    });
  }
  return next;
}
export async function readChanges(
  call: Call,
  token: string,
  item: string,
  mapping: Mapping,
) {
  const hash = (id: string) =>
    "plaid:" +
    createHash("sha256")
      .update(item + "|" + id)
      .digest("hex");
  for (let attempt = 0; ; attempt++) {
    let cursor = mapping.cursor;
    const posted = new Map<
      string,
      {
        hash: string;
        day: string;
        authorized_day?: string;
        description: string;
        merchant: string;
        amount: number;
      }
    >();
    const removed = new Set<string>();
    try {
      for (;;) {
        const page: SyncPage = await call("/transactions/sync", {
          access_token: token,
          cursor,
          count: 500,
          options: { account_id: mapping.remote },
        });
        for (const t of [...page.added, ...page.modified]) {
          if (t.account_id !== mapping.remote || !t.transaction_id)
            throw new ProviderError("ACCOUNT_MISMATCH");
          const id = hash(t.transaction_id);
          if (t.pending) {
            posted.delete(id);
            removed.add(id);
            continue;
          }
          if (t.iso_currency_code !== "USD" || !Number.isFinite(t.amount))
            throw new ProviderError("UNSUPPORTED_TRANSACTION");
          removed.delete(id);
          posted.set(id, {
            hash: id,
            day: t.date,
            ...(t.authorized_date ? { authorized_day: t.authorized_date } : {}),
            description: t.name,
            merchant: t.merchant_name || t.name,
            amount: t.amount,
          });
        }
        for (const t of page.removed) {
          const id = hash(t.transaction_id);
          posted.delete(id);
          removed.add(id);
        }
        if (page.has_more && (!page.next_cursor || page.next_cursor === cursor))
          throw new ProviderError("INVALID_SYNC_PAGE");
        cursor = page.next_cursor || cursor;
        if (!page.has_more && page.transactions_update_status === "NOT_READY")
          throw new ProviderError("PRODUCT_NOT_READY");
        if (!page.has_more)
          return {
            cursor,
            posted: [...posted.values()],
            removed: [...removed],
          };
      }
    } catch (e) {
      if (
        !(
          e instanceof ProviderError &&
          e.code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" &&
          attempt < 2
        )
      )
        throw e;
    }
  }
}
export function hostedDestination(raw: string) {
  const url = new URL(raw);
  if (url.origin !== "https://secure.plaid.com" || url.username || url.password)
    throw Error("Invalid Plaid destination");
  return url.href;
}
