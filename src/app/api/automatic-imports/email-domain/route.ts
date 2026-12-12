import { receivingDomain } from '@/lib/automatic-imports/email-domain';
import { NextResponse } from 'next/server';

/**
 * GET /api/automatic-imports/email-domain
 * Get the Resend receiving domain for generating email addresses
 * Returns null if not configured (allows page to load without error)
 */
export async function GET() {
  const domain = receivingDomain();
  return NextResponse.json({ domain, configured: !!domain });
}
