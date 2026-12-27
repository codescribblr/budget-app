import type { SupabaseClient } from '@supabase/supabase-js';
import type { Tag, TagWithStats } from '@/lib/types';
import { getActiveAccountId } from '@/lib/account-context';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { chunkValues } from '@/lib/supabase/fetch-all-pages';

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
      throw new Error(`One or more ${table} do not belong to the active account`);
    }
  }
}

/**
 * Get all tags for the current account
 */
export async function getTags(includeStats: boolean = false): Promise<Tag[] | TagWithStats[]> {
  const { supabase } = await getAuthenticatedUser();

  const accountId = await getActiveAccountId();
  if (!accountId) return [];

  if (includeStats) {
    return getTagsWithStats();
  }

  const { data, error } = await supabase
    .from('tags')
    .select('*')
    .eq('account_id', accountId)
    .order('name');

  if (error) throw error;
  return data || [];
}

/**
 * Get tags with statistics (transaction count, total amount, last used)
 */
export async function getTagsWithStats(): Promise<TagWithStats[]> {
  const { supabase } = await getAuthenticatedUser();

  const accountId = await getActiveAccountId();
  if (!accountId) return [];

  // Get all tags
  const { data: tags, error: tagsError } = await supabase
    .from('tags')
    .select('*')
    .eq('account_id', accountId)
    .order('name');

  if (tagsError) throw tagsError;
  if (!tags || tags.length === 0) return [];

  // Get transaction_tags for these tags
  const { data: transactionTags, error: ttError } = await supabase
    .from('transaction_tags')
    .select('tag_id, transactions!inner(id, total_amount, transaction_type, date, budget_account_id)')
    .eq('transactions.budget_account_id', accountId)
    .in('tag_id', tags.map(t => t.id));

  if (ttError) throw ttError;

  // Get transactions to calculate stats
  const { data: transactions, error: transactionsError } = await supabase
    .from('transactions')
    .select('id, total_amount, transaction_type, date')
    .eq('budget_account_id', accountId);

  if (transactionsError) throw transactionsError;

  // Build stats for each tag
  const tagsWithStats: TagWithStats[] = tags.map(tag => {
    // Find all transaction_tags for this tag
    const tagTransactionTags = transactionTags?.filter(tt => tt.tag_id === tag.id) || [];
    const transactionIds = new Set(tagTransactionTags.map(tt => (tt.transactions as any)?.id).filter(Boolean));
    
    // Calculate stats
    const tagTransactions = (transactions || []).filter(t => transactionIds.has(t.id));
    const netTotal = tagTransactions.reduce((sum, t) => {
      const multiplier = (t.transaction_type || 'expense') === 'income' ? -1 : 1;
      return sum + (Number(t.total_amount) * multiplier);
    }, 0);
    
    const lastUsed = tagTransactions.length > 0
      ? tagTransactions.reduce((latest, t) => {
          return !latest || t.date > latest ? t.date : latest;
        }, '' as string | null)
      : null;

    return {
      ...tag,
      transaction_count: tagTransactions.length,
      total_amount: netTotal,
      last_used: lastUsed,
    };
  });

  return tagsWithStats;
}

/**
 * Get total unique transactions and total amount across all tags
 * This is useful for summary statistics to avoid double-counting
 */
export async function getTotalUniqueTaggedTransactions(): Promise<number> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) return 0;

  // Get all unique transaction IDs that have at least one tag
  const { data: transactionTags, error } = await supabase
    .from('transaction_tags')
    .select('transaction_id, transactions!inner(budget_account_id)')
    .eq('transactions.budget_account_id', accountId);

  if (error) throw error;

  // Get unique transaction IDs
  const uniqueTransactionIds = new Set(
    (transactionTags || []).map(tt => tt.transaction_id).filter(Boolean)
  );

  return uniqueTransactionIds.size;
}

/**
 * Get total amount for all unique tagged transactions
 * This avoids double-counting transactions with multiple tags
 */
