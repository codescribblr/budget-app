import { NextResponse } from 'next/server';
import { z } from 'zod';
import { renewAgentKey } from '@/lib/agents/keys';
import { forBudgetOwner } from '@/lib/agents/owner-route';
import { requirePremiumAccount } from '@/lib/external-api/auth';

/** Replaces an agent's key, whether or not the old one has expired. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return forBudgetOwner('Failed to make a new key', async (budgetId, userId) => {
    const id = z.uuid().safeParse((await params).id);
    if (id.success) await requirePremiumAccount(budgetId);
    const renewed = id.success ? await renewAgentKey(budgetId, userId, id.data) : null;
    if (!renewed) return NextResponse.json({ error: 'This agent is no longer connected.' }, { status: 404 });
    return NextResponse.json(renewed);
  });
}
