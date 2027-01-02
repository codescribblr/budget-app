import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getActiveAccountId } from '@/lib/account-context';
import { chunkValues } from '@/lib/supabase/fetch-all-pages';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { envelopeActivityGroups, envelopeActivityTypes, type EnvelopeActivityGroup } from '@/lib/envelope-activity';

/**
 * GET /api/categories/[id]/audit
 * Get audit trail for a category's balance changes
 * Query params: limit (optional, default 20), offset (optional, default 0)
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const categoryId = parseInt(id);
    
    if (isNaN(categoryId)) {
      return NextResponse.json({ error: 'Invalid category ID' }, { status: 400 });
    }

    const { supabase, user } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    
    if (!accountId) {
      return NextResponse.json({ error: 'No budget is open' }, { status: 400 });
    }

    // Verify category exists and user has access
    const { data: category, error: categoryError } = await supabase
      .from('categories')
      .select('id, current_balance')
      .eq('id', categoryId)
      .eq('account_id', accountId)
      .single();

    if (categoryError || !category) {
      return NextResponse.json({ error: 'Category not found' }, { status: 404 });
    }

    // Get query parameters
    const searchParams = request.nextUrl.searchParams;
    const limit = Number(searchParams.get('limit') || '20');
    const offset = Number(searchParams.get('offset') || '0');
    const group = searchParams.get('group') || 'all';
    if (!Object.hasOwn(envelopeActivityGroups, group) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) {
      return NextResponse.json({ error: 'Invalid activity filters' }, { status: 400 });
    }

    let query = supabase
      .from('category_balance_audit')
      .select('*', { count: 'exact' })
      .eq('category_id', categoryId)
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + limit - 1);
    if (group === 'adjustments') {
      query = query.not('change_type', 'in', `(${Object.values(envelopeActivityTypes).flat().join(',')})`);
    } else if (group !== 'all') {
      query = query.in('change_type', [...envelopeActivityTypes[group as Exclude<EnvelopeActivityGroup, 'all' | 'adjustments'>]]);
    }
    const { data: auditRecords, error: auditError, count } = await query;

    if (auditError) {
      console.error('Error fetching audit trail:', auditError);
      return NextResponse.json(
        { error: 'Failed to fetch audit trail' },
        { status: 500 }
      );
    }

    const transactionIds = new Set<number>();
    const userIds = new Set<string>();
    const userEmailMap = new Map<string, string>();
    for (const record of auditRecords ?? []) {
      if (record.transaction_id != null) transactionIds.add(record.transaction_id);
      if (!record.user_id) continue;
      // The authenticated user was verified for this request.
      if (record.user_id === user.id && user.email) userEmailMap.set(user.id, user.email);
      else userIds.add(record.user_id);
    }

    // Only look up users on the authorized page. Bound concurrent auth reads
    // for a shared budget and overlap them with the transaction query.
    const readEmails = async () => {
      if (!userIds.size) return;
      const admin = createServiceRoleClient();
      for (const batch of chunkValues([...userIds], 4)) {
        await Promise.all(batch.map(async userId => {
          try {
            const { data, error } = await admin.auth.admin.getUserById(userId);
            if (!error && data?.user?.email) userEmailMap.set(userId, data.user.email);
          } catch (err) {
            console.error(`Error fetching user ${userId}:`, err);
          }
        }));
      }
    };
    const [{ data: transactions }] = await Promise.all([
      transactionIds.size
        ? supabase.from('transactions')
            .select('id, description, date, total_amount, transaction_type')
            .in('id', [...transactionIds])
            .eq('budget_account_id', accountId)
        : { data: [] },
      readEmails(),
    ]);
    const transactionsMap = new Map((transactions ?? []).map(tx => [tx.id, tx]));

    // Format the response
    const formattedRecords = (auditRecords || []).map((record: any) => {
      const transaction = record.transaction_id ? transactionsMap.get(record.transaction_id) : null;
      
      return {
        id: record.id,
        category_id: record.category_id,
        old_balance: Number(record.old_balance),
        new_balance: Number(record.new_balance),
        change_amount: Number(record.change_amount),
        change_type: record.change_type,
        transaction_id: record.transaction_id,
        transaction: transaction ? {
          id: transaction.id,
          description: transaction.description,
          date: transaction.date,
          total_amount: transaction.total_amount,
          transaction_type: transaction.transaction_type,
        } : null,
        user_id: record.user_id,
        user_email: record.user_id ? userEmailMap.get(record.user_id) || null : null,
        description: record.description,
        metadata: record.metadata,
        created_at: record.created_at,
        transaction_date: record.metadata?.transaction_date || transaction?.date || null,
      };
    });

    const total = count || 0;
    const hasMore = offset + limit < total;

    return NextResponse.json({
      records: formattedRecords,
      total,
      limit,
      offset,
      hasMore,
      current_balance: Number(category.current_balance),
    });
  } catch (error: any) {
    console.error('Error in GET /api/categories/[id]/audit:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
