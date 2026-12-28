import { NextResponse } from 'next/server';
import { z } from 'zod';
import { setAgentAccess } from '@/lib/agents/keys';
import { forBudgetOwner } from '@/lib/agents/owner-route';
import { AGENT_ACCESS } from '@/lib/external-api/scopes';

const schema = z.object({ access: z.enum(AGENT_ACCESS) });

/** Sets what one connected agent can do. It applies to the agent's next request. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return forBudgetOwner('Failed to change this agent', async (budgetId) => {
    const id = z.uuid().safeParse((await params).id);
    const body = schema.safeParse(await request.json().catch(() => null));
    if (!id.success || !body.success) return NextResponse.json({ error: 'Choose what this agent can do.' }, { status: 400 });
    if (!(await setAgentAccess(budgetId, id.data, body.data.access))) {
      return NextResponse.json({ error: 'This agent is no longer connected.' }, { status: 404 });
    }
    return NextResponse.json({ access: body.data.access });
  });
}
