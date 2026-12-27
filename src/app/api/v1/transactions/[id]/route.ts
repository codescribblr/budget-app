import { NextResponse } from 'next/server';
import { externalApiIdRoute } from '@/lib/external-api/resource-routes';
import { externalApiData } from '@/lib/external-api/handler';
import {
  BANK_ROW_LINKS,
  ExternalApiNotFoundError,
  getExternalDb,
  requireOwnLinks,
} from '@/lib/external-api/query-helpers';
import {
  TRANSACTION_MERCHANT_SELECT,
  withResolvedMerchantName,
} from '@/lib/external-api/merchant-name';

export const GET = externalApiIdRoute('transactions', async (_request, context, id) => {
  const supabase = getExternalDb();
  const { data, error } = await supabase
    .from('transactions')
    .select(TRANSACTION_MERCHANT_SELECT)
    .eq('id', id)
    .eq('budget_account_id', context.budgetAccountId)
    .eq('merchant_groups.account_id', context.budgetAccountId)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new ExternalApiNotFoundError('Transaction not found');
  return NextResponse.json(
    externalApiData(withResolvedMerchantName(data as Record<string, unknown>), context)
  );
});

export const PATCH = externalApiIdRoute('transactions', async (request, context, id) => {
  const supabase = getExternalDb();
  const body = await request.json();
  const {
    id: _id,
    budget_account_id,
    user_id,
    created_at,
    transaction_splits,
    ...updates
  } = body;
  await requireOwnLinks(context.budgetAccountId, updates, BANK_ROW_LINKS);

  const { data, error } = await supabase
    .from('transactions')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('budget_account_id', context.budgetAccountId)
    .select('*, transaction_splits(*)')
    .single();

  if (error) throw error;
  return NextResponse.json(externalApiData(data, context));
});

export const DELETE = externalApiIdRoute('transactions', async (_request, context, id) => {
  const supabase = getExternalDb();
  // Its splits go with it.
  const { error } = await supabase
    .from('transactions')
    .delete()
    .eq('id', id)
    .eq('budget_account_id', context.budgetAccountId);

  if (error) throw error;
  return NextResponse.json(externalApiData({ success: true }, context));
});
