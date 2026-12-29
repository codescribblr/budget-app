import { guardedTransactionUpdate } from "@/lib/guarded-transaction-route";
import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getActiveAccountId } from '@/lib/account-context';
import { checkWriteAccess } from '@/lib/api-helpers';
import type { SplitInput, UpdateTransactionRequest } from '@/lib/types';
import { updateTransaction } from '@/lib/save-transaction';
import { splitsToSave } from '@/lib/split-tags';

/**
 * POST /api/transactions/bulk-update
 * Bulk update multiple transactions
 */
export async function POST(request: Request) {
  try {
    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;

    const accountId = await getActiveAccountId();
    if (!accountId) {
      return NextResponse.json({ error: 'No budget is open' }, { status: 400 });
    }

    const body = await request.json();
    const { transactionIds, updates } = body as {
      transactionIds: number[];
      updates: {
        date?: string;
        categoryId?: number | null;
        accountId?: number | null;
        creditCardId?: number | null;
        isHistorical?: boolean;
        transactionType?: 'income' | 'expense';
      };
    };

    if (!Array.isArray(transactionIds) || transactionIds.length === 0) {
      return NextResponse.json({ error: 'transactionIds is required and must be an array' }, { status: 400 });
    }

    if (!updates || Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No updates provided' }, { status: 400 });
    }

    const updatedTransactions = [];
    const errors = [];

    // Update each transaction
    for (const transactionId of transactionIds) {
      try {
        const updateData: UpdateTransactionRequest = {
          date: updates.date,
          transaction_type: updates.transactionType,
          account_id: updates.accountId,
          credit_card_id: updates.creditCardId,
        };
        // Parts with their own tags stay separate in the new envelope, so each tag keeps its amount.
        const inEnvelope = (total: number, parts: SplitInput[]): UpdateTransactionRequest => updates.categoryId === undefined
          ? updateData
          : {
              ...updateData,
              splits: updates.categoryId === null
                ? []
                : parts.some((part) => part.tag_ids?.length)
                  ? parts.map((part) => ({ ...part, category_id: updates.categoryId! }))
                  : [{ category_id: updates.categoryId, amount: total }],
            };

        if ("expectedBudgetId" in body || "expectedRevisions" in body) {
          const { supabase } = await getAuthenticatedUser();
          const { data: transaction } = await supabase
            .from('transactions')
            .select('total_amount, transaction_splits(id, category_id, amount), transaction_tags(split_id, tag_id)')
            .eq('id', transactionId)
            .eq('budget_account_id', accountId)
            .single();
          const guarded = await guardedTransactionUpdate(transactionId, {
            ...(transaction ? inEnvelope(transaction.total_amount, splitsToSave(transaction)) : updateData),
            ...(updates.isHistorical !== undefined && { is_historical: updates.isHistorical }),
            expectedBudgetId: body.expectedBudgetId, expectedRevision: body.expectedRevisions?.[transactionId] ?? null,
          });
          if (!guarded) throw new Error("Missing transaction revision");
          const result = await guarded.json();
          if (!guarded.ok) errors.push({ transactionId, error: result.error });
          else updatedTransactions.push(result);
          continue;
        }
        const updated = await updateTransaction(transactionId, (current) => inEnvelope(current.total_amount, current.transaction_splits));
        if (updated) {
          // On the classic screens this only changes the label. The money in the envelopes stays where it is.
          if (updates.isHistorical !== undefined) {
            const { supabase } = await getAuthenticatedUser();
            const { error } = await supabase
              .from('transactions')
              .update({ is_historical: updates.isHistorical })
              .eq('id', transactionId)
              .eq('budget_account_id', accountId);
            if (error) throw error;

            // Update the returned transaction
            updated.is_historical = updates.isHistorical;
          }
          updatedTransactions.push(updated);
        } else {
          errors.push({ transactionId, error: 'Transaction not found' });
        }
      } catch (error: any) {
        console.error(`Error updating transaction ${transactionId}:`, error);
        errors.push({ transactionId, error: error.message || 'Failed to update transaction' });
      }
    }

    return NextResponse.json({
      success: true,
      updated: updatedTransactions.length,
      errors: errors.length > 0 ? errors : undefined,
      transactions: updatedTransactions,
    });
  } catch (error: any) {
    console.error('Error in POST /api/transactions/bulk-update:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to bulk update transactions' },
      { status: 500 }
    );
  }
}

