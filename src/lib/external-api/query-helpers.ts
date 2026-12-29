import { createServiceRoleClient } from '@/lib/supabase/server';
import { chunkValues } from '@/lib/supabase/fetch-all-pages';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ExternalApiContext } from './types';

export class ExternalApiValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExternalApiValidationError';
  }
}

export class ExternalApiNotFoundError extends Error {
  constructor(message = 'Resource not found') {
    super(message);
    this.name = 'ExternalApiNotFoundError';
  }
}

export function getExternalDb(): SupabaseClient {
  return createServiceRoleClient();
}

/** Columns a caller can set that point at another record, and the table each one points to. */
const LINKS: Record<string, string> = {
  linked_account_id: 'accounts',
  target_account_id: 'accounts',
  category_id: 'categories',
  linked_category_id: 'categories',
  funding_category_id: 'categories',
  suggested_category_id: 'categories',
  credit_card_id: 'credit_cards',
  linked_credit_card_id: 'credit_cards',
  target_credit_card_id: 'credit_cards',
  linked_loan_id: 'loans',
  linked_non_cash_asset_id: 'non_cash_assets',
  linked_goal_id: 'goals',
  merchant_group_id: 'merchant_groups',
  tag_id: 'tags',
};

/** On transactions and recurring transactions, `account_id` is the bank account and not the budget. */
export const BANK_ROW_LINKS = { ...LINKS, account_id: 'accounts' };

/**
 * Refuses records from another budget. API keys use the server's client, which
 * can reach every budget.
 */
export async function requireOwnIds(budgetId: number, table: string, ids: unknown[], name: string) {
  const wanted = [...new Set(ids.filter((id) => id != null).map(Number))];
  if (!wanted.length) return;
  const budgetColumn = table === 'transactions' ? 'budget_account_id' : 'account_id';
  for (const chunk of chunkValues(wanted, 200)) {
    const { data, error } = await getExternalDb()
      .from(table)
      .select('id')
      .eq(budgetColumn, budgetId)
      .in('id', chunk.filter(Number.isSafeInteger));
    if (error) throw error;
    if (data.length !== chunk.length) {
      throw new ExternalApiValidationError(`${name} does not belong to this budget`);
    }
  }
}

export async function requireOwnLinks(budgetId: number, values: object, links = LINKS) {
  const linked = Object.entries(values).filter(([column]) => Object.hasOwn(links, column));
  await Promise.all(linked.map(([column, id]) => requireOwnIds(budgetId, links[column], [id], column)));
}

/** The same check for rows a caller sends along when it approves an import. */
export async function requireOwnImportRows(budgetId: number, rows: any[]) {
  const splits = rows.flatMap((row) => row.splits ?? []);
  await Promise.all([
    requireOwnIds(budgetId, 'categories', splits.map((split) => split.categoryId), 'categoryId'),
    requireOwnIds(budgetId, 'accounts', rows.map((row) => row.account_id), 'account_id'),
    requireOwnIds(budgetId, 'credit_cards', rows.map((row) => row.credit_card_id), 'credit_card_id'),
    requireOwnIds(budgetId, 'tags', [...rows, ...splits].flatMap((row) => row.tag_ids ?? []), 'tag_ids'),
  ]);
}

export function parseIdParam(value: string, label = 'ID'): number {
  const id = parseInt(value, 10);
  if (Number.isNaN(id)) {
    throw new ExternalApiValidationError(`Invalid ${label}`);
  }
  return id;
}

export function parsePagination(searchParams: URLSearchParams) {
  const page = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10) || 1);
  const pageSize = Math.min(
    200,
    Math.max(1, parseInt(searchParams.get('pageSize') ?? '50', 10) || 50)
  );
  return { page, pageSize, from: (page - 1) * pageSize, to: (page - 1) * pageSize + pageSize - 1 };
}

export async function listByAccountId(
  table: string,
  accountColumn: string,
  accountId: number,
  options?: {
    orderBy?: string;
    ascending?: boolean;
    select?: string;
    filters?: Record<string, string | number | boolean | null>;
  }
) {
  const supabase = getExternalDb();
  let query = supabase
    .from(table)
    .select(options?.select ?? '*')
    .eq(accountColumn, accountId);

  if (options?.filters) {
    for (const [key, value] of Object.entries(options.filters)) {
      if (value === null) {
        query = query.is(key, null);
      } else {
        query = query.eq(key, value);
      }
    }
  }

  if (options?.orderBy) {
    query = query.order(options.orderBy, { ascending: options.ascending ?? true });
  }

  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

export async function getByAccountId(
  table: string,
  accountColumn: string,
  accountId: number,
  id: number,
  idColumn = 'id'
) {
  const supabase = getExternalDb();
  const { data, error } = await supabase
    .from(table)
    .select('*')
    .eq(idColumn, id)
    .eq(accountColumn, accountId)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new ExternalApiNotFoundError();
  return data;
}

export async function deleteByAccountId(
  table: string,
  accountColumn: string,
  accountId: number,
  id: number,
  idColumn = 'id'
) {
  await getByAccountId(table, accountColumn, accountId, id, idColumn);
  const supabase = getExternalDb();
  const { error } = await supabase.from(table).delete().eq(idColumn, id).eq(accountColumn, accountId);
  if (error) throw error;
}

export function accountScope(context: ExternalApiContext) {
  return {
    accountId: context.budgetAccountId,
    userId: context.createdBy,
  };
}
