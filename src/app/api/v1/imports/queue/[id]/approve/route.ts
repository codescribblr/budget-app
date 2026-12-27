import { approveImports } from '@/lib/external-api/approve-imports';
import { externalApiIdRoute } from '@/lib/external-api/resource-routes';

export const POST = externalApiIdRoute('imports', async (request, context, id) => {
  const body = await request.json().catch(() => ({}));
  return approveImports(context, { ...body, ids: Array.isArray(body.ids) ? body.ids : [id] });
});
