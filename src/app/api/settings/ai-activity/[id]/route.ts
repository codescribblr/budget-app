import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getActiveAccountId } from '@/lib/account-context';
import { readActionChanges } from '@/lib/agents/history';
import { checkOwnerAccess } from '@/lib/api-helpers';
import { createServiceRoleClient } from '@/lib/supabase/server';

/** Each record one action changed, with its values before and after. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ownerCheck = await checkOwnerAccess();
    if (ownerCheck) return ownerCheck;
    const id = z.uuid().safeParse((await params).id);
    const found = id.success ? await readActionChanges(createServiceRoleClient(), (await getActiveAccountId())!, id.data) : null;
    if (!found) return NextResponse.json({ error: 'This change is no longer available.' }, { status: 404 });
    return NextResponse.json(found);
  } catch (error) {
    if ((error as Error).message === 'Unauthorized') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    console.error('Error reading an AI change:', error);
    return NextResponse.json({ error: 'Failed to load this change' }, { status: 500 });
  }
}
