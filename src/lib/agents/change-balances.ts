import { z } from 'zod';
import { createNetWorthSnapshot } from '@/lib/audit/account-balance-audit';
import { scheduleLowBalanceCheck } from '@/lib/budget/budget-alert-check';
import { ACCOUNT_KINDS, CHECK_SOURCES, describeAccounts, loadFeeds, loadLatestChecks, type AccountKind, type AccountRecord } from './account-status';
import { availableNow } from './change-money';
import { list, money, plural, refuseWith, sameMoney, saveChanges, versions, type Step } from './changes';
import { loadBalances, type BudgetReader } from './reads';

const signed = z.number().min(-99_999_999.99).max(99_999_999.99).multipleOf(0.01);
const positiveOrZero = z.number().min(0).max(99_999_999.99).multipleOf(0.01);
export const observedAt = z.iso
  .datetime({ offset: true, error: 'Write it like 2026-03-04T07:45:00-05:00, with the time zone.' })
  .describe('When you saw this at the bank, such as 2026-03-04T07:45:00-05:00. Now, if left out. An older one never replaces a newer balance.');

export const balanceChanges = z.object({
  balances: z
    .array(
      z.object({
        kind: z.enum(ACCOUNT_KINDS).describe('Its kind in get_accounts.'),
        id: z.number().int().positive().optional().describe('Its id in get_accounts. Best for repeated work, because it stays the same after a rename.'),
        name: z.string().trim().min(1).max(200).optional().describe('Its exact name. Send id, name or both. If both, they must match.'),
        balance: signed.describe('The new balance. For a bank account, use the available balance if the bank shows one. For a credit card or loan, what is owed. For another asset, what it is worth.'),
        available_credit: signed.optional().describe('Credit cards only: the available credit the bank shows. If left out, it moves by as much as what is owed and the limit do.'),
        credit_limit: positiveOrZero.optional().describe('Credit cards only: the limit, if it changed.'),
        expected_balance: signed.optional().describe('What get_accounts said the balance was. Nothing is saved if it has changed since.'),
        observed_at: observedAt.optional(),
        source: z.enum(CHECK_SOURCES).optional().describe('Where you saw it.'),
      })
    )
    .min(1)
    .max(50),
  dry_run: z.boolean().optional().describe('True to see what would happen without saving anything.'),
});
type Item = z.infer<typeof balanceChanges>['balances'][number];

const TABLES: Record<AccountKind, string> = { bank_account: 'accounts', credit_card: 'credit_cards', loan: 'loans', other_asset: 'non_cash_assets' };
const WORDS: Record<AccountKind, string> = { bank_account: 'bank account', credit_card: 'credit card', loan: 'loan', other_asset: 'asset' };
/** A clock can be a little ahead. */
export const AHEAD = 5 * 60_000;

/** The one record an item names, or why there isn't one. */
export function findAccount(records: AccountRecord[], item: { kind: AccountKind; id?: number; name?: string }): { record: AccountRecord } | { problem: string } {
  const what = WORDS[item.kind];
  const all = records.filter((record) => record.kind === item.kind);
  const same = (record: AccountRecord) => record.name.trim().toLowerCase() === item.name?.trim().toLowerCase();
  if (item.id === undefined && !item.name) return { problem: `Send the id or name of each ${what}.` };
  if (item.id !== undefined) {
    const record = all.find((one) => one.id === item.id);
    if (!record) return { problem: `No ${what} has the id ${item.id}. Look it up again with get_accounts.` };
    if (item.name && !same(record)) return { problem: `The ${what} with id ${item.id} is named "${record.name}", not "${item.name}".` };
    return { record };
  }
  const found = all.filter(same);
  if (found.length === 1) return { record: found[0] };
  if (found.length) return { problem: `More than one ${what} is named "${item.name}". Send the id of the one you mean.` };
  return { problem: `No ${what} is named "${item.name}". Use the exact name: ${list(all.map((one) => one.name), 60) || 'there are none yet'}.` };
}

