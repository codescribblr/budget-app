import { namesOf, type MoveKind } from "./account-moves";
import type { AccountBackupData, UserBackupData } from "./backup-utils";

/** Restoring an old backup after accounts moved could bring them back twice, or lose them. This is what the pages and the server share about that. */

/** What can move, by its name in a backup. */
export const movableTypes = {
  accounts: "accounts", credit_cards: "cards", loans: "loans", non_cash_assets: "assets", categories: "envelopes", income_streams: "income", pending_checks: "checks",
} as const satisfies Record<string, MoveKind>;
export type MovableType = keyof typeof movableTypes;
const types = Object.keys(movableTypes) as MovableType[];

export interface BackupRecord { type: MovableType; id: number; name: string }
/** Enough of a backup to check it, so a big file isn't sent twice. `budget` is missing in the oldest ones. */
export interface BackupFacts { budget: { id: number; name: string } | null; records: BackupRecord[] }

export interface RestoreCheck {
  /** In the backup, and in another of the owner's budgets now. Its name is there when this person can open it. */
  elsewhere: (BackupRecord & { budget: string | null })[];
  /** Moved in here, and not in the backup. Restoring would delete them, and nothing else has them. */
  lost: BackupRecord[];
  /** The backup is from this budget instead. When `stays`, that one is still there, so everything would count twice. */
  other: { name: string; stays: boolean } | null;
}
export interface RestoreAnswer { seen: string; moved?: "leave" | "bring" }

export function backupFacts(backup: Partial<Record<MovableType, unknown[]>> & { account?: unknown }): BackupFacts {
  const from = backup.account as { id?: number; name?: string } | undefined;
  return {
    budget: from?.id ? { id: from.id, name: from.name ?? "another budget" } : null,
    records: types.flatMap((type) => (backup[type] ?? []).map((row) => {
      const { id, name, description } = row as { id: number; name?: string; description?: string };
      return { type, id, name: name ?? description ?? "" };
    })),
  };
}

/** Facts from a request, or null when they aren't that. */
export function readFacts(value: unknown): BackupFacts | null {
  const { budget, records } = (value ?? {}) as Partial<BackupFacts>;
  if (!Array.isArray(records) || records.length > 20_000 || !records.every((record) => record && types.includes(record.type) && Number.isSafeInteger(record.id) && typeof record.name === "string")) return null;
  if (budget && !(Number.isSafeInteger(budget.id) && typeof budget.name === "string")) return null;
  return { budget: budget ?? null, records };
}

/** Only what matters for the kinds of data being restored. Replacing the transactions takes an account's history, even if the account stays. */
export function checkFor(check: RestoreCheck, selected: readonly string[]): RestoreCheck {
  const history = selected.includes("transactions") ? ["accounts", "credit_cards"] : [];
  return { ...check, elsewhere: check.elsewhere.filter(({ type }) => selected.includes(type)), lost: check.lost.filter(({ type }) => selected.includes(type) || history.includes(type)) };
}

export const needsAnswer = ({ elsewhere, lost, other }: RestoreCheck) => !!(elsewhere.length || lost.length || other);

/** The same whenever a person would be told the same, so an answer to something else doesn't count. */
export function checkKey({ elsewhere, lost, other }: RestoreCheck): string {
  const ids = (records: BackupRecord[]) => records.map(({ type, id }) => `${type}:${id}`).sort().join(",");
  return [ids(elsewhere), ids(lost), other ? `${other.name}${other.stays ? "+" : ""}` : ""].join("|");
}

/** Accounts and what they hold say more than envelopes do. */
export const recordNames = (records: BackupRecord[]) => namesOf([...records].sort((a, b) => types.indexOf(a.type) - types.indexOf(b.type)).map(({ name }) => name), 4);

/** What to leave out of a restore. `transactions` are ones with no account that moved by themselves. */
export interface LeaveOut { records: Pick<BackupRecord, "type" | "id">[]; transactions: number[] }

