import { NextRequest, NextResponse } from 'next/server';
import { OAuthError } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { agentOrigin } from '@/lib/agents/config';
import { checkAuthorization, createCode, returnUrl } from '@/lib/agents/oauth';
import { requirePremiumAccount } from '@/lib/external-api/auth';
import { AGENT_ACCESS } from '@/lib/external-api/scopes';
import { PremiumRequiredError } from '@/lib/subscription-utils';
import { getAuthenticatedUser } from '@/lib/supabase-queries';

const schema = z.object({
  params: z.record(z.string(), z.string()),
  allow: z.boolean(),
  budgetId: z.number().int().positive().optional(),
  access: z.enum(AGENT_ACCESS).optional(),
});

/** Records an owner's answer and says where to send the browser next. */
export async function POST(request: NextRequest) {
  try {
    const origin = agentOrigin(request);
    if (request.headers.get('origin') !== origin) {
      return NextResponse.json({ error: 'Open this page on Jarback and try again.' }, { status: 403 });
    }
    const { user, supabase } = await getAuthenticatedUser();
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Choose a budget and try again.' }, { status: 400 });
    const { params, allow, budgetId, access } = parsed.data;
    const approval = await checkAuthorization(params, origin);
    if (!allow) {
      return NextResponse.json({ url: returnUrl(approval.redirectUri, origin, params.state, { error: 'access_denied' }) });
    }

    // A page left open since before there were three choices sends none.
    if (!access) return NextResponse.json({ error: 'This page is out of date. Reload it and choose again.' }, { status: 400 });

    const { data: budget, error } = await supabase
      .from('budget_accounts')
      .select('id')
      .eq('id', budgetId ?? 0)
      .eq('owner_id', user.id)
      .is('deleted_at', null)
      .maybeSingle();
    if (error) throw error;
    if (!budget) return NextResponse.json({ error: 'Choose a budget you own.' }, { status: 403 });
    await requirePremiumAccount(budget.id);

    const code = await createCode(approval, user.id, budget.id, access);
    return NextResponse.json({ url: returnUrl(approval.redirectUri, origin, params.state, { code }) });
  } catch (error) {
    if (error instanceof OAuthError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof PremiumRequiredError) {
      return NextResponse.json({ error: 'That budget needs Premium to connect an AI agent.' }, { status: 403 });
    }
    if ((error as Error).message === 'Unauthorized') {
      return NextResponse.json({ error: 'You were signed out. Reload this page to sign in again.' }, { status: 401 });
    }
    console.error('Agent approval error:', error);
    return NextResponse.json({ error: 'We couldn’t connect this app. Try again.' }, { status: 500 });
  }
}
