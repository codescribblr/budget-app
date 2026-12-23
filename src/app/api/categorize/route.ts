import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getActiveAccountId } from '@/lib/account-context';
import { checkWriteAccess } from '@/lib/api-helpers';
import { categoryContext } from '@/lib/import/categorization-server';
import { checkImportBudget } from '@/lib/import/request-budget';
import { getSmartCategorySuggestion } from '@/lib/smart-categorizer-supabase';
import { getAllCategories, getAuthenticatedUser } from '@/lib/supabase-queries';

// Older clients and unassigned transactions only send a merchant string.
const lookup = z.object({
  merchant: z.string(),
  description: z.string(),
  transaction_type: z.enum(['income', 'expense']),
  target_account_id: z.number().int().positive().nullable(),
  target_credit_card_id: z.number().int().positive().nullable(),
}).refine(row => (row.target_account_id === null) !== (row.target_credit_card_id === null));
const requestSchema = z.object({
  merchants: z.array(z.union([z.string(), lookup])),
  expectedBudgetId: z.number().int().positive().optional(),
  batchId: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    const parsed = requestSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Check the merchants and accounts.' }, { status: 400 });
    }
    const { merchants, expectedBudgetId, batchId } = parsed.data;
    const changed = await checkImportBudget(expectedBudgetId);
    if (changed) return changed;
    const names = merchants.map(entry => typeof entry === 'string' ? entry : entry.merchant);
    const targets = merchants.flatMap((row, index) => typeof row === 'string' ? [] : [{ row, index }]);
    const matches = new Map<number, number>();
    if (targets.length) {
      const denied = await checkWriteAccess();
      if (denied) return denied;
      const budgetId = await getActiveAccountId();
      if (!budgetId) {
        return NextResponse.json({ error: 'The active budget changed. Reload this batch.' }, { status: 409 });
      }
      const { supabase } = await getAuthenticatedUser();
      for (let offset = 0; offset < targets.length; offset += 100) {
        const chunk = targets.slice(offset, offset + 100);
        const { suggestions } = await categoryContext(supabase, budgetId, chunk.map(t => t.row));
        suggestions.forEach((suggestion, i) => {
          if (suggestion.history.scope === 'account' && suggestion.categoryId) {
            matches.set(chunk[i].index, suggestion.categoryId);
          }
        });
      }
    }

    // Preserve classic learned rules and keywords when there is no account match.
    const missing = [...new Set(names.filter((_, i) => !matches.has(i)))];
    const fallback = new Map<string, Awaited<ReturnType<typeof getSmartCategorySuggestion>>>();
    if (missing.length) {
      const categories = await getAllCategories(true);
      for (let offset = 0; offset < missing.length; offset += 20) {
        await Promise.all(missing.slice(offset, offset + 20).map(async merchant => {
          fallback.set(merchant, await getSmartCategorySuggestion(merchant, categories));
        }));
      }
    }
    const suggestions = names.map((merchant, i) => {
      const categoryId = matches.get(i);
      return categoryId ? { merchant, categoryId, source: 'history' } : { merchant, ...fallback.get(merchant) };
    });

    // Mark categorization task as complete if batchId provided
    if (batchId) {
      try {
        const { markTaskCompleteForBatchServer } = await import('@/lib/processing-tasks-server');
        await markTaskCompleteForBatchServer(batchId, 'categorization');
      } catch (error) {
        // Log but don't fail - task tracking is not critical
        console.warn('Failed to mark categorization complete:', error);
      }
    }

    return NextResponse.json({ suggestions });
  } catch (error: any) {
    console.error('Error getting category suggestions:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json(
      { error: 'Failed to get suggestions' },
      { status: 500 }
    );
  }
}

