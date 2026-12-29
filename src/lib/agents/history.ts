import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllPages } from '@/lib/supabase/fetch-all-pages';

/**
 * What AI apps changed in one budget, from the record the database keeps
 * (migration 179). Settings and agents both show what this returns.
 */
type Values = Record<string, unknown>;
interface ChangeRow {
  id: number;
  table_name: string;
  record_id: string | null;
  parent_id: number | null;
  record_name: string | null;
  operation: 'added' | 'changed' | 'removed';
  before: Values | null;
  after: Values | null;
  names: Record<string, string>;
}
interface ActionRow {
  id: string;
  created_at: string;
  app_name: string;
  app_host: string | null;
  approved_by: string | null;
  tool: string;
  status: AgentAction['status'];
  result: string | null;
  agent_changes: { count: number }[];
  sample: { table_name: string; record_name: string | null }[];
}

export interface FieldChange {
  field: string;
  /** Null when there was nothing there. */
  before: string | null;
  after: string | null;
}
export interface RecordChange {
  /** What kind of record it is, such as "Envelope". */
  kind: string;
  name: string;
  operation: 'added' | 'changed' | 'removed';
  fields: FieldChange[];
}
export interface AgentAction {
  id: string;
  when: string;
  app: string;
  app_site: string | null;
  approved_by: string | null;
  action: string;
  status: 'started' | 'done' | 'failed';
  result: string | null;
  /** How many saved values were touched. Zero means it changed nothing. */
  changes: number;
  /** A few of the records it changed, by name. */
  touched: string[];
  touched_more: boolean;
}

const KINDS: Record<string, string> = {
  budget_accounts: 'Budget', transactions: 'Transaction', categories: 'Envelope', category_monthly_funding: 'Monthly funding', accounts: 'Bank account',
  credit_cards: 'Credit card', loans: 'Loan', non_cash_assets: 'Asset', goals: 'Goal', income_streams: 'Income', pending_checks: 'Pending check',
  settings: 'Setting', user_feature_flags: 'Feature', queued_imports: 'Uploaded transaction', automatic_import_setups: 'Import setup',
  csv_import_templates: 'Saved column layout', merchant_groups: 'Merchant', merchant_mappings: 'Merchant match', merchant_category_rules: 'Envelope suggestion',
  tags: 'Tag', tag_rules: 'Tag rule', recurring_transactions: 'Repeating transaction', recurring_charges: 'Subscription or bill',
  account_users: 'Person', account_invitations: 'Invitation', user_backups: 'Backup',
};

const ACTIONS: Record<string, string> = {
  update_transactions: 'Changed transactions', import_transactions: 'Uploaded transactions', review_imports: 'Reviewed uploaded transactions',
  update_balances: 'Updated balances', record_account_checks: 'Recorded account checks', update_envelopes: 'Changed envelopes', create_envelopes: 'Created envelopes', move_money: 'Moved money between envelopes',
  fund_envelopes: 'Funded envelopes', update_income: 'Changed income', create_goal: 'Created a goal', update_goals: 'Changed goals',
};

const LINKS: Record<string, string> = {
  category_id: 'categories', linked_category_id: 'categories', funding_category_id: 'categories', suggested_category_id: 'categories',
  account_id: 'accounts', target_account_id: 'accounts', linked_account_id: 'accounts',
  credit_card_id: 'credit_cards', target_credit_card_id: 'credit_cards', linked_credit_card_id: 'credit_cards',
  linked_loan_id: 'loans', linked_non_cash_asset_id: 'non_cash_assets', linked_goal_id: 'goals', tag_id: 'tags',
};
const LABELS: Record<string, string> = {
  current_balance: 'Balance', monthly_amount: 'Monthly budget', annual_target: 'Yearly budget', target_balance: 'Balance to keep', monthly_target: 'Monthly target',
  category_type: 'Type', is_archived: 'Archived', is_goal: 'Used by a goal', current_value: 'Value', total_amount: 'Amount', transaction_type: 'Money in or out',
  transaction_date: 'Date', is_historical: 'Leaves envelopes alone', account_id: 'Bank account', target_account_id: 'Bank account', linked_account_id: 'Bank account',
  credit_card_id: 'Credit card', target_credit_card_id: 'Credit card', linked_credit_card_id: 'Credit card', category_id: 'Envelope', linked_category_id: 'Envelope',
  funding_category_id: 'Payment envelope', suggested_category_id: 'Suggested envelope', linked_loan_id: 'Loan', linked_non_cash_asset_id: 'Asset', linked_goal_id: 'Goal',
  annual_income: 'Yearly income', tax_rate: 'Taxes', pay_frequency: 'Paid', include_extra_paychecks: 'Counts extra paychecks', pre_tax_deduction_items: 'Deductions before tax',
  include_in_budget: 'Counted in the budget', include_in_totals: 'Counted in totals', funded_amount: 'Funded', target_amount: 'Target', display_name: 'Name',
};
const MONEY = new Set([
  'amount', 'total_amount', 'balance', 'current_balance', 'monthly_amount', 'monthly_target', 'annual_target', 'target_balance', 'available_credit', 'credit_limit',
  'statement_balance', 'carried_debt_balance', 'current_value', 'starting_balance', 'minimum_payment', 'annual_income', 'target_amount', 'monthly_contribution',
  'funded_amount', 'expected_amount',
]);
/** Kept in the record, but they say nothing a person can use. */
const HIDDEN = new Set([
  'id', 'created_at', 'hash', 'source_fetched_at', 'source_batch_id', 'import_setup_id', 'creation_key', 'csv_fingerprint', 'csv_mapping_template_id', 'csv_mapping_name',
  'merchant_group_id', 'merchant_override_id', 'global_merchant_id', 'imported_transaction_id', 'reviewed_by', 'reviewed_at', 'imported_at', 'category_review',
  'duplicate_review_exclusions', 'automatic_import_origin_batch', 'transaction_id', 'suggested_merchant', 'created_by', 'sort_order', 'source_config',
]);

