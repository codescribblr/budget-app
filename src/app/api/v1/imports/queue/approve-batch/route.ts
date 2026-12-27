import { withExternalApiService } from '@/lib/external-api/handler';
import { approveImports } from '@/lib/external-api/approve-imports';

export const POST = withExternalApiService('imports', async (request, context) =>
  approveImports(context, await request.json())
);
