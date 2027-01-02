import type { SupabaseClient } from '@supabase/supabase-js';
import type { Tag, TagWithStats } from '@/lib/types';
import { getActiveAccountId } from '@/lib/account-context';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { cents } from '@/lib/new-look';
import { allTags, linkIds, matchedAmount, placeTags, taggedAmount } from '@/lib/split-tags';
import { chunkValues, fetchAllPages } from '@/lib/supabase/fetch-all-pages';
import { createServiceRoleClient } from '@/lib/supabase/server';

/** A transaction has a tag once as a whole, and once on each of its parts. */
const ONCE = 'transaction_id,tag_id,split_id';

const BUDGET_COLUMN = { tags: 'account_id', transactions: 'budget_account_id' };

/**
 * Refuses tags or transactions from another budget. The database does this for
 * signed-in people, but not for the server's client that API keys use.
 */
async function requireOwn(
  supabase: SupabaseClient,
  accountId: number,
  table: keyof typeof BUDGET_COLUMN,
  ids: number[]
): Promise<void> {
  for (const chunk of chunkValues([...new Set(ids)], 200)) {
    const { data, error } = await supabase
      .from(table)
      .select('id')
      .in('id', chunk)
      .eq(BUDGET_COLUMN[table], accountId);

    if (error) throw error;
    if (data.length !== chunk.length) {
      throw new Error(`One or more ${table} do not belong to this budget`);
    }
  }
}

type Tagged = { tag_ids?: number[] | null };
type Review = { patch: Tagged & { splits?: Tagged[] } };

/**
 * Trades tags for another one in transactions that are waiting to be imported, or takes them
 * out. An import refuses a transaction whose tag is gone. Only the server may change a saved
 * review (migration 151), so the caller checks that the person can edit this budget.
 */
async function replaceWaitingTags(accountId: number, old: number[], replacement?: number): Promise<void> {
  const db = createServiceRoleClient();
  const hasOld = ({ tag_ids }: Tagged) => !!tag_ids?.some((id) => old.includes(id));
  const replaced = <T extends Tagged>(row: T): T =>
    hasOld(row) ? { ...row, tag_ids: [...new Set(row.tag_ids!.flatMap((id) => (!old.includes(id) ? [id] : replacement ? [replacement] : [])))] } : row;

  // Somebody can save a review in between, so look again until none are left.
  for (let attempt = 0; attempt < 3; attempt++) {
    const rows = await fetchAllPages(async (from, to) => {
      const { data, error } = await db
        .from('queued_imports')
        .select('id, revision, tag_ids, category_review')
        .eq('account_id', accountId)
        .in('status', ['pending', 'reviewing', 'approved'])
        .order('id')
        .range(from, to);
      if (error) throw error;
      return data as (Tagged & { id: number; revision: string; category_review?: Review | null })[];
    });
    const waiting = rows.filter((row) => [row, row.category_review?.patch ?? {}, ...(row.category_review?.patch.splits ?? [])].some(hasOld));
    if (!waiting.length) return;
    for (const { id, revision, tag_ids, category_review: review } of waiting) {
      const patch = review && replaced(review.patch);
      const { error } = await db
        .from('queued_imports')
        .update({
          tag_ids: replaced({ tag_ids }).tag_ids,
          category_review: patch ? { ...review, patch: { ...patch, ...(patch.splits && { splits: patch.splits.map(replaced) }) } } : review,
        })
        .eq('id', id)
        .eq('account_id', accountId)
        .eq('revision', revision);
      if (error) throw error;
    }
  }
  throw new Error('An import with this tag is being reviewed. Try again in a moment.');
}

/**
 * Get all tags for the current account
 */
export async function getTags(): Promise<Tag[]> {
  const { supabase } = await getAuthenticatedUser();

  const accountId = await getActiveAccountId();
  if (!accountId) return [];

  const { data, error } = await supabase
    .from('tags')
    .select('*')
    .eq('account_id', accountId)
    .order('name');

  if (error) throw error;
  return data || [];
}