const dollars = (value: unknown) => Number(value).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function show(field: string, value: unknown, names: Record<string, string>): string | null {
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) return null;
  if (LINKS[field]) return names[`${LINKS[field]}:${value}`] ?? `No longer available (${value})`;
  if (MONEY.has(field)) return dollars(value);
  if (field === 'tax_rate') return `${Number((Number(value) * 100).toPrecision(12))}%`;
  if (field === 'pre_tax_deduction_items') {
    const items = (typeof value === 'string' ? JSON.parse(value) : value) as { name: string; type: string; value: number }[];
    return items.map((item) => `${item.name}: ${item.type === 'percentage' ? `${item.value}%` : dollars(item.value)}`).join(', ') || null;
  }
  if (field === 'category_type') return ({ monthly_expense: 'Monthly', accumulation: 'Yearly', target_balance: 'Fill up to an amount' } as Record<string, string>)[String(value)] ?? String(value);
  if (field === 'transaction_type') return value === 'income' ? 'Money in' : 'Money out';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}
const label = (field: string) => LABELS[field] ?? (field[0].toUpperCase() + field.slice(1)).replaceAll('_', ' ');

const BEHIND_THE_SCENES = ['merchant_groups', 'merchant_mappings', 'automatic_import_setups', 'category_monthly_funding'];
/** Transactions first, because the envelopes they moved between change along with them. */
const importance = (table: string) => (table.startsWith('transaction') ? 0 : BEHIND_THE_SCENES.includes(table) ? 2 : 1);

/** For the owner's eyes. An agent is told these changed, but not what they say. */
const PRIVATE = new Set(['notes', 'address', 'vin']);

/** One line for each record, with its values before the action and after it. */
export function describeChanges(rows: ChangeRow[], { forAgent = false } = {}): RecordChange[] {
  interface Group { table: string; name: string | null; own: ChangeRow[]; parts: ChangeRow[] }
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const part = row.parent_id !== null;
    const table = part ? 'transactions' : row.table_name;
    const key = `${table}:${part ? row.parent_id : row.record_id}`;
    const group = groups.get(key) ?? { table, name: null, own: [], parts: [] };
    (part ? group.parts : group.own).push(row);
    // The last name it had, so a renamed record is easy to find. A part of a transaction
    // that is gone only knows its envelope's name.
    if (!part || !group.own.length) group.name = row.record_name ?? group.name;
    groups.set(key, group);
  }

  return [...groups.values()].sort((a, b) => importance(a.table) - importance(b.table)).flatMap(({ table, name, own, parts }) => {
    const names: Record<string, string> = Object.assign({}, ...own.map((row) => row.names), ...parts.map((row) => row.names));
    const added = own[0]?.operation === 'added';
    const removed = own.at(-1)?.operation === 'removed';
    if (added && removed) return [];
    // A record can change many times in one action. What counts is where it started and ended.
    const before: Values = {};
    const after: Values = {};
    for (const row of own) {
      for (const [field, value] of Object.entries(row.before ?? {})) if (!(field in before) && !(field in after)) before[field] = value;
      Object.assign(after, row.after ?? {});
    }
    const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter((field) => !HIDDEN.has(field) && !(field === 'name' && (added || removed)) && (added || removed || !same(before[field], after[field])))
      .map((field) => ({ field, before: added ? null : show(field, before[field], names), after: removed ? null : show(field, after[field], names) }))
      .filter((change) => change.before !== change.after)
      .map(({ field, ...values }) => {
        const hide = (value: string | null) => (value !== null && forAgent && PRIVATE.has(field) ? 'Private' : value);
        return { field: label(field), before: hide(values.before), after: hide(values.after) };
      });

    for (const [source, link, title] of [['transaction_splits', 'category_id', 'Envelope'], ['transaction_tags', 'tag_id', 'Tags']] as const) {
      const list = (side: 'before' | 'after') => {
        const items = parts.filter((row) => row.table_name === source && row[side]?.[link] !== undefined).map((row) => row[side]!);
        const text = items.map((item) => `${show(link, item[link], names)}${source === 'transaction_splits' && items.length > 1 ? ` ${dollars(item.amount)}` : ''}`);
        // A tag on two parts is two rows. It is one tag to the reader.
        return (source === 'transaction_tags' ? [...new Set(text)] : text).sort().join(', ') || null;
      };
      const [was, is] = [list('before'), list('after')];
      if (was !== is) fields.push({ field: title, before: was, after: is });
    }
    if (!fields.length && !added && !removed) return [];
    return [{ kind: KINDS[table] ?? label(table), name: name ?? 'No name', operation: added ? 'added' : removed ? 'removed' : 'changed', fields } satisfies RecordChange];
  });
}