/** The backup without what another budget has now, as if it had already moved when this was made. */
export function withoutMoved<T extends UserBackupData | AccountBackupData>(backup: T, { records, transactions }: LeaveOut): T {
  const gone = Object.fromEntries(types.map((type) => [type, new Set(records.filter((record) => record.type === type).map(({ id }) => id))])) as Record<MovableType, Set<number>>;
  const alone = new Set(transactions), someStay = new Set<number>(), split = new Set<number>();
  for (const { transaction_id, category_id } of backup.transaction_splits ?? []) {
    split.add(transaction_id);
    if (!gone.categories.has(category_id)) someStay.add(transaction_id);
  }
  const onMoved = (account: number | null, card: number | null) => gone.accounts.has(account!) || gone.credit_cards.has(card!);
  // With no account, a transaction goes where all of its envelopes go.
  const left = new Set<number>((backup.transactions ?? []).filter(({ id, account_id, credit_card_id }) =>
    !onMoved(account_id, credit_card_id) && !alone.has(id) && (account_id || credit_card_id || !split.has(id) || someStay.has(id))).map(({ id }) => id));
  const stays = ({ transaction_id }: { transaction_id: number }) => left.has(transaction_id);
  const keep = <R extends { id: number }>(rows: R[] | undefined, type: MovableType) => rows?.filter(({ id }) => !gone[type].has(id));
  const ofKept = <R extends { category_id: number }>(rows: R[] | undefined) => rows?.filter(({ category_id }) => !gone.categories.has(category_id));
  const unlessGone = (envelope: number | null) => gone.categories.has(envelope!) ? null : envelope;

  // A transaction that stays keeps the name of the envelope it was in, the way it does when accounts move.
  const stillNamed = new Set((backup.transaction_splits ?? []).filter(stays).map(({ category_id }) => category_id));
  const linked = new Set((backup.imported_transaction_links ?? []).map(({ imported_transaction_id }) => imported_transaction_id));
  const links = backup.imported_transaction_links?.filter(stays);
  const stillLinked = new Set(links?.map(({ imported_transaction_id }) => imported_transaction_id));

  return {
    ...backup,
    accounts: keep(backup.accounts, "accounts"),
    credit_cards: keep(backup.credit_cards, "credit_cards"),
    loans: keep(backup.loans, "loans"),
    non_cash_assets: keep(backup.non_cash_assets, "non_cash_assets"),
    income_streams: keep(backup.income_streams, "income_streams"),
    pending_checks: keep(backup.pending_checks, "pending_checks"),
    categories: backup.categories?.flatMap((envelope) => !gone.categories.has(envelope.id) ? [envelope]
      : stillNamed.has(envelope.id) ? [{ ...envelope, current_balance: 0, monthly_amount: 0, is_archived: true }] : []),
    category_monthly_funding: ofKept(backup.category_monthly_funding),
    category_balance_audit: ofKept(backup.category_balance_audit),
    merchant_category_rules: ofKept(backup.merchant_category_rules),
    transactions: backup.transactions?.filter(({ id }) => left.has(id)),
    transaction_splits: backup.transaction_splits?.filter(stays),
    transaction_tags: backup.transaction_tags?.filter(stays),
    imported_transaction_links: links,
    imported_transactions: backup.imported_transactions?.filter(({ id }) => !linked.has(id) || stillLinked.has(id)),
    recurring_transactions: backup.recurring_transactions?.filter((item) => !onMoved(item.account_id, item.credit_card_id)).map((item) => ({ ...item, category_id: unlessGone(item.category_id) })),
    automatic_import_setups: backup.automatic_import_setups?.filter((setup) => !onMoved(setup.target_account_id, setup.target_credit_card_id)),
    queued_imports: backup.queued_imports?.filter((item) => !onMoved(item.target_account_id, item.target_credit_card_id)).map((item) => ({ ...item, suggested_category_id: unlessGone(item.suggested_category_id) })),
    goals: backup.goals?.filter((goal) => !(onMoved(goal.linked_account_id, goal.linked_credit_card_id) || gone.loans.has(goal.linked_loan_id)
      || gone.non_cash_assets.has(goal.linked_non_cash_asset_id) || gone.categories.has(goal.linked_category_id))).map((goal) => ({ ...goal, funding_category_id: unlessGone(goal.funding_category_id) })),
  };
}