/**
 * Every tag with how often and for how much it is used, and the same for all tags
 * together. A tag on part of a split transaction only counts that part. Income
 * takes away from the amount.
 */
export async function getTagsWithStats(): Promise<{
  tags: TagWithStats[];
  total_unique_transactions: number;
  total_unique_amount: number;
}> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) return { tags: [], total_unique_transactions: 0, total_unique_amount: 0 };

  const [tags, rows] = await Promise.all([
    getTags(),
    fetchAllPages(async (from, to) => {
      const { data, error } = await supabase
        .from('transactions')
        .select('id, date, total_amount, transaction_type, transaction_splits(id, category_id, amount), transaction_tags!inner(split_id, tag_id)')
        .eq('budget_account_id', accountId)
        .order('id')
        .range(from, to);
      if (error) throw error;
      return data;
    }),
  ]);

  // Visit each tagged transaction once. A tag spanning several parts still
  // counts once, and the overall total counts overlapping tags only once.
  const totals = new Map<number, { count: number; cents: number; last: string }>();
  let uniqueCents = 0;
  for (const row of rows) {
    const sign = row.transaction_type === 'income' ? -1 : 1;
    const transaction = {
      total_amount: Number(row.total_amount),
      ...placeTags(linkIds(row.transaction_tags), row.transaction_splits as { id: number; category_id: number; amount: number }[]),
    };
    uniqueCents += cents(sign * taggedAmount(transaction));
    for (const { id } of allTags(transaction)) {
      const stats = totals.get(id) ?? { count: 0, cents: 0, last: row.date };
      stats.count++;
      stats.cents += cents(sign * matchedAmount(transaction, { tags: [id] }));
      if (row.date > stats.last) stats.last = row.date;
      totals.set(id, stats);
    }
  }
  return {
    tags: tags.map(tag => {
      const stats = totals.get(tag.id);
      return {
        ...tag,
        transaction_count: stats?.count ?? 0,
        total_amount: (stats?.cents ?? 0) / 100,
        last_used: stats?.last ?? null,
      };
    }),
    total_unique_transactions: rows.length,
    total_unique_amount: uniqueCents / 100,
  };
}

/**
 * Get tag by ID
 */
export async function getTagById(id: number): Promise<Tag | null> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) return null;

  const { data, error } = await supabase
    .from('tags')
    .select('*')
    .eq('id', id)
    .eq('account_id', accountId)
    .single();

  if (error) return null;
  return data;
}

/**
 * Create a new tag
 */
export async function createTag(data: { name: string; color?: string; description?: string }): Promise<Tag> {
  const { supabase, user } = await getAuthenticatedUser();

  const accountId = await getActiveAccountId();
  if (!accountId) throw new Error('No budget is open');

  // Automatically lowercase tag names to prevent duplicates
  const lowercasedName = data.name.trim().toLowerCase();

  const { data: tag, error } = await supabase
    .from('tags')
    .insert({
      user_id: user.id,
      account_id: accountId,
      name: lowercasedName,
      color: data.color || null,
      description: data.description?.trim() || null,
    })
    .select()
    .single();

  if (error) throw error;
  return tag;
}

/**
 * Update a tag
 */
export async function updateTag(
  id: number,
  data: Partial<Pick<Tag, 'name' | 'color' | 'description'>>
): Promise<Tag> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) throw new Error('No budget is open');

  const updateData: any = {};
  // Automatically lowercase tag names to prevent duplicates
  if (data.name !== undefined) updateData.name = data.name.trim().toLowerCase();
  if (data.color !== undefined) updateData.color = data.color || null;
  if (data.description !== undefined) updateData.description = data.description?.trim() || null;
  updateData.updated_at = new Date().toISOString();

  const { data: tag, error } = await supabase
    .from('tags')
    .update(updateData)
    .eq('id', id)
    .eq('account_id', accountId)
    .select()
    .single();

  if (error) throw error;
  return tag;
}

/**
 * Delete a tag
 */