const SAMPLE = 60;

function touchedBy({ sample, agent_changes: [all] }: ActionRow) {
  const names = [...new Set([...sample].sort((a, b) => importance(a.table_name) - importance(b.table_name)).flatMap((row) => row.record_name ?? []))];
  return { touched: names.slice(0, 3), touched_more: names.length > 3 || (all?.count ?? 0) > SAMPLE };
}

export async function readActions(
  db: SupabaseClient,
  budgetId: number,
  { limit, offset = 0, connection, search, attempts, viewer }: {
    limit: number;
    offset?: number;
    connection?: string;
    /** Only actions that changed something with this in its name. */
    search?: string;
    /** Also the ones that changed nothing. */
    attempts?: boolean;
    viewer?: string;
  }
): Promise<{ actions: AgentAction[]; more: boolean }> {
  const text = search?.trim().replace(/[%_\\]/g, '\\$&');
  let query = db
    .from('agent_actions')
    .select(`id,created_at,app_name,app_host,approved_by,tool,status,result,agent_changes(count),sample:agent_changes(table_name,record_name)${text || !attempts ? ',found:agent_changes!inner(id)' : ''}` as 'id')
    .eq('budget_account_id', budgetId)
    .order('id', { referencedTable: 'sample', ascending: true })
    .limit(SAMPLE, { referencedTable: 'sample' });
  if (connection) query = query.eq('api_key_id', connection);
  if (text || !attempts) query = query.limit(1, { referencedTable: 'found' });
  if (text) query = query.ilike('found.record_name', `%${text}%`);
  const { data: rows, error } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(offset, offset + limit);
  if (error) throw error;
  const data = rows as unknown as ActionRow[];
  return {
    more: data.length > limit,
    actions: data.slice(0, limit).map((row) => ({
      id: row.id,
      when: row.created_at,
      app: row.app_name,
      app_site: row.app_host,
      approved_by: row.approved_by === null ? null : row.approved_by === viewer ? 'you' : 'someone else',
      action: ACTIONS[row.tool] ?? row.tool,
      status: row.status,
      result: row.result,
      changes: row.agent_changes[0]?.count ?? 0,
      ...touchedBy(row),
    })),
  };
}

/** The apps and keys that have done something here, with the ones no longer connected. */
export async function readApps(db: SupabaseClient, budgetId: number): Promise<{ id: string; name: string; site: string | null }[]> {
  const { data, error } = await db
    .from('api_keys')
    .select('id,name,agent_host,agent_actions!inner(id)')
    .eq('agent_actions.budget_account_id', budgetId)
    .limit(1, { referencedTable: 'agent_actions' })
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return data.map((row) => ({ id: row.id, name: row.name, site: row.agent_host }));
}

/** Everything one action changed, and what the app sent. Null when this budget has no such action. */
export async function readActionChanges(
  db: SupabaseClient,
  budgetId: number,
  id: string,
  options?: { forAgent?: boolean }
): Promise<{ changes: RecordChange[]; request: unknown } | null> {
  const owned = await db.from('agent_actions').select('request').eq('budget_account_id', budgetId).eq('id', id).maybeSingle();
  if (owned.error) throw owned.error;
  if (!owned.data) return null;
  const rows = await fetchAllPages(async (from, to) => {
    const { data, error } = await db
      .from('agent_changes')
      .select('id,table_name,record_id,parent_id,record_name,operation,before,after,names')
      .eq('action_id', id)
      .order('id', { ascending: true })
      .range(from, to);
    if (error) throw error;
    return data as ChangeRow[];
  });
  return { changes: describeChanges(rows, options), request: owned.data.request };
}
