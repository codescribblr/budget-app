import { NextResponse } from 'next/server';
import { externalApiData } from '@/lib/external-api/handler';
import { ExternalApiNotFoundError } from '@/lib/external-api/query-helpers';
import { createIdCrudHandlers } from '@/lib/external-api/resource-routes';
import { inOldShape, refuseIfMoved } from '@/lib/recurring-charges/old-api';

const handlers = createIdCrudHandlers('recurring_transactions', 'recurring_transactions', 'budget_account_id', async (request, context, id) => {
  if (request.method !== 'GET') return refuseIfMoved(context.budgetAccountId);
  const moved = await inOldShape(context.budgetAccountId);
  if (!moved) return null;
  const item = moved.find((charge) => charge.id === id);
  if (!item) throw new ExternalApiNotFoundError();
  return NextResponse.json(externalApiData(item, context));
});

export const GET = handlers.GET;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