export async function deleteTag(
  id: number,
  force: boolean = false
): Promise<{ success: boolean; deleted_transactions_count?: number }> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) throw new Error('No budget is open');

  // Get count of affected transactions. A tag can be on several parts of one.
  const { count } = await supabase
    .from('transactions')
    .select('id, transaction_tags!inner(tag_id)', { count: 'exact', head: true })
    .eq('transaction_tags.tag_id', id)
    .eq('budget_account_id', accountId);

  if (!force && count && count > 0) {
    throw new Error(`Tag is used by ${count} transactions. Use force=true to delete anyway.`);
  }

  await replaceWaitingTags(accountId, [id]);

  const { error } = await supabase
    .from('tags')
    .delete()
    .eq('id', id)
    .eq('account_id', accountId);

  if (error) throw error;
  return { success: true, deleted_transactions_count: count || 0 };
}

/**
 * Merge multiple tags into one. The old ones are deleted last, so when it stops halfway,
 * merging again finishes it.
 */
export async function mergeTags(
  sourceTagIds: number[],
  targetTagId: number
): Promise<{ success: boolean; merged_count: number }> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) throw new Error('No budget is open');

  // Verify all tags belong to active account
  const { data: tags } = await supabase
    .from('tags')
    .select('id')
    .in('id', [...sourceTagIds, targetTagId])
    .eq('account_id', accountId);

  if (!tags || tags.length !== sourceTagIds.length + 1) {
    throw new Error('One or more tags do not belong to this budget');
  }

  // Put the target tag everywhere a source tag is, whole transactions and parts alike
  const links = await fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from('transaction_tags')
      .select('transaction_id, split_id')
      .in('tag_id', sourceTagIds)
      .order('id')
      .range(from, to);
    if (error) throw error;
    return data;
  });
  const places = [...new Map(links.map((link) => [`${link.transaction_id}:${link.split_id}`, link])).values()];

  let mergedCount = 0;
  for (const chunk of chunkValues(places, 500)) {
    const { data, error: insertError } = await supabase
      .from('transaction_tags')
      .upsert(chunk.map((place) => ({ ...place, tag_id: targetTagId })), { onConflict: ONCE, ignoreDuplicates: true })
      .select();

    if (insertError) throw insertError;
    mergedCount += data?.length || 0;
  }

  // A tag on the whole transaction already covers its parts
  const whole = places.filter((place) => place.split_id === null).map((place) => place.transaction_id);
  const parts = places.filter((place) => place.split_id !== null).map((place) => place.transaction_id);
  for (const chunk of chunkValues([...new Set(parts)], 200)) {
    const { data, error } = await supabase.from('transaction_tags').select('transaction_id').eq('tag_id', targetTagId).is('split_id', null).in('transaction_id', chunk);
    if (error) throw error;
    whole.push(...data.map((link) => link.transaction_id));
  }
  for (const chunk of chunkValues([...new Set(whole)], 200)) {
    const { error } = await supabase.from('transaction_tags').delete().eq('tag_id', targetTagId).not('split_id', 'is', null).in('transaction_id', chunk);
    if (error) throw error;
  }

  // Their rules add the remaining tag from now on
  const { error: ruleError } = await supabase
    .from('tag_rules')
    .update({ tag_id: targetTagId, updated_at: new Date().toISOString() })
    .in('tag_id', sourceTagIds)
    .eq('account_id', accountId);
  if (ruleError) throw ruleError;

  await replaceWaitingTags(accountId, sourceTagIds, targetTagId);

  // Delete source tags (cascade will delete their transaction_tags)
  const { error: deleteError } = await supabase
    .from('tags')
    .delete()
    .in('id', sourceTagIds)
    .eq('account_id', accountId);
  if (deleteError) throw deleteError;

  return { success: true, merged_count: mergedCount };
}

/**
 * Get the tags on a whole transaction, without those on one of its parts
 */
export async function getTransactionTags(transactionId: number): Promise<Tag[]> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) return [];

  const { data, error } = await supabase
    .from('transaction_tags')
    .select('tags(*)')
    .eq('transaction_id', transactionId)
    .is('split_id', null)
    .eq('tags.account_id', accountId);

  if (error) throw error;
  return (data || []).map((tt: any) => tt.tags).filter(Boolean);
}

