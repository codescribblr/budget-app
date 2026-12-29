import { guardedTransactionUpdate, refusedResponse } from "@/lib/guarded-transaction-route";
import { NextRequest, NextResponse } from 'next/server';
import { getAllTransactions, getTransactionsPaginated } from '@/lib/supabase-queries';
import { createTransaction } from '@/lib/save-transaction';
import { checkWriteAccess } from '@/lib/api-helpers';
import type { CreateTransactionRequest } from '@/lib/types';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    
    // Check if pagination parameters are present - if so, use paginated endpoint
    const page = searchParams.get('page');
    const pageSize = searchParams.get('pageSize');
    
    if (page || pageSize || searchParams.get('q') || searchParams.get('categoryId') || 
        searchParams.get('merchantGroupId') || searchParams.get('transactionType') || 
        searchParams.get('tags') || searchParams.get('accountId')) {
      // Use paginated endpoint with all filters
      const pageNum = page ? parseInt(page) : 1;
      const pageSizeNum = pageSize ? parseInt(pageSize) : 50;
      
      // Parse filters
      const searchQuery = searchParams.get('q') || undefined;
      const startDate = searchParams.get('startDate') || undefined;
      const endDate = searchParams.get('endDate') || undefined;
      
      const categoryIdParam = searchParams.get('categoryId');
      const categoryIds = categoryIdParam 
        ? categoryIdParam.split(',').map(id => parseInt(id.trim())).filter(id => !isNaN(id))
        : undefined;
      
      const merchantGroupIdParam = searchParams.get('merchantGroupId');
      const merchantGroupIds = merchantGroupIdParam
        ? merchantGroupIdParam.split(',').map(id => parseInt(id.trim())).filter(id => !isNaN(id))
        : undefined;
      
      const transactionTypeParam = searchParams.get('transactionType');
      const transactionTypes = transactionTypeParam
        ? transactionTypeParam.split(',').filter(t => t === 'income' || t === 'expense') as ('income' | 'expense')[]
        : undefined;
      
      const tagsParam = searchParams.get('tags');
      const tagIds = tagsParam
        ? tagsParam.split(',').map(id => parseInt(id.trim())).filter(id => !isNaN(id))
        : undefined;
      
      // Parse account filter (supports both account IDs and credit card IDs)
      const accountIdParam = searchParams.get('accountId');
      const accountIds: number[] = [];
      const creditCardIds: number[] = [];
      
      if (accountIdParam) {
        accountIdParam.split(',').forEach(item => {
          const trimmed = item.trim();
          if (trimmed.startsWith('account-')) {
            const id = parseInt(trimmed.replace('account-', ''));
            if (!isNaN(id)) accountIds.push(id);
          } else if (trimmed.startsWith('card-')) {
            const id = parseInt(trimmed.replace('card-', ''));
            if (!isNaN(id)) creditCardIds.push(id);
          }
        });
      }
      
      const sortBy = (searchParams.get('sortBy') as 'date' | 'description' | 'merchant' | 'amount') || 'date';
      const sortDirection = (searchParams.get('sortDirection') as 'asc' | 'desc') || 'desc';
      
      const result = await getTransactionsPaginated({
        page: pageNum,
        pageSize: pageSizeNum,
        searchQuery,
        startDate,
        endDate,
        categoryIds,
        merchantGroupIds,
        transactionTypes,
        tagIds,
        accountIds: accountIds.length > 0 ? accountIds : undefined,
        creditCardIds: creditCardIds.length > 0 ? creditCardIds : undefined,
        sortBy,
        sortDirection,
      });
      
      return NextResponse.json(result);
    }
    
    // Legacy: If no pagination params, return all transactions (for backward compatibility)
    const transactions = await getAllTransactions(searchParams.get('startDate') || undefined, searchParams.get('endDate') || undefined);
    return NextResponse.json(transactions);
  } catch (error: any) {
    console.error('Error fetching transactions:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (error.message === 'No budget is open') {
      return NextResponse.json({ error: 'No budget is open. Choose a budget first.' }, { status: 400 });
    }
    return NextResponse.json({ error: error.message || 'Failed to fetch transactions' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;

    const body = (await request.json()) as CreateTransactionRequest;
    const guarded = await guardedTransactionUpdate(null, body);
    if (guarded) return guarded;
    const transaction = await createTransaction(body);
    return NextResponse.json(transaction, { status: 201 });
  } catch (error: any) {
    const refused = refusedResponse(error);
    if (refused) return refused;
    console.error('Error creating transaction:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json({ error: 'Failed to create transaction' }, { status: 500 });
  }
}

