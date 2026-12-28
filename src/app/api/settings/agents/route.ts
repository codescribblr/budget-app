import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAgentKey, listAgents } from '@/lib/agents/keys';
import { forBudgetOwner } from '@/lib/agents/owner-route';
import { requirePremiumAccount } from '@/lib/external-api/auth';

const schema = z.object({
  // Shown in Settings and in AI activity, so keep it to one plain line.
  name: z.string().transform((value) => value.replace(/[\p{C}\p{Z}]+/gu, ' ').trim().slice(0, 80)).pipe(z.string().min(1)),
});

/** AI agents connected to the active budget. Change one at ./[id]. Disconnect one through DELETE /api/settings/api-keys/[id]. */
export async function GET() {
  return forBudgetOwner('Failed to load AI agents', async (budgetId) => NextResponse.json({ connections: await listAgents(budgetId) }));
}

/** Makes a key for an app that can't sign in. The answer holds the only copy of it. */
export async function POST(request: Request) {
  return forBudgetOwner('Failed to make a key', async (budgetId, userId) => {
    const body = schema.safeParse(await request.json().catch(() => null));
    if (!body.success) return NextResponse.json({ error: 'Name the app this key is for.' }, { status: 400 });
    await requirePremiumAccount(budgetId);
    return NextResponse.json(await createAgentKey(budgetId, userId, body.data.name), { status: 201 });
  });
}
