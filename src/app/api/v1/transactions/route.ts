import { NextResponse } from 'next/server';
import { withExternalApi, externalApiData } from '@/lib/external-api/handler';
import { getExternalDb, parsePagination } from '@/lib/external-api/query-helpers';
import { buildIlikePattern, sanitizeSearchQuery } from '@/lib/external-api/search-sanitize';
import { buildExternalTransactionCreate } from '@/lib/external-api/create-transaction';
import { createExternalTransaction } from '@/lib/external-api/save-transaction';
import {
  TRANSACTION_MERCHANT_SELECT,
  withResolvedMerchantName,
} from '@/lib/external-api/merchant-name';

export const GET = withExternalApi('transactions', async (request, context) => {
  const supabase = getExternalDb();
  const { page, pageSize, from, to } = parsePagination(request.nextUrl.searchParams);
  const startDate = request.nextUrl.searchParams.get('startDate');
  const endDate = request.nextUrl.searchParams.get('endDate');
  const searchQuery = request.nextUrl.searchParams.get('q');

  let query = supabase
    .from('transactions')
    .select(TRANSACTION_MERCHANT_SELECT, { count: 'exact' })
    .eq('budget_account_id', context.budgetAccountId)
    .eq('merchant_groups.account_id', context.budgetAccountId);

  if (startDate) query = query.gte('date', startDate);
  if (endDate) query = query.lte('date', endDate);
  if (searchQuery) {
    const sanitized = sanitizeSearchQuery(searchQuery);
    if (sanitized) {
      const pattern = buildIlikePattern(sanitized);
      query = query.or(`description.ilike."${pattern}",merchant.ilike."${pattern}"`);
    }
  }

  const { data, error, count } = await query
    .order('date', { ascending: false })
    .order('id', { ascending: false })
    .range(from, to);

  if (error) throw error;

  const rows = (data ?? []).map((row) => withResolvedMerchantName(row as Record<string, unknown>));

  return NextResponse.json({
    ...externalApiData(rows, context),
    meta: {
      account_id: context.budgetAccountId,
      api_key_id: context.apiKeyId,
      page,
      pageSize,
      total: count ?? 0,
      totalPages: count ? Math.ceil(count / pageSize) : 0,
    },
  });
});

export const POST = withExternalApi('transactions', async (request, context) => {
  const id = await createExternalTransaction(context, buildExternalTransactionCreate(await request.json()));

  const { data, error } = await getExternalDb()
    .from('transactions')
    .select('*, transaction_splits(*)')
    .eq('id', id)
    .eq('budget_account_id', context.budgetAccountId)
    .single();

  if (error) throw error;
  return NextResponse.json(externalApiData(data, context), { status: 201 });
});