/**
 * Add tags to a transaction
 */
export async function addTagsToTransaction(transactionId: number, tagIds: number[]): Promise<Tag[]> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) throw new Error('No budget is open');

  if (tagIds.length === 0) return [];

  await requireOwn(supabase, accountId, 'tags', tagIds);
  await requireOwn(supabase, accountId, 'transactions', [transactionId]);

  // Insert transaction_tags (ignore conflicts using upsert)
  const { error: insertError } = await supabase
    .from('transaction_tags')
    .upsert(
      tagIds.map(tagId => ({ transaction_id: transactionId, tag_id: tagId })),
      { onConflict: ONCE, ignoreDuplicates: true }
    );

  if (insertError) throw insertError;

  return getTransactionTags(transactionId);
}

/**
 * Remove tag from transaction
 */
export async function removeTagFromTransaction(transactionId: number, tagId: number): Promise<boolean> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) throw new Error('No budget is open');

  await requireOwn(supabase, accountId, 'transactions', [transactionId]);

  const { error } = await supabase
    .from('transaction_tags')
    .delete()
    .eq('transaction_id', transactionId)
    .eq('tag_id', tagId);

  if (error) throw error;
  return true;
}

/**
 * Replace the tags on a whole transaction. Those on one of its parts stay.
 */
export async function setTransactionTags(transactionId: number, tagIds: number[]): Promise<Tag[]> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) throw new Error('No budget is open');

  await requireOwn(supabase, accountId, 'tags', tagIds);
  await requireOwn(supabase, accountId, 'transactions', [transactionId]);

  // Delete existing tags
  await supabase
    .from('transaction_tags')
    .delete()
    .eq('transaction_id', transactionId)
    .is('split_id', null);

  // Insert new tags (use upsert to handle duplicates)
  if (tagIds.length > 0) {
    const { error: insertError } = await supabase
      .from('transaction_tags')
      .upsert(
        tagIds.map(tagId => ({ transaction_id: transactionId, tag_id: tagId })),
        { onConflict: ONCE, ignoreDuplicates: true }
      );

    if (insertError) throw insertError;
  }

  return getTransactionTags(transactionId);
}

/**
 * Bulk assign tags to multiple transactions
 */
export async function bulkAssignTags(transactionIds: number[], tagIds: number[]): Promise<number> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) throw new Error('No budget is open');

  if (tagIds.length === 0 || transactionIds.length === 0) return 0;

  await requireOwn(supabase, accountId, 'tags', tagIds);
  await requireOwn(supabase, accountId, 'transactions', transactionIds);

  // Insert all combinations (ignore conflicts)
  const inserts = transactionIds.flatMap(txId =>
    tagIds.map(tagId => ({ transaction_id: txId, tag_id: tagId }))
  );

  // Use upsert with ignoreDuplicates to handle cases where tags already exist
  const { data, error } = await supabase
    .from('transaction_tags')
    .upsert(inserts, { 
      onConflict: ONCE,
      ignoreDuplicates: true 
    })
    .select();

  if (error) {
    throw error;
  }

  // Return the number of tag-transaction relationships that were successfully created
  // This represents the number of tags assigned (not transactions)
  return data?.length || 0;
}

/**
 * Bulk remove tags from multiple transactions
 */
export async function bulkRemoveTags(transactionIds: number[], tagIds: number[]): Promise<number> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) throw new Error('No budget is open');

  await requireOwn(supabase, accountId, 'transactions', transactionIds);
  await requireOwn(supabase, accountId, 'tags', tagIds);

  const { count } = await supabase
    .from('transaction_tags')
    .delete()
    .in('transaction_id', transactionIds)
    .in('tag_id', tagIds)
    .select();

  return count || 0;
}

/**
 * Search tags by name
 */
export async function searchTags(query: string): Promise<Tag[]> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) return [];

  const { data, error } = await supabase
    .from('tags')
    .select('*')
    .eq('account_id', accountId)
    .ilike('name', `%${query}%`)
    .order('name')
    .limit(20);

  if (error) throw error;
  return data || [];
}

