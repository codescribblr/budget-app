import { NextResponse } from 'next/server';
import { withExternalApi, externalApiData } from '@/lib/external-api/handler';
import { moveMoney, parseMoney } from '@/lib/external-api/move-money';

export const POST = withExternalApi('income_buffer', async (request, context) => {
  const amount = parseMoney((await request.json()).amount, 'Amount must be greater than 0');
  return NextResponse.json(externalApiData(await moveMoney(context, { kind: 'buffer-release', amount }), context));
});