type Status = 'updated' | 'would_update' | 'unchanged' | 'stale' | 'conflict' | 'invalid';
interface Amounts { balance: number; available_credit?: number; credit_limit?: number }
interface Plan {
  item: Item;
  status: Status;
  message?: string;
  record?: AccountRecord;
  previous?: Amounts;
  proposed?: Amounts;
  observed_at: string;
}

const sameAmounts = (a: Amounts, b: Amounts) =>
  sameMoney(a.balance, b.balance) && sameMoney(a.available_credit, b.available_credit) && sameMoney(a.credit_limit, b.credit_limit);

function amounts(record: AccountRecord, item: Item): { previous: Amounts; proposed: Amounts } {
  if (record.kind !== 'credit_card') return { previous: { balance: record.balance }, proposed: { balance: item.balance } };
  const previous = { balance: record.balance, available_credit: money(record.row.available_credit), credit_limit: money(record.row.credit_limit) };
  const credit_limit = item.credit_limit ?? previous.credit_limit;
  // Charges still pending lower the available credit without being owed yet, so keep that gap.
  const moved = money(previous.available_credit + (credit_limit - previous.credit_limit) - (item.balance - previous.balance));
  return { previous, proposed: { balance: item.balance, available_credit: item.available_credit ?? moved, credit_limit } };
}

export function planBalance(records: AccountRecord[], item: Item, now: number): Plan {
  const observed_at = item.observed_at ?? new Date(now).toISOString();
  const found = findAccount(records, item);
  if ('problem' in found) return { item, observed_at, status: 'invalid', message: found.problem };
  const { record } = found;
  const { previous, proposed } = amounts(record, item);
  const plan = { item, observed_at, record, previous, proposed };
  if (record.kind !== 'credit_card' && (item.available_credit !== undefined || item.credit_limit !== undefined)) {
    return { ...plan, status: 'invalid', message: 'Only a credit card has available_credit and credit_limit.' };
  }
  if ((record.kind === 'loan' || record.kind === 'other_asset') && item.balance < 0) {
    return { ...plan, status: 'invalid', message: `The balance for "${record.name}" can’t be below zero.` };
  }
  if (Date.parse(observed_at) > now + AHEAD) {
    return { ...plan, status: 'invalid', message: `observed_at is in the future. It is ${new Date(now).toISOString()} now.` };
  }
  if (sameAmounts(previous, proposed)) return { ...plan, status: 'unchanged' };
  if (item.observed_at && record.as_of && Date.parse(observed_at) < Date.parse(record.as_of)) {
    return { ...plan, status: 'stale', message: `Jarback already has a newer balance, from ${record.as_of}. Check the bank again if you think it is wrong.` };
  }
  // get_accounts shows a card with a credit on it as owing nothing.
  const expected = item.expected_balance;
  if (expected !== undefined && !sameMoney(expected, previous.balance) && !(record.kind === 'credit_card' && sameMoney(expected, Math.max(0, previous.balance)))) {
    return { ...plan, status: 'conflict', message: `"${record.name}" is ${previous.balance.toFixed(2)} in Jarback, not ${expected.toFixed(2)}. Something changed it. Read get_accounts again.` };
  }
  return { ...plan, status: 'would_update' };
}

function steps(plan: Plan): Step[] {
  const { record, proposed } = plan as Required<Plan>;
  if (record.kind === 'credit_card') {
    const { balance, available_credit, credit_limit } = proposed;
    return [{ do: 'account', kind: 'card', id: record.id, patch: { current_balance: balance, available_credit, credit_limit } }];
  }
  if (record.kind === 'bank_account') return [{ do: 'account', kind: 'account', id: record.id, patch: { balance: proposed.balance } }];
  if (record.kind === 'loan') return [{ do: 'record', table: 'loans', id: record.id, patch: { balance: proposed.balance } }];
  return [{ do: 'record', table: 'non_cash_assets', id: record.id, patch: { current_value: proposed.balance } }];
}

