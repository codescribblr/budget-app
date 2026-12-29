import { namesOf, type MoveKind } from "./account-moves";
import { archiveImportSource } from "./automatic-imports/archive";
import type { AccountBackupData, UserBackupData } from "./backup-utils";
import type { Category } from "./types";

/** Restoring an old backup after accounts moved could bring them back twice, or lose them. This is what the pages and the server share about that. */

/** What can move, by its name in a backup. */
export const movableTypes = {
  accounts: "accounts", credit_cards: "cards", loans: "loans", non_cash_assets: "assets", categories: "envelopes", income_streams: "income", pending_checks: "checks",
} as const satisfies Record<string, MoveKind>;
export type MovableType = keyof typeof movableTypes;
const types = Object.keys(movableTypes) as MovableType[];

export interface BackupRecord { type: MovableType; id: number; name: string }
/** Enough of a backup to check it, so a big file isn't sent twice. `budget` is missing in the oldest ones. `made` is when. */
export interface BackupFacts { budget: { id: number; name: string } | null; made: string | null; records: BackupRecord[] }

export interface RestoreCheck {
  /** In the backup, and in another of the owner's budgets now. Its name is there when this person can open it. */
  elsewhere: (BackupRecord & { budget: string | null })[];
  /** Moved in here, and not in the backup. Restoring would delete them, and nothing else has them. */
  lost: BackupRecord[];
  /** Envelopes here with transactions in them, and not in the backup. Those lose their envelope if they aren't replaced too. */
  envelopes: string[];
  /** The backup is from this budget instead. When `stays`, that one is still there, so everything would count twice. */
  other: { name: string; stays: boolean } | null;
}
export interface RestoreAnswer { seen: string; moved?: "leave" | "bring" }

const time = (value: unknown) => typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null;

export function backupFacts(backup: Partial<Record<MovableType, unknown[]>> & { account?: unknown; created_at?: unknown }): BackupFacts {
  const from = backup.account as { id?: number; name?: string } | undefined;
  return {
    budget: from?.id ? { id: from.id, name: from.name ?? "another budget" } : null,
    made: time(backup.created_at),
    records: types.flatMap((type) => (backup[type] ?? []).map((row) => {
      const { id, name, description } = row as { id: number; name?: string; description?: string };
      return { type, id, name: name ?? description ?? "" };
    })),
  };
}

/** Facts from a request, or null when they aren't that. */
export function readFacts(value: unknown): BackupFacts | null {
  const { budget, made, records } = (value ?? {}) as Partial<BackupFacts>;
  if (!Array.isArray(records) || records.length > 20_000 || !records.every((record) => record && types.includes(record.type) && Number.isSafeInteger(record.id) && typeof record.name === "string")) return null;
  if (budget && !(Number.isSafeInteger(budget.id) && typeof budget.name === "string")) return null;
  return { budget: budget ?? null, made: time(made), records };
}

/** Only what matters for the kinds of data being restored. Replacing the transactions takes an account's history, even if the account stays. */
export function checkFor(check: RestoreCheck, selected: readonly string[]): RestoreCheck {
  const history = selected.includes("transactions") ? ["accounts", "credit_cards"] : [];
  return {
    ...check,
    elsewhere: check.elsewhere.filter(({ type }) => selected.includes(type)),
    lost: check.lost.filter(({ type }) => selected.includes(type) || history.includes(type)),
    envelopes: selected.includes("categories") && !selected.includes("transactions") ? check.envelopes : [],
  };
}

export const needsAnswer = ({ elsewhere, lost, other }: RestoreCheck) => !!(elsewhere.length || lost.length || other);

/** The same whenever a person would be told the same, so an answer to something else doesn't count. */
export function checkKey({ elsewhere, lost, other }: RestoreCheck): string {
  const ids = (records: BackupRecord[]) => records.map(({ type, id }) => `${type}:${id}`).sort().join(",");
  return [ids(elsewhere), ids(lost), other ? `${other.name}${other.stays ? "+" : ""}` : ""].join("|");
}

/** Accounts and what they hold say more than envelopes do. */
export const recordNames = (records: BackupRecord[]) => namesOf([...records].sort((a, b) => types.indexOf(a.type) - types.indexOf(b.type)).map(({ name }) => name), 4);

/** What to leave out of a restore. `transactions` are ones with no account that moved by themselves, and `sources` is where imports came from, like an address for emailed statements, when it went along. */
export interface LeaveOut { records: Pick<BackupRecord, "type" | "id">[]; transactions: number[]; sources: number[] }

