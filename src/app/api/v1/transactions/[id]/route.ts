import { NextResponse } from 'next/server';
import { externalApiIdRoute } from '@/lib/external-api/resource-routes';
import { externalApiData } from '@/lib/external-api/handler';
import { ExternalApiNotFoundError, getExternalDb } from '@/lib/external-api/query-helpers';
import {
  buildExternalTransactionUpdate,
  changeExternalTransaction,
} from '@/lib/external-api/save-transaction';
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
  const body = await request.json();
  const found = await changeExternalTransaction(context, id, (current) => buildExternalTransactionUpdate(body, current));
  if (!found) throw new ExternalApiNotFoundError('Transaction not found');

  const { data, error } = await getExternalDb()
    .from('transactions')
    .select('*, transaction_splits(*)')
    .eq('id', id)
    .eq('budget_account_id', context.budgetAccountId)
    .single();

  if (error) throw error;
  return NextResponse.json(externalApiData(data, context));
});

export const DELETE = externalApiIdRoute('transactions', async (_request, context, id) => {
  // One that is already gone is fine, so sending it again is safe.
  await changeExternalTransaction(context, id, () => null);
  return NextResponse.json(externalApiData({ success: true }, context));
});
