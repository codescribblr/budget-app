/**
 * Email Processor for Automatic Imports
 * Reads statements attached to an email with the same reader the upload page uses, so every file
 * type works in both places and unreadable rows are never dropped without a trace.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { FileReadError } from '../import/files/errors';
import { openStatement, readStatement, type PdfReply, type StatementSource } from '../import/statement';
import { generateAutomaticMappingName } from '../mapping-name-generator';
import { loadTemplateById } from '../mapping-templates';
import { parsePDFFile } from '../pdf-parser';
import { initializeProcessingTasks } from '../processing-tasks';
import { queueTransactions } from './queue-manager';

export interface EmailAttachment {
  filename: string;
  contentType: string;
  content: Buffer | string;
}

export interface ProcessEmailOptions {
  importSetupId: number;
  attachments: EmailAttachment[];
  sourceBatchId: string;
  isHistorical?: boolean;
  accountId?: number; // Optional: provide accountId for webhook contexts
  supabase?: SupabaseClient; // Optional: provide supabase client for webhook contexts
  /** Where the setup says these transactions belong. */
  targetAccountId?: number | null;
  targetCreditCardId?: number | null;
  /** The mapping saved the last time someone matched this bank's columns. */
  templateId?: number | null;
}

/** Logos, signatures and calendar invites come along with most bank emails. They are not statements. */
const isDecoration = ({ filename, contentType }: EmailAttachment) =>
  /^(?:image|audio|video)\//i.test(contentType) || /^text\/(?:html|calendar|x-vcard|vcard)/i.test(contentType) || /\.(?:png|jpe?g|gif|svg|webp|ics|vcf|p7s|asc|html?)$/i.test(filename);

function toFile({ filename, contentType, content }: EmailAttachment): File {
  // Text arrives as it is. A PDF sent as text is base64.
  const bytes = typeof content === 'string' ? Buffer.from(content, contentType === 'application/pdf' || /\.pdf$/i.test(filename) ? 'base64' : 'utf-8') : content;
  return new File([new Uint8Array(bytes)], filename, { type: contentType });
}

async function readPdf(file: File): Promise<PdfReply> {
  const result = await parsePDFFile(file);
  if (!result.account) throw new FileReadError(result.error ?? 'We couldn’t read that PDF.');
  return { account: result.account };
}

/**
 * Process email attachments and queue transactions
 */
export async function processEmailAttachments(options: ProcessEmailOptions): Promise<{
  processed: number;
  queued: number;
  errors: string[];
}> {
  const { importSetupId, attachments, sourceBatchId, isHistorical = false, targetAccountId = null, targetCreditCardId = null } = options;
  const errors: string[] = [];
  const statements = attachments.filter((attachment) => !isDecoration(attachment));
  let totalQueued = 0, position = 0;
  if (attachments.length && !statements.length) errors.push('This email had no statement attached, only pictures.');
  const template = options.templateId && options.supabase ? await loadTemplateById(options.templateId, options.supabase).catch(() => null) : null;

  const queue = async (source: StatementSource) => {
    // Each account keeps its own batch, so its columns can be matched again without touching the
    // others. The name depends only on its place in the email, so a retry finds the same batch.
    const batchId = position++ ? `${sourceBatchId}-${position}` : sourceBatchId;
    const reading = readStatement(source, { kind: targetCreditCardId ? 'card' : targetAccountId ? 'bank' : null, template });
    const rowsToFix = reading.issues.filter((issue) => issue.kind === 'fix').length;
    if (!reading.transactions.length) {
      throw new Error(rowsToFix || !reading.ready ? 'We couldn’t tell which columns hold the date, description and amount. Upload this file on the Imports page to match them once.' : 'No transactions found.');
    }
    const isPdf = source.format === 'pdf', tasks = initializeProcessingTasks('email', true, isPdf);
    if (isPdf) tasks.pdf_to_csv = true;
    // Nobody was there to ask, so opening this import starts at the column page.
    if (!reading.ready || !reading.signsSure) tasks.csv_mapping = false;
    if (targetAccountId || targetCreditCardId) tasks.import_defaults_assignment = true;
    return queueTransactions({
      importSetupId,
      transactions: reading.transactions.map((row) => ({ ...row, account_id: targetAccountId, credit_card_id: targetCreditCardId })),
      sourceBatchId: batchId,
      isHistorical,
      accountId: options.accountId,
      supabase: options.supabase,
      csvData: source.rows,
      csvAnalysis: { ...reading.analysis, acceptedRows: source.accepted, rowsToFix, notes: reading.warnings },
      csvFingerprint: reading.analysis.fingerprint,
      csvMappingTemplateId: reading.template?.id,
      csvFileName: source.label ? `${source.fileName} (${source.label})` : source.fileName,
      csvMappingName: reading.template?.templateName ?? generateAutomaticMappingName(reading.analysis, source.fileName),
      processingTasks: tasks,
    });
  };

  for (const attachment of statements) {
    try {
      const sources = await openStatement(toFile(attachment), readPdf);
      if (sources.length > 1 && (targetAccountId || targetCreditCardId)) errors.push(`${attachment.filename} covers ${sources.length} accounts, but this address is set up for one. Check the account on each import.`);
      for (const source of sources) totalQueued += await queue(source);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      errors.push(`Error processing ${attachment.filename}: ${errorMessage}`);
      console.error('Error processing an emailed attachment:', error);
    }
  }

  return {
    processed: attachments.length,
    queued: totalQueued,
    errors,
  };
}
