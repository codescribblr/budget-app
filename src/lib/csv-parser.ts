import type { ParsedTransaction } from './import-types';
import { analyzeCSV, type CSVAnalysisResult } from './column-analyzer';
import { loadTemplate } from './mapping-templates';
import type { ColumnMapping } from './mapping-templates';
import { extractMerchant, generateTransactionHash, parseCSVWithMapping } from './csv-parser-helpers';
import { detectMapping } from './import/detect-mapping';
import type { AccountKind } from './import/direction';
import { FileReadError } from './import/files/errors';
import { readDelimited, trimTable } from './import/files/table';
import { decodeText } from './import/files/text';

// Re-export helper functions for backward compatibility
export { extractMerchant, generateTransactionHash };

export interface CSVParseOptions {
  skipTemplate?: boolean;
  targetAccountId?: number | null;
  targetCreditCardId?: number | null;
}
export interface CSVParseResult {
  transactions: ParsedTransaction[];
  templateId?: number;
  fingerprint?: string;
  dateFormat?: string | null;
}

/** What the person told us about the account, which settles most questions about signs. */
export const accountKind = (accountId?: number | null, cardId?: number | null): AccountKind => (cardId ? 'card' : accountId ? 'bank' : null);

/** Read a delimited text file into rows, without the lines a bank prints above the table. */
export async function readCSVRows(file: Blob): Promise<string[][]> {
  return trimTable(readDelimited(decodeText(new Uint8Array(await file.arrayBuffer()))));
}

/**
 * Parse CSV file with intelligent column detection
 * Returns transactions and template info if a template was used
 */
export async function parseCSVFile(file: File, options?: CSVParseOptions): Promise<CSVParseResult> {
  return parseTable(await readCSVRows(file), file.name, options);
}

/** The same steps for any table of rows, whether it came from a CSV or a spreadsheet. */
export async function parseTable(data: string[][], fileName: string, options: CSVParseOptions = {}): Promise<CSVParseResult> {
  if (data.length === 0) {
    throw new FileReadError('That file is empty.', 'empty');
  }

  const analysis: CSVAnalysisResult = analyzeCSV(data);
  let mapping: ColumnMapping | null = null;
  let templateId: number | undefined;

  if (!options.skipTemplate) {
    try {
      const template = await loadTemplate(analysis.fingerprint, options.targetAccountId, options.targetCreditCardId);
      if (template) {
        // Usage is counted when a batch is imported, not when a file is read.
        mapping = template.mapping;
        templateId = template.id;
      }
    } catch (error) {
      console.warn('Failed to load template:', error);
    }
  }

  mapping ??= detectMapping(data, analysis, accountKind(options.targetAccountId, options.targetCreditCardId)).mapping;
  return {
    transactions: await parseCSVWithMapping(data, mapping, fileName),
    templateId,
    fingerprint: analysis.fingerprint,
    dateFormat: mapping.dateFormat,
  };
}
