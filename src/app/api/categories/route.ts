import { NextRequest, NextResponse } from 'next/server';
import { getAllCategories, createCategory } from '@/lib/supabase-queries';
import { getActiveAccountId } from '@/lib/account-context';
import { checkWriteAccess } from '@/lib/api-helpers';
import type { CreateCategoryRequest } from '@/lib/types';

export async function GET(request: NextRequest) {
  try {
    // excludeGoals=true omits envelope goal categories (e.g. smart categorization, tag rules)
    const excludeGoals = request.nextUrl.searchParams.get('excludeGoals') === 'true';
    const includeArchivedParam = request.nextUrl.searchParams.get('includeArchived');
    const includeArchived =
      includeArchivedParam === 'all' || includeArchivedParam === 'only' || includeArchivedParam === 'none'
        ? includeArchivedParam
        : 'none';

    const categories = await getAllCategories(excludeGoals, includeArchived);
    return NextResponse.json(categories);
  } catch (error: any) {
    console.error('Error fetching categories:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (error.message === 'No budget is open') {
      return NextResponse.json({ error: 'No budget is open. Choose a budget first.' }, { status: 400 });
    }
    return NextResponse.json({ error: error.message || 'Failed to fetch categories' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;

    const { expectedBudgetId, ...body } = (await request.json()) as CreateCategoryRequest & { expectedBudgetId?: number };
    if (expectedBudgetId !== undefined && (!Number.isSafeInteger(expectedBudgetId) || expectedBudgetId !== await getActiveAccountId())) {
      return NextResponse.json({ error: 'The active budget changed. Reload before saving.', code: 'BUDGET_CHANGED' }, { status: 409 });
    }
    const category = await createCategory(body);
    return NextResponse.json(category, { status: 201 });
  } catch (error: any) {
    console.error('Error creating category:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json({ error: 'Failed to create category' }, { status: 500 });
  }
}

