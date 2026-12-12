import type { Resend } from 'resend';
import type { EmailAttachment } from '@/lib/automatic-imports/email-processor';

// Stable bytes keep a retried forward identical even when signed URLs rotate.
export async function receivedAttachments(resend: Resend, emailId: string) {
  const attachments: (EmailAttachment & { contentId?: string })[] = [];
  let after: string | undefined;
  const seenCursors = new Set<string>();
  do {
    const { data, error } = await resend.emails.receiving.attachments.list({ emailId, ...(after ? { after } : {}) });
    if (error || !data || !Array.isArray(data.data)) {
      return null;
    }
    for (const attachment of data.data) {
      if (!attachment.download_url) {
        return null;
      }
      const download = await fetch(attachment.download_url, { signal: AbortSignal.timeout(30_000) });
      if (!download.ok) {
        return null;
      }
      attachments.push({
        filename: attachment.filename || `attachment-${attachment.id}`,
        ...(attachment.content_id ? { contentId: attachment.content_id.replace(/^<|>$/g, '') } : {}),
        contentType: attachment.content_type || 'application/octet-stream',
        content: Buffer.from(await download.arrayBuffer()),
      });
    }
    after = data.has_more ? data.data.at(-1)?.id : undefined;
    if (data.has_more && (!after || seenCursors.has(after))) {
      return null;
    }
    if (after) seenCursors.add(after);
  } while (after);
  return attachments;
}
