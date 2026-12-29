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
  supabase: SupabaseClient;
}

/** Where these transactions belong, and the column mapping someone saved for this bank. */
async function readSetup(supabase: SupabaseClient, id: number) {
  const { data, error } = await supabase.from('automatic_import_setups').select('account_id, target_account_id, target_credit_card_id, is_historical, csv_mapping_template_id').eq('id', id).single();
  if (error) throw error;
  const template = data.csv_mapping_template_id ? await loadTemplateById(data.csv_mapping_template_id, supabase).catch(() => null) : null;
  return { budget: data.account_id as number, account: data.target_account_id as number | null, card: data.target_credit_card_id as number | null, isHistorical: Boolean(data.is_historical), template };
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
  const { importSetupId, attachments, sourceBatchId, supabase } = options;
  const errors: string[] = [];
  const statements = attachments.filter((attachment) => !isDecoration(attachment));
  let totalQueued = 0, position = 0;
  if (attachments.length && !statements.length) errors.push('This email had no statement attached, only pictures.');

  const queue = async (source: StatementSource, { budget, account, card, isHistorical, template }: Awaited<ReturnType<typeof readSetup>>) => {
    // Each account keeps its own batch, so its columns can be matched again without touching the
    // others. The name depends only on its place in the email, so a retry finds the same batch.
    const batchId = position++ ? `${sourceBatchId}-${position}` : sourceBatchId;
    const reading = readStatement(source, { kind: card ? 'card' : account ? 'bank' : null, template });
    const rowsToFix = reading.issues.filter((issue) => issue.kind === 'fix').length;
    if (!reading.transactions.length) {
      throw new Error(rowsToFix || !reading.ready ? 'We couldn’t tell which columns hold the date, description and amount. Upload this file on the Imports page to match them once.' : 'No transactions found.');
    }
    const isPdf = source.format === 'pdf', tasks = initializeProcessingTasks('email', true, isPdf);
    if (isPdf) tasks.pdf_to_csv = true;
    // Nobody was there to ask, so opening this import starts at the column page.
    if (!reading.ready || !reading.signsSure) tasks.csv_mapping = false;
    if (account || card) tasks.import_defaults_assignment = true;
    return queueTransactions({
      importSetupId,
      transactions: reading.transactions.map((row) => ({ ...row, account_id: account, credit_card_id: card })),
      sourceBatchId: batchId,
      isHistorical,
      accountId: budget,
      supabase,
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
      // Reading a long statement takes a while, and its account can move to another budget meanwhile. So this comes after.
      const setup = await readSetup(supabase, importSetupId);
      if (sources.length > 1 && (setup.account || setup.card)) errors.push(`${attachment.filename} covers ${sources.length} accounts, but this address is set up for one. Check the account on each import.`);
      for (const source of sources) totalQueued += await queue(source, setup);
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
