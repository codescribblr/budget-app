import { after } from 'next/server';
import { Resend } from 'resend';
import { APP_NAME, APP_URL } from '@/lib/branding';
import { getFromEmail } from '@/lib/email-utils';
import { createServiceRoleClient } from '@/lib/supabase/server';

type Claim = { user_id: string; signed_up_at: string; attempts: number; recipient: string };

/** Match the production project pinned by scripts/cloud-config.mjs. Build jobs have no runtime keys. */
function enabled() {
  return process.env.NODE_ENV === 'production' && process.env.NEXT_RUNTIME === 'nodejs' &&
    process.env.NEXT_PHASE !== 'phase-production-build' &&
    (!process.env.NEXT_PUBLIC_DEPLOYMENT_MODE || process.env.NEXT_PUBLIC_DEPLOYMENT_MODE === 'production') &&
    process.env.NEXT_PUBLIC_APP_URL === APP_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === 'https://yhmexgwdytmyqourkivz.supabase.co' &&
    !process.env.LEGACY_HOST_REDIRECT && process.env.SCHEDULED_JOBS_ENABLED !== 'false' &&
    (!process.env.APP_MAINTENANCE_MODE || process.env.APP_MAINTENANCE_MODE === 'off') &&
    !!process.env.CRON_SECRET?.trim() && !!process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
}

export function signupEmailReady(): boolean {
  return enabled() && !!process.env.SMTP_EMAIL_PASSWORD?.trim() && !!process.env.SMTP_FROM_EMAIL?.trim();
}

/** Alert identity and time come from the insert. Personal details stay behind the admin sign-in. */
async function deliver(resend: Resend, db: ReturnType<typeof createServiceRoleClient>, claim: Claim) {
  const when = new Date(claim.signed_up_at).toLocaleString('en-US', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/New_York',
  });
  const result = await resend.emails.send({
    from: getFromEmail(),
    to: [claim.recipient],
    subject: `New ${APP_NAME} signup`,
    text: `Someone signed up for ${APP_NAME} on ${when} Eastern time.\n\nView their account in Admin\n${APP_URL}/admin/users/${claim.user_id}`,
  }, { idempotencyKey: `jarback-signup/${claim.user_id}`, signal: AbortSignal.timeout(10_000) });
  if (result.error || !result.data?.id) throw Error('Signup email delivery unconfirmed');
  const saved = await db.from('signup_email_outbox')
    .update({ sent_at: new Date().toISOString() })
    .eq('user_id', claim.user_id).eq('attempts', claim.attempts).is('sent_at', null)
    .select('user_id').abortSignal(AbortSignal.timeout(10_000)).maybeSingle();
  if (saved.error || !saved.data) throw Error('Signup email confirmation unavailable');
}

/** Each claim reserves a retry time before contacting the provider. No retry after success. */
export async function sendSignupEmails(userId: string | null = null) {
  if (!enabled()) return;
  if (!signupEmailReady()) throw Error('Signup email is not configured');
  const db = createServiceRoleClient();
  // At most 10 sends and 10 confirmations, each bounded to 10s, inside a 5-minute lease.
  const deadline = Date.now() + 220_000;
  const { data, error } = await db.rpc('claim_signup_emails', { p_user_id: userId })
    .abortSignal(AbortSignal.timeout(10_000));
  if (error) throw Error('Signup email queue unavailable');
  if (!data?.length) return;
  const resend = new Resend(process.env.SMTP_EMAIL_PASSWORD!.trim());
  let failed = false;
  for (const claim of data as Claim[]) {
    if (Date.now() > deadline) throw Error('Signup email batch took too long');
    try {
      await deliver(resend, db, claim);
    } catch {
      failed = true;
    }
  }
  if (failed) throw Error('One or more signup emails could not be confirmed');
}

function checkQueue(userId: string | null = null) {
  return sendSignupEmails(userId).catch(() => {
    console.error('Signup email check failed. Review the signup email queue.');
  });
}

/** The signup has already succeeded. A stopped callback leaves the durable row for the worker. */
export function scheduleSignupEmail(userId: string) {
  if (!signupEmailReady() || !userId) return;
  try {
    after(() => checkQueue(userId));
  } catch {
    console.error('The signup email worker will handle this signup.');
  }
}

/** Browser signups go directly to Supabase and may have no callback until much later. */
let worker: NodeJS.Timeout | undefined;
export function startSignupEmailWorker() {
  if (!signupEmailReady() || worker) return;
  let running = false;
  worker = setInterval(async () => {
    if (running) return;
    running = true;
    try { await checkQueue(); } finally { running = false; }
  }, 60_000);
  worker.unref();
}
