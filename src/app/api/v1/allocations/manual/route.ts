import { NextResponse } from 'next/server';
import { withExternalApi, externalApiData } from '@/lib/external-api/handler';
import { moveMoney, parseMoney } from '@/lib/external-api/move-money';
import { ExternalApiNotFoundError, ExternalApiValidationError, getExternalDb } from '@/lib/external-api/query-helpers';

export const POST = withExternalApi('categories', async (request, context) => {
  const body = await request.json();
  const categoryId = Number(body.categoryId);
  if (!categoryId) throw new ExternalApiValidationError('categoryId is required');
  const amount = parseMoney(body.amount, 'amount must be a positive number');
  const month = `${String(body.month || new Date().toISOString()).slice(0, 7)}-01`;

  // The app's own envelopes, such as Transfer, and archived ones don't take money.
  const { data: envelope, error } = await getExternalDb()
    .from('categories')
    .select('id')
    .eq('id', categoryId)
    .eq('account_id', context.budgetAccountId)
    .eq('is_system', false)
    .eq('is_archived', false)
    .maybeSingle();
  if (error || !envelope) throw new ExternalApiNotFoundError('Category not found');

  const { category } = await moveMoney(context, { kind: 'allocate', source: 'manual', month, allocations: [{ categoryId, amount }] });
  return NextResponse.json(
    externalApiData({ success: true, category, allocation: { amount, month, fundingTracked: true } }, context)
  );
});
