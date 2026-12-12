import type { Resend } from 'resend';
import { z } from 'zod';
import { APP_DOMAIN, APP_NAME } from '@/lib/branding';
import { receivedAttachments } from './attachments';

const contacts = new Set(['admin', 'support', 'help', 'hello', 'privacy'].map(name => `${name}@${APP_DOMAIN}`));
const email = z.email();

function mailbox(value: unknown) {
  if (typeof value !== 'string' || /[\r\n]/.test(value)) return null;
  const address = value.trim().match(/^[^<>@]*<([^<>]+)>$/)?.[1] || value.trim();
  return email.safeParse(address).success ? address.toLowerCase() : null;
}

type Recipients = { to: string[]; cc?: string[] | null; bcc?: string[] | null; received_for?: string[] };

// Use envelope recipients when available. Inspect every list before forwarding,
// including hidden recipients. Unknown local mail stays in the Receiving inbox.
export function contactRecipients(message: Recipients, domains: Set<string>) {
  const to = Array.isArray(message.to) ? message.to : [message.to];
  const delivered = message.received_for?.length ? message.received_for : to;
  if (!delivered.length) return null;
  const local = new Set<string>();
  for (const group of [to, message.cc ?? [], message.bcc ?? [], delivered]) {
    if (!Array.isArray(group)) return null;
    for (const value of group) {
      const address = mailbox(value);
      if (!address || /^setup[-_]/.test(address)) return null;
      const domain = address.split('@')[1];
      if (domain === APP_DOMAIN || domains.has(domain)) local.add(address);
    }
  }
  if (!local.size) return null;
  if ([...local].some(address => !contacts.has(address))) return [];
  return [...new Set(delivered.map(mailbox).filter((address): address is string => !!address && contacts.has(address)))];
}

function external(address: string, domains: Set<string>) {
  const domain = address.split('@')[1];
  return domain !== APP_DOMAIN && !domain.endsWith('.' + APP_DOMAIN) && !domains.has(domain);
}

export async function forwardContact(resend: Resend, emailId: string, domains: Set<string>) {
  const target = process.env.JARBACK_CONTACT_FORWARD_TO?.trim();
  if (!target) return 'ignored';
  if (!email.safeParse(target).success || !external(target.toLowerCase(), domains)) return 'failed';

  const { data, error } = await resend.emails.receiving.get(emailId, { html_format: 'cid' });
  if (error || data?.id !== emailId) return 'failed';
  const recipients = contactRecipients(data, domains);
  const sender = mailbox(data.from);
  if (!recipients?.length || !sender || !external(sender, domains) ||
      /^(mailer-daemon|postmaster)@/.test(sender)) return 'ignored';
  for (const [key, value] of Object.entries(data.headers || {})) {
    if (key.toLowerCase() === 'x-jarback-forwarded' ||
        (key.toLowerCase() === 'auto-submitted' && /^auto-replied\b/i.test(value.trim()))) return 'ignored';
  }

  const requested = data.reply_to?.length === 1 && mailbox(data.reply_to[0]);
  const replyTo = requested && external(requested, domains) && requested !== target.toLowerCase() ? requested : sender;
  const notice = `Forwarded to you by ${APP_NAME}\nFrom: ${sender}\nTo: ${recipients.join(', ')}` +
    (replyTo === sender ? '' : `\nReply-To: ${replyTo}`);
  const attachments = data.attachments.length ? await receivedAttachments(resend, emailId) : [];
  if (!attachments || attachments.length !== data.attachments.length) return 'failed';

  const result = await resend.emails.send({
    from: `${APP_NAME} forwarding <forward@${APP_DOMAIN}>`,
    to: [target],
    replyTo,
    headers: { 'X-Jarback-Forwarded': 'yes', 'Auto-Submitted': 'auto-generated' },
    subject: `[Jarback] ${(data.subject || '(no subject)').replace(/[\r\n]+/g, ' ')}`,
    text: `${notice}\n\n${data.text || ''}`,
    ...(data.html ? { html: `<pre style="white-space:pre-wrap">${notice}</pre><hr>${data.html}` } : {}),
    attachments,
  }, { idempotencyKey: `jarback-contact/${emailId}` });
  return result.error || !result.data?.id ? 'failed' : 'forwarded';
}
