import { NextResponse } from 'next/server';
import { Resend } from 'resend';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { contactRecipients, forwardContact } from './contact';
import { receivedAttachments } from './attachments';
import { acceptedReceivingDomains } from '@/lib/automatic-imports/email-domain';
import { processEmailAttachments } from '@/lib/automatic-imports/email-processor';

/** Receive authenticated Resend events. Unsigned multipart providers are unsupported. */
export async function POST(request: Request) {
  try {
    if (!request.headers.get('content-type')?.toLowerCase().includes('application/json')) {
      return NextResponse.json({ error: 'Only signed Resend JSON events are supported' }, { status: 415 });
    }
    const signingSecret = process.env.RESEND_WEBHOOK_SECRET;
    const apiKey = process.env.RESEND_API_KEY;
    const domains = acceptedReceivingDomains();
    if (!signingSecret?.trim() || !apiKey?.trim() || !domains) {
      return NextResponse.json({ error: 'Email webhook not configured' }, { status: 503 });
    }
    const id = request.headers.get('svix-id');
    const timestamp = request.headers.get('svix-timestamp');
    const signature = request.headers.get('svix-signature');
    if (!id || !timestamp || !signature) {
      return NextResponse.json({ error: 'Missing webhook signature' }, { status: 401 });
    }
    const resend = new Resend(apiKey);
    let event;
    try {
      // Verification also checks the timestamp and returns the authenticated JSON.
      event = resend.webhooks.verify({
        payload: await request.text(), headers: { id, timestamp, signature }, webhookSecret: signingSecret,
      });
    } catch {
      return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 401 });
    }
    if (event.type !== 'email.received') {
      return NextResponse.json({ received: true, ignored: true });
    }
    const emailId = event.data?.email_id;
    if (typeof emailId !== 'string' || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(emailId)) {
      return NextResponse.json({ error: 'Invalid received email ID' }, { status: 400 });
    }
    const recipients = Array.isArray(event.data.to) ? event.data.to : [event.data.to];
    const setupIds = new Set(recipients.flatMap(recipient => {
      const match = typeof recipient === 'string' && recipient.trim().match(/^setup[_-](\d+)@([^<>\s]+)$/i);
      if (!match || !domains.has(match[2].toLowerCase())) return [];
      const setupId = Number(match[1]);
      return Number.isSafeInteger(setupId) && setupId > 0 ? [setupId] : [];
    }));
    if (!setupIds.size) {
      // A real or malformed statement address must never enter forwarding.
      const contacts = contactRecipients(event.data, domains);
      if (contacts) {
        const result = contacts.length ? await forwardContact(resend, emailId, domains) : 'ignored';
        if (result === 'failed') {
          return NextResponse.json({ error: 'Could not forward contact email' }, { status: 502 });
        }
        return NextResponse.json({ received: true, [result]: true });
      }
    }
    if (setupIds.size !== 1) {
      return NextResponse.json({ error: 'A single valid import recipient is required' }, { status: 400 });
    }
    const importSetupId = [...setupIds][0];

    // Verify import setup exists and is active
    // Use service role client since webhooks come from external services
    const supabase = createServiceRoleClient();
    const { data: setup, error: setupError } = await supabase
      .from('automatic_import_setups')
      .select('*,budget_accounts!inner(deleted_at)')
      .eq('id', importSetupId)
      .eq('source_type', 'email')
      .single();

    // Nobody can fix this one, so accept the email instead of having it sent again and again.
    if (setup?.budget_accounts.deleted_at) {
      return NextResponse.json({ received: true, ignored: true });
    }
    if (setupError || !setup?.is_active) {
      return NextResponse.json(
        { error: 'Import setup not found or inactive' },
        { status: 404 }
      );
    }

    // Resolve the setup before fetching attachments; use the receiving API, not sent mail.
    const attachments = await receivedAttachments(resend, emailId);
    if (!attachments) {
      return NextResponse.json({ error: 'Failed to retrieve received attachments' }, { status: 502 });
    }
    if (!attachments.length) {
      return NextResponse.json({ error: 'No attachments found in email' }, { status: 400 });
    }

    // Generate batch ID
    const sourceBatchId = `email-${emailId}`;

    // Process attachments
    const result = await processEmailAttachments({
      importSetupId,
      attachments,
      sourceBatchId,
      isHistorical: setup.is_historical,
      accountId: setup.account_id,
      supabase,
      targetAccountId: setup.target_account_id,
      targetCreditCardId: setup.target_credit_card_id,
      templateId: setup.csv_mapping_template_id,
    });

    // Update setup with last fetch info
    await supabase
      .from('automatic_import_setups')
      .update({
        last_fetch_at: new Date().toISOString(),
        last_successful_fetch_at: result.errors.length === 0 ? new Date().toISOString() : undefined,
        last_error: result.errors.length > 0 ? result.errors.join('; ') : null,
        error_count: result.errors.length > 0 ? (setup.error_count || 0) + 1 : 0,
      })
      .eq('id', importSetupId);

    return NextResponse.json({
      success: result.errors.length === 0,
      processed: result.processed,
      queued: result.queued,
      errors: result.errors,
    }, { status: result.errors.length ? 500 : 200 });
  } catch (error: any) {
    console.error('Email import failed; provider retry required');
    return NextResponse.json(
      { error: 'Failed to process email import' },
      { status: 500 }
    );
  }
}

