/**
 * PDF Parser for Bank Statements
 * Pulls the words and their positions out of a PDF, then reads them as transactions.
 * Note: This module must only be used server-side (in API routes)
 */
import type { ParsedTransaction } from './import-types';
import { accountLabel, buildAccount, type FileAccount } from './import/files/accounts';
import { linesFromText, readStatementLines, type PdfCell, type PdfLine, type PdfReading } from './import/files/pdf-lines';

export type PDFProblem = 'locked' | 'scanned' | 'unrecognized' | 'damaged';
export interface PDFParseResult {
  transactions: ParsedTransaction[];
  success: boolean;
  error?: string;
  problem?: PDFProblem;
  /** The account, its table of rows, and whether the rows add up to the printed balances. */
  account?: FileAccount;
  balanced?: boolean | null;
}

interface TextItem { str: string; width: number; transform: number[] }

/** Rebuild lines and columns. PDF text arrives in drawing order, often a few letters at a time. */
export function layoutPage(items: TextItem[], page: number): PdfLine[] {
  const pieces = items.filter(item => item.str.trim() && Math.abs(item.transform[1]) < 0.01)
    .map(item => ({ text: item.str.replace(/\s+/g, ' '), left: item.transform[4], right: item.transform[4] + item.width, y: item.transform[5], size: Math.abs(item.transform[3]) || 8 }));
  const lines: { y: number; size: number; pieces: typeof pieces }[] = [];
  for (const piece of pieces.sort((a, b) => b.y - a.y || a.left - b.left)) {
    const line = lines[lines.length - 1];
    if (line && line.y - piece.y < Math.min(line.size, piece.size) * 0.45) line.pieces.push(piece);
    else lines.push({ y: piece.y, size: piece.size, pieces: [piece] });
  }
  const top = lines[0]?.y ?? 0;
  return lines.map(line => {
    const cells: PdfCell[] = [];
    for (const piece of line.pieces.sort((a, b) => a.left - b.left)) {
      const last = cells[cells.length - 1], text = piece.text.trim();
      const gap = last ? piece.left + (piece.text.length - piece.text.trimStart().length) * piece.size * 0.25 - last.right : 0;
      // Bold text is sometimes drawn twice in the same place.
      if (last && last.text.endsWith(text) && piece.right <= last.right + 1 && gap < -1) continue;
      if (!last || gap > piece.size * 0.9) cells.push({ text, left: piece.left, right: piece.right });
      else {
        last.text += (gap > piece.size * 0.12 || /^\s/.test(piece.text) ? ' ' : '') + text;
        last.right = Math.max(last.right, piece.right);
      }
    }
    return { cells, page, top: top - line.y };
  });
}

const failure = (problem: PDFProblem, error: string): PDFParseResult => ({ transactions: [], success: false, problem, error });

/**
 * Parse PDF file and extract transactions
 */
export async function parsePDFFile(file: File): Promise<PDFParseResult> {
  const lines: PdfLine[] = [];
  try {
    // PDF.js expects Uint8Array slice semantics. A Node Buffer may share its
    // sliced storage and corrupt parsing depending on how the upload was allocated.
    const bytes = new Uint8Array(await file.arrayBuffer());

    // Avoid the debug entry point and preserve native loading of PDF.js workers
    // in the standalone server.
    const pdfParse = require('pdf-parse/lib/pdf-parse.js');
    let page = 0;
    await pdfParse(bytes, {
      pagerender: async (data: { getTextContent: (options: object) => Promise<{ items: TextItem[] }> }) => {
        const { items } = await data.getTextContent({ normalizeWhitespace: true, disableCombineTextItems: false });
        lines.push(...layoutPage(items, page++));
        return '';
      },
    });
  } catch (error) {
    if ((error as { name?: string })?.name === 'PasswordException') {
      return failure('locked', 'That PDF is locked with a password. Open it, save or print a copy without the password, then upload the copy.');
    }
    console.error('Error parsing PDF:', error instanceof Error ? error.message : error);
    return failure('damaged', 'That PDF looks damaged or only partly downloaded. Try downloading it again.');
  }
  if (lines.reduce((sum, line) => sum + line.cells.reduce((length, cell) => length + cell.text.length, 0), 0) < 40) {
    return failure('scanned', 'That PDF is a picture of a statement, so there’s no text to read. Download the statement from your bank’s website instead of scanning it.');
  }
  return finish(readStatementLines(lines, new Date().toISOString().slice(0, 10)));
}

function finish(reading: PdfReading): PDFParseResult {
  const { records, kind, last4, balance, balanced, gap } = reading;
  if (records.length === 0) {
    return failure('unrecognized', 'We couldn’t find any transactions in that PDF.');
  }
  const subtype = kind === 'card' ? 'card' as const : kind === 'bank' ? 'checking' as const : null;
  const account = buildAccount({ key: 'pdf', label: accountLabel(subtype, last4), kind, subtype, last4, bank: null, balance }, records, {
    // When every row together explains the change in balance, two identical rows really are two purchases.
    proven: balanced === true,
    warnings: gap ? [`These transactions don’t add up to the balances printed on the statement. They’re off by ${Math.abs(gap).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}, so one may be missing or misread. Compare this list with your statement.`] : [],
  });
  return { transactions: account.transactions, success: true, account, balanced };
}

/**
 * Parse transactions from statement text with columns separated by wide gaps
 */
export function parseTransactionsFromText(text: string, _fileName?: string): ParsedTransaction[] {
  return finish(readStatementLines(linesFromText(text), new Date().toISOString().slice(0, 10))).transactions;
}