/** `now` is what Jarback has after this call. */
function report({ item, record, status, message, observed_at, previous, proposed }: Plan) {
  return {
    kind: item.kind,
    id: record?.id ?? item.id ?? null,
    name: record?.name ?? item.name ?? null,
    status,
    ...(previous && proposed ? { previous, proposed, now: status === 'updated' ? proposed : previous } : {}),
    observed_at,
    jarback_as_of: status === 'updated' ? observed_at : (record?.as_of ?? null),
    ...(message ? { message } : {}),
  };
}

export async function changeBalances(reader: BudgetReader, input: z.infer<typeof balanceChanges>) {
  const now = Date.now();
  const [balances, feeds, checks] = await Promise.all([loadBalances(reader), loadFeeds(reader), loadLatestChecks(reader)]);
  const records = describeAccounts(balances, feeds, checks);
  const plans = input.balances.map((item) => planBalance(records, item, now));
  const seen = new Set<AccountRecord>();
  for (const plan of plans) {
    if (!plan.record) continue;
    if (seen.has(plan.record)) Object.assign(plan, { status: 'invalid', message: `"${plan.record.name}" is listed twice. Send each balance once.` });
    seen.add(plan.record);
  }

  const wrong = plans.filter((plan) => plan.status === 'invalid' || plan.status === 'conflict');
  if (wrong.length) {
    return refuseWith(wrong.map((plan) => plan.message).join(' '), { saved: false, results: plans.map(report) });
  }
  const updates = plans.filter((plan) => plan.status === 'would_update') as Required<Plan>[];
  const stale = plans.filter((plan) => plan.status === 'stale');
  const skipped = stale.length ? ` Skipped ${plural(stale.length, 'balance')} because Jarback has a newer one.` : '';
  if (input.dry_run) {
    return {
      summary: `${updates.length ? `Would update ${plural(updates.length, 'balance')}.` : 'Nothing would change.'}${skipped} Nothing was saved.`,
      saved: false,
      dry_run: true,
      results: plans.map(report),
    };
  }

  // A balance that was already right still counts as checked, unless Jarback has seen it
  // since. Its version is held too, so it can't have changed after it was compared.
  const current = plans.filter(({ status, record, observed_at }) =>
    status === 'would_update' || (status === 'unchanged' && !(record!.as_of && Date.parse(observed_at) < Date.parse(record!.as_of)))) as Required<Plan>[];
  if (current.length) {
    const checked = current.map(({ record, proposed, observed_at, item }) => ({
      kind: record.kind, record_id: record.id, topic: 'balance', result: 'verified', observed_at, balance: proposed.balance, source: item.source ?? null,
    }));
    await saveChanges(
      reader,
      [...updates.flatMap(steps), { do: 'checks', checks: checked }],
      Object.assign({}, ...current.map(({ record }) => versions(TABLES[record.kind], [record])))
    );
  }
  for (const plan of updates) plan.status = 'updated';
  if (updates.length) {
    // It is saved. Nothing after this may make it look like it wasn't.
    await createNetWorthSnapshot().catch((error) => console.error('Snapshot after an agent change failed:', error));
    for (const { record, previous, proposed } of updates) {
      if (record.kind === 'credit_card' && previous.available_credit !== undefined && proposed.available_credit !== undefined &&
          previous.available_credit !== proposed.available_credit)
        scheduleLowBalanceCheck(reader.budgetId, record.id, previous.available_credit, proposed.available_credit, 'card');
      if (record.kind === 'bank_account') scheduleLowBalanceCheck(reader.budgetId, record.id, previous.balance, proposed.balance);
    }
  }
  return {
    summary: `${updates.length ? `Updated ${plural(updates.length, 'balance')}.` : stale.length ? 'Nothing was changed.' : 'Every balance was already that amount.'}${skipped}`,
    saved: current.length > 0,
    results: plans.map(report),
    changed: updates.map(({ record, previous, proposed }) => ({ name: record.name, kind: record.kind, before: previous.balance, after: proposed.balance })),
    available_to_save: await availableNow(),
  };
}
