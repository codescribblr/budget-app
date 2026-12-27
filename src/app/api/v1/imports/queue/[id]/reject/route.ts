import { NextResponse } from 'next/server';
import { externalApiData } from '@/lib/external-api/handler';
import { externalApiIdRoute } from '@/lib/external-api/resource-routes';
import { ExternalApiNotFoundError } from '@/lib/external-api/query-helpers';
import { updateQueuedImportStatus } from '@/lib/automatic-imports/queue-manager';

export const POST = externalApiIdRoute('imports', async (request, context, id) => {
  const body = await request.json().catch(() => ({}));
  const rejected = await updateQueuedImportStatus(id, 'rejected', body.reviewNotes ?? body.review_notes);
  if (!rejected) throw new ExternalApiNotFoundError('Queued import not found');
  return NextResponse.json(externalApiData({ success: true }, context));
});
