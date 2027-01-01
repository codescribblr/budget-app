import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { publicRequestUrl } from '@/lib/deployment/request-url';
import { createServiceRoleClient } from '@/lib/supabase/server';

/** Enroll only the signed-in admin. Never accept a target login or email from the browser. */
export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if (!origin || origin !== publicRequestUrl(request).origin || (site && site !== 'same-origin'))
    return NextResponse.json({ error: 'Open this page in Jarback and try again.' }, { status: 403 });

  const admin = await requireAdmin().catch(() => null);
  if (!admin) return NextResponse.json({ error: 'Admin access required.' }, { status: 403 });
  try {
    const { data, error } = await createServiceRoleClient()
      .rpc('enable_signup_emails', { p_user_id: admin.user.id });
    if (error) throw error;
    if (data === 'enabled') return NextResponse.json({ enabled: true });
    if (data === 'taken')
      return NextResponse.json({ error: 'Signup alerts are already assigned to another admin.' }, { status: 409 });
    if (data === 'forbidden')
      return NextResponse.json({ error: 'Sign in with a verified admin account.' }, { status: 403 });
    throw Error('Unexpected enrollment result');
  } catch {
    return NextResponse.json({ error: 'Couldn’t enable signup alerts. Try again.' }, { status: 503 });
  }
}
