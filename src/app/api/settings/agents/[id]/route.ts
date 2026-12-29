import { NextResponse } from 'next/server';
import { z } from 'zod';
import { chooseAgentBudgets, disconnectAgent, setAgentAccess } from '@/lib/agents/keys';
import { forBudgetOwner } from '@/lib/agents/owner-route';
import { AGENT_ACCESS } from '@/lib/external-api/scopes';

type Context = { params: Promise<{ id: string }> };
const change = z.union([
  z.strictObject({ access: z.enum(AGENT_ACCESS) }),
  z.strictObject({ budgetIds: z.array(z.number().int().positive()).min(1).max(20) }),
]);
const idOf = async ({ params }: Context) => z.uuid().safeParse((await params).id).data;
const gone = () => NextResponse.json({ error: 'This agent is no longer connected.' }, { status: 404 });

/** Sets what one connected agent can do, or which of the owner's budgets it can use. It applies to the agent's next request. */
export async function PATCH(request: Request, context: Context) {
  return forBudgetOwner('Failed to change this agent', async (budgetId, userId) => {
    const id = await idOf(context);
    const body = change.safeParse(await request.json().catch(() => null));
    if (!id || !body.success) return NextResponse.json({ error: 'Choose what this agent can do, or at least one budget for it.' }, { status: 400 });
    if ('access' in body.data) return (await setAgentAccess(budgetId, id, body.data.access)) ? NextResponse.json(body.data) : gone();
    if (await chooseAgentBudgets(budgetId, userId, id, body.data.budgetIds)) return NextResponse.json(body.data);
    return NextResponse.json({ error: 'This agent or one of those budgets is gone. Reload this page and choose again.' }, { status: 409 });
  });
}

/** Ends its access to every budget it can use. */
export async function DELETE(_request: Request, context: Context) {
  return forBudgetOwner('Failed to disconnect this agent', async (budgetId) => {
    const id = await idOf(context);
    return id && (await disconnectAgent(budgetId, id)) ? NextResponse.json({ success: true }) : gone();
  });
}
