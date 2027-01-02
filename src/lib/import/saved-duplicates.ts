import type { SupabaseClient } from '@supabase/supabase-js';
import {
  descriptionsMatchForDuplicate,
  getMerchantNameFromTransactionRow,
  getOriginalImportTextsFromLinks,
  normalizeAmountKey,
  normalizeComparableDescription,
  parseDateAmountDescriptionKey,
} from '@/lib/duplicate-matching';
import { chunkValues, fetchAllPages } from '@/lib/supabase/fetch-all-pages';
import { hashesLinkedToSavedCharges } from './import-hash-resolution';

export interface CheckedTransaction {
  hash: string;
  date: string;
  description: string;
  amount: number;
  merchant?: string | null;
  originalData?: unknown;
}

interface SavedTransaction {
  id: number;
  date: string;
  description: string;
  total_amount: number;
  merchantName: string | null;
  originalImportTexts: string[];
}

function normalizeDate(date: string): string {
  const trimmed = date.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed;
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
}

/**
 * Hashes of the transactions that look like ones this budget already saved: the same
 * file row, or the same date and amount with a matching description.
 *
 * `userId` also counts that person's imports from before they were kept per budget.
 */
export async function findSavedDuplicates(
  db: SupabaseClient,
  budgetId: number,
  transactions: CheckedTransaction[],
  { hashes = transactions.map((txn) => txn.hash), userId }: { hashes?: string[]; userId?: string } = {}
): Promise<Set<string>> {
  const duplicates = new Set<string>();
  if (!transactions.length) return duplicates;

  const [saved, imported] = await Promise.all([
    savedInRange(db, budgetId, transactions),
    importedBefore(db, budgetId, hashes, userId),
  ]);
  const index = byDateAndAmount(saved);
  if (imported.length) {
    const linked = await linkedImports(db, imported.map((record) => record.id));
    for (const hash of hashesLinkedToSavedCharges(imported, linked)) duplicates.add(hash);
  }

  const groups = new Map<string, CheckedTransaction[]>();
  for (const txn of transactions) {
    const key = `${normalizeDate(txn.date)}|${normalizeComparableDescription(txn.description)}|${normalizeAmountKey(txn.amount)}`;
    const group = groups.get(key);
    if (group) group.push(txn);
    else groups.set(key, [txn]);
  }
  for (const [key, group] of groups) {
    const { date, description, amount } = parseDateAmountDescriptionKey(key);
    const matches = (index.get(`${date}|${normalizeAmountKey(amount)}`) ?? []).some((saved) =>
      descriptionsMatchForDuplicate(saved, { description, merchant: group[0].merchant, originalData: group[0].originalData })
    );
    if (matches) for (const txn of group) duplicates.add(txn.hash);
  }
  return duplicates;
}

async function savedInRange(db: SupabaseClient, budgetId: number, transactions: CheckedTransaction[]): Promise<SavedTransaction[]> {
  const dates = transactions.map((txn) => normalizeDate(txn.date));
  const start = dates.reduce((a, b) => (a < b ? a : b));
  const end = dates.reduce((a, b) => (a > b ? a : b));
  const rows = await fetchAllPages(async (from, to) => {
    const { data, error } = await db
      .from('transactions')
      .select(
        'id,date,description,total_amount,merchant_groups(display_name,global_merchants(display_name)),merchant_override:global_merchants!merchant_override_id(display_name),imported_transaction_links(imported_transactions(description,merchant,metadata))'
      )
      .eq('budget_account_id', budgetId)
      // The server's client can see every budget, so hold linked records to this one.
      .eq('merchant_groups.account_id', budgetId)
      .gte('date', start)
      .lte('date', end)
      .order('id', { ascending: true })
      .range(from, to);
    if (error) throw error;
    return data || [];
  });
  return rows.map((row: any) => ({
    id: row.id,
    date: row.date,
    description: row.description,
    total_amount: row.total_amount,
    merchantName: getMerchantNameFromTransactionRow(row),
    originalImportTexts: getOriginalImportTextsFromLinks(row.imported_transaction_links),
  }));
}

async function importedBefore(db: SupabaseClient, budgetId: number, hashes: string[], userId?: string) {
  const rows: Array<{ id: number; hash: string; account_id: number | null }> = [];
  // PostgREST puts the hashes in the URL. Fifty encoded Plaid hashes take about 3.8 KB.
  const requests = chunkValues([...new Set(hashes)], 50);
  // At most three hash lookups alongside the date lookup, even on a large upload.
  for (const batch of chunkValues(requests, 3)) {
    const pages = await Promise.all(batch.map(some =>
      fetchAllPages(async (from, to) => {
        const query = db.from('imported_transactions').select('id, hash, account_id').in('hash', some);
        const { data, error } = await (userId
          ? query.eq('user_id', userId).or(`account_id.eq.${budgetId},account_id.is.null`)
          : query.eq('account_id', budgetId)
        )
          .order('id', { ascending: true })
          .range(from, to);
        if (error) throw error;
        return data || [];
      })
    ));
    for (const page of pages) rows.push(...page);
  }
  return rows;
}

async function linkedImports(db: SupabaseClient, importedIds: number[]): Promise<Set<number>> {
  const linked = new Set<number>();
  for (const some of chunkValues(importedIds, 500)) {
    const page = await fetchAllPages(async (from, to) => {
      const { data, error } = await db
        .from('imported_transaction_links')
        .select('id, imported_transaction_id')
        .in('imported_transaction_id', some)
        .order('id', { ascending: true })
        .range(from, to);
      if (error) throw error;
      return data || [];
    });
    for (const link of page) linked.add(link.imported_transaction_id);
  }
  return linked;
}

function byDateAndAmount(saved: SavedTransaction[]) {
  const index = new Map<string, SavedTransaction[]>();
  for (const row of saved) {
    const key = `${row.date}|${normalizeAmountKey(row.total_amount)}`;
    const group = index.get(key);
    if (group) group.push(row);
    else index.set(key, [row]);
  }
  return index;
}
