import { NextResponse } from 'next/server';
import { withExternalApiService, externalApiData } from '@/lib/external-api/handler';
import { bulkAssignTags } from '@/lib/db/tags';
import { ExternalApiValidationError, requireOwnIds } from '@/lib/external-api/query-helpers';

export const POST = withExternalApiService('tags', async (request, context) => {
  const body = await request.json();
  const transactionIds = body.transaction_ids ?? body.transactionIds;
  const tagIds = body.tag_ids ?? body.tagIds;

  if (!Array.isArray(transactionIds) || transactionIds.length === 0) {
    throw new ExternalApiValidationError('transaction_ids must be a non-empty array');
  }
  if (!Array.isArray(tagIds) || tagIds.length === 0) {
    throw new ExternalApiValidationError('tag_ids must be a non-empty array');
  }

  const transactions = transactionIds.map(Number);
  const tags = tagIds.map(Number);
  await Promise.all([
    requireOwnIds(context.budgetAccountId, 'transactions', transactions, 'transaction_ids'),
    requireOwnIds(context.budgetAccountId, 'tags', tags, 'tag_ids'),
  ]);
  const count = await bulkAssignTags(transactions, tags);
  return NextResponse.json(externalApiData({ success: true, updated_count: count }, context));
});