const sameName = (one: Category, other: Category) => one.name.trim().toLowerCase() === other.name.trim().toLowerCase() && (!!one.is_system === !!other.is_system || !!one.is_buffer);

/** The backup without what another budget has now, as if it had already moved when this was made. What goes along with what is up to the move itself, in migration 198. */
export function withoutMoved<T extends UserBackupData | AccountBackupData>(backup: T, { records, transactions, sources }: LeaveOut): T {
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

  // A transaction that stays keeps the name of the envelope it was in. That's another envelope with that name, or else this one, empty and archived.
  const stillNamed = new Set((backup.transaction_splits ?? []).filter(stays).map(({ category_id }) => category_id));
  const categories = backup.categories?.filter(({ id }) => !gone.categories.has(id)), standIns = new Map<number, number>();
  for (const envelope of backup.categories ?? []) {
    if (!gone.categories.has(envelope.id) || !stillNamed.has(envelope.id)) continue;
    const [twin] = categories.filter((one) => sameName(one, envelope)).sort((a, b) => Number(!!a.is_archived) - Number(!!b.is_archived));
    standIns.set(envelope.id, twin?.id ?? envelope.id);
    if (!twin) categories.push({ ...envelope, current_balance: 0, monthly_amount: 0, is_archived: true });
  }
  // The same goes for where an import came from. With no account, an import goes where that goes.
  const leaving = new Set((backup.automatic_import_setups ?? []).filter(({ id, source_type, target_account_id, target_credit_card_id }) =>
    !["manual", "plaid"].includes(source_type) && (onMoved(target_account_id, target_credit_card_id) || sources.includes(id))).map(({ id }) => id));
  const imports = backup.queued_imports?.filter(({ target_account_id, target_credit_card_id, import_setup_id }) =>
    !onMoved(target_account_id, target_credit_card_id) && (target_account_id || target_credit_card_id || !leaving.has(import_setup_id)));
  const stillFrom = new Set(imports?.map(({ import_setup_id }) => import_setup_id));
  const pickedGone = ({ category_review, category_suggestion }: { category_review?: { patch?: { splits?: { category_id: number }[] } } | null; category_suggestion?: { categoryId: number | null } | null }) =>
    gone.categories.has(category_suggestion?.categoryId as number) || !!category_review?.patch?.splits?.some(({ category_id }) => gone.categories.has(category_id));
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
    categories,
    category_monthly_funding: ofKept(backup.category_monthly_funding),
    category_balance_audit: ofKept(backup.category_balance_audit),
    merchant_category_rules: ofKept(backup.merchant_category_rules),
    tag_rules: backup.tag_rules?.filter(({ rule_type, rule_value }) => rule_type !== "category" || !gone.categories.has(Number(rule_value))),
    transactions: backup.transactions?.filter(({ id }) => left.has(id)),
    transaction_splits: backup.transaction_splits?.filter(stays).map((split) => ({ ...split, category_id: standIns.get(split.category_id) ?? split.category_id })),
    transaction_tags: backup.transaction_tags?.filter(stays),
    imported_transaction_links: links,
    imported_transactions: backup.imported_transactions?.filter(({ id }) => !linked.has(id) || stillLinked.has(id)),
    recurring_charges: backup.recurring_charges?.filter(({ payments }) => !payments.length || payments.some((id) => left.has(id))),
    recurring_transactions: backup.recurring_transactions?.filter((item) => !onMoved(item.account_id, item.credit_card_id) && (item.account_id || item.credit_card_id || !gone.categories.has(item.category_id)))
      .map((item) => ({ ...item, category_id: standIns.get(item.category_id) ?? unlessGone(item.category_id) })),
    automatic_import_setups: backup.automatic_import_setups?.flatMap((setup) => !leaving.has(setup.id) ? [setup] : stillFrom.has(setup.id) ? [archiveImportSource(setup)] : []),
    csv_import_templates: backup.csv_import_templates?.filter((layout) => !onMoved(layout.target_account_id, layout.target_credit_card_id)),
    // Somebody may have picked an envelope that left for something that's still waiting. They pick again, as after a move.
    queued_imports: imports?.map((item) => ({ ...item, suggested_category_id: unlessGone(item.suggested_category_id), ...(pickedGone(item) && { category_review: null, category_suggestion: null }) })),
    goals: backup.goals?.filter((goal) => !(onMoved(goal.linked_account_id, goal.linked_credit_card_id) || gone.loans.has(goal.linked_loan_id)
      || gone.non_cash_assets.has(goal.linked_non_cash_asset_id) || gone.categories.has(goal.linked_category_id))).map((goal) => ({ ...goal, funding_category_id: unlessGone(goal.funding_category_id) })),
  };
}