export async function getTotalUniqueTaggedAmount(): Promise<number> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) return 0;

  // Get all unique transactions that have at least one tag
  const { data: transactionTags, error } = await supabase
    .from('transaction_tags')
    .select('transaction_id, transactions!inner(id, total_amount, transaction_type, budget_account_id)')
    .eq('transactions.budget_account_id', accountId);

  if (error) throw error;

  // Get unique transaction IDs and their amounts
  const transactionMap = new Map<number, { total_amount: number; transaction_type: string }>();
  
  (transactionTags || []).forEach(tt => {
    const transaction = tt.transactions as any;
    if (transaction && transaction.id) {
      transactionMap.set(transaction.id, {
        total_amount: transaction.total_amount,
        transaction_type: transaction.transaction_type || 'expense',
      });
    }
  });

  // Calculate net total (income reduces, expense increases)
  let netTotal = 0;
  transactionMap.forEach(t => {
    const multiplier = t.transaction_type === 'income' ? -1 : 1;
    netTotal += Number(t.total_amount) * multiplier;
  });

  return netTotal;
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
  if (!accountId) throw new Error('No active account');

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
  if (!accountId) throw new Error('No active account');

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
  if (!accountId) throw new Error('No active account');

  // Get count of affected transactions
  const { count } = await supabase
    .from('transaction_tags')
    .select('*, tags!inner(account_id)', { count: 'exact', head: true })
    .eq('tag_id', id)
    .eq('tags.account_id', accountId);

  if (!force && count && count > 0) {
    throw new Error(`Tag is used by ${count} transactions. Use force=true to delete anyway.`);
  }

  const { error } = await supabase
    .from('tags')
    .delete()
    .eq('id', id)
    .eq('account_id', accountId);

  if (error) throw error;
  return { success: true, deleted_transactions_count: count || 0 };
}

/**
 * Merge multiple tags into one
 */
export async function mergeTags(
  sourceTagIds: number[],
  targetTagId: number
): Promise<{ success: boolean; merged_count: number }> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) throw new Error('No active account');

  // Verify all tags belong to active account
  const { data: tags } = await supabase
    .from('tags')
    .select('id')
    .in('id', [...sourceTagIds, targetTagId])
    .eq('account_id', accountId);

  if (!tags || tags.length !== sourceTagIds.length + 1) {
    throw new Error('One or more tags do not belong to the active account');
  }

  // Move all transaction_tags from source tags to target tag
  // First, get existing transaction_tags for target tag to avoid duplicates
  const { data: existingTargetTags } = await supabase
    .from('transaction_tags')
    .select('transaction_id')
    .eq('tag_id', targetTagId);

  const existingTransactionIds = new Set((existingTargetTags || []).map(tt => tt.transaction_id));

  // Get transaction_tags from source tags
  const { data: sourceTags } = await supabase
    .from('transaction_tags')
    .select('transaction_id, tag_id')
    .in('tag_id', sourceTagIds);

  // Filter out duplicates and insert
  const tagsToInsert = (sourceTags || [])
    .filter(tt => !existingTransactionIds.has(tt.transaction_id))
    .map(tt => ({
      transaction_id: tt.transaction_id,
      tag_id: targetTagId,
    }));

  let mergedCount = 0;
  if (tagsToInsert.length > 0) {
    const { data, error: insertError } = await supabase
      .from('transaction_tags')
      .upsert(tagsToInsert, { onConflict: 'transaction_id,tag_id', ignoreDuplicates: true })
      .select();

    if (insertError) throw insertError;
    mergedCount = data?.length || 0;
  }

  // Delete source tags (cascade will delete their transaction_tags)
  await supabase
    .from('tags')
    .delete()
    .in('id', sourceTagIds)
    .eq('account_id', accountId);

  return { success: true, merged_count: mergedCount };
}

/**
 * Get tags for a transaction
 */
export async function getTransactionTags(transactionId: number): Promise<Tag[]> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) return [];

  const { data, error } = await supabase
    .from('transaction_tags')
    .select('tags(*)')
    .eq('transaction_id', transactionId)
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
  if (!accountId) throw new Error('No active account');

  if (tagIds.length === 0) return [];

  await requireOwn(supabase, accountId, 'tags', tagIds);
  await requireOwn(supabase, accountId, 'transactions', [transactionId]);

  // Insert transaction_tags (ignore conflicts using upsert)
  const { error: insertError } = await supabase
    .from('transaction_tags')
    .upsert(
      tagIds.map(tagId => ({ transaction_id: transactionId, tag_id: tagId })),
      { onConflict: 'transaction_id,tag_id', ignoreDuplicates: true }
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
  if (!accountId) throw new Error('No active account');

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
 * Replace all tags on a transaction
 */
export async function setTransactionTags(transactionId: number, tagIds: number[]): Promise<Tag[]> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) throw new Error('No active account');

  await requireOwn(supabase, accountId, 'tags', tagIds);
  await requireOwn(supabase, accountId, 'transactions', [transactionId]);

  // Delete existing tags
  await supabase
    .from('transaction_tags')
    .delete()
    .eq('transaction_id', transactionId);

  // Insert new tags (use upsert to handle duplicates)
  if (tagIds.length > 0) {
    const { error: insertError } = await supabase
      .from('transaction_tags')
      .upsert(
        tagIds.map(tagId => ({ transaction_id: transactionId, tag_id: tagId })),
        { onConflict: 'transaction_id,tag_id', ignoreDuplicates: true }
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
  if (!accountId) throw new Error('No active account');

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
      onConflict: 'transaction_id,tag_id',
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
  if (!accountId) throw new Error('No active account');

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

