/**
 * Intelligent CSV column analyzer
 * Analyzes CSV structure to detect date, amount, description columns
 * Uses hybrid approach: header matching + content pattern analysis
 */

import { fuzzyMatchHeader, findBestFieldMatch, type FieldType } from './fuzzy-matching';
import { isDateColumn, isAmountColumn, isDescriptionColumn, isBalanceColumn } from './pattern-matchers';
import { detectDateFormat } from './date-parser';
import { dateOrder } from './import/files/dates';
import { parseMoney } from './import/files/money';
import { findBalanceColumn } from './import/direction';

export interface ColumnAnalysis {
  columnIndex: number;
  headerName: string;
  fieldType: 'date' | 'amount' | 'description' | 'debit' | 'credit' | 'balance' | 'unknown';
  confidence: number;
  sampleValues: string[];
  detectionMethod: 'header' | 'content' | 'hybrid';
}

export interface CSVAnalysisResult {
  columns: ColumnAnalysis[];
  hasHeaders: boolean;
  dateColumn: number | null;
  amountColumn: number | null;
  descriptionColumn: number | null;
  debitColumn: number | null;
  creditColumn: number | null;
  dateFormat: string | null;
  fingerprint: string;
}

/**
 * Analyze CSV data to detect column types
 */
export function analyzeCSV(data: string[][]): CSVAnalysisResult {
  if (data.length === 0) {
    throw new Error('CSV data is empty');
  }

  const hasHeaders = detectHeaders(data);
  const headers = hasHeaders ? data[0] : data[0].map((_, i) => `Column ${i + 1}`);
  const sampleRows = hasHeaders ? data.slice(1, Math.min(11, data.length)) : data.slice(0, Math.min(10, data.length));

  // Analyze each column
  const columns: ColumnAnalysis[] = headers.map((header, index) => {
    const values = sampleRows
      .map(row => row[index] || '')
      .filter(v => v.trim() !== '');

    return analyzeColumn(header, values, index, hasHeaders);
  });
  const rows = hasHeaders ? data.slice(1) : data;
  settleMoneyColumns(columns, rows, hasHeaders);
  settleDescription(columns, rows);

  // Find best matches for required fields
  const dateColumn = findBestMatch(columns, 'date');
  const amountColumn = findBestMatch(columns, 'amount');
  const descriptionColumn = findBestMatch(columns, 'description');
  const debitColumn = findBestMatch(columns, 'debit');
  const creditColumn = findBestMatch(columns, 'credit');

  // Detect date format
  let dateFormat: string | null = null;
  if (dateColumn !== null) {
    const dateValues = sampleRows
      .map(row => row[dateColumn] || '')
      .filter(v => v.trim() !== '');
    // One date such as 25/12 anywhere in the file means every date is day first.
    dateFormat = dateOrder(rows.map(row => row[dateColumn])) === 'dmy' ? 'dmy' : detectDateFormat(dateValues);
  }

  // Generate fingerprint - always use actual first row for consistency
  // This ensures the same CSV file always generates the same fingerprint
  // regardless of header detection results
  const fingerprint = generateFingerprint(data[0]);

  return {
    columns,
    hasHeaders,
    dateColumn,
    amountColumn,
    descriptionColumn,
    debitColumn,
    creditColumn,
    dateFormat,
    fingerprint,
  };
}

/**
 * Analyze a single column
 */
function analyzeColumn(
  header: string,
  values: string[],
  index: number,
  hasHeaders: boolean
): ColumnAnalysis {
  // Header-based scores (only if headers exist)
  const headerScores = hasHeaders
    ? {
        date: fuzzyMatchHeader(header, 'date'),
        amount: fuzzyMatchHeader(header, 'amount'),
        description: fuzzyMatchHeader(header, 'description'),
        debit: fuzzyMatchHeader(header, 'debit'),
        credit: fuzzyMatchHeader(header, 'credit'),
        balance: fuzzyMatchHeader(header, 'balance'),
      }
    : { date: 0, amount: 0, description: 0, debit: 0, credit: 0, balance: 0 };

  // Content-based scores
  const dateContent = isDateColumn(values);
  const amountContent = isAmountColumn(values);
  const descriptionContent = isDescriptionColumn(values);
  const balanceContent = isBalanceColumn(values);

  // Dynamic weighting: Give more weight to content when it's very clear
  // If content score is high (>0.8), trust it more than headers
  // This handles cases where headers are non-standard but data is obvious
  const maxContentScore = Math.max(
    dateContent.score,
    amountContent,
    descriptionContent,
    balanceContent
  );

  let headerWeight: number;
  let contentWeight: number;

  if (!hasHeaders) {
    // No headers: rely entirely on content
    headerWeight = 0;
    contentWeight = 1.0;
  } else if (maxContentScore >= 0.9) {
    // Very clear content (90%+ match): heavily favor content
    headerWeight = 0.2;
    contentWeight = 0.8;
  } else if (maxContentScore >= 0.7) {
    // Clear content (70%+ match): favor content
    headerWeight = 0.3;
    contentWeight = 0.7;
  } else {
    // Unclear content: favor headers
    headerWeight = 0.6;
    contentWeight = 0.4;
  }

  // Prefer "amount" over "debit"/"credit" when header doesn't clearly indicate debit/credit
  // Only use debit/credit if header strongly suggests it
  const debitCreditHeaderScore = Math.max(headerScores.debit, headerScores.credit);
  const useDebitCredit = debitCreditHeaderScore > 0.5;

  const combinedScores = {
    date: headerScores.date * headerWeight + dateContent.score * contentWeight,
    amount: headerScores.amount * headerWeight + amountContent * contentWeight,
    description: headerScores.description * headerWeight + descriptionContent * contentWeight,
    debit: useDebitCredit && headerScores.debit > headerScores.credit
      ? headerScores.debit * headerWeight + amountContent * contentWeight
      : 0,
    credit: useDebitCredit && headerScores.credit > headerScores.debit
      ? headerScores.credit * headerWeight + amountContent * contentWeight
      : 0,
    balance: headerScores.balance * headerWeight + balanceContent * contentWeight,
    unknown: 0,
  };

  // Find best match
  const entries = Object.entries(combinedScores) as [string, number][];
  const [fieldType, confidence] = entries.reduce((a, b) => (a[1] > b[1] ? a : b));

  // Determine detection method
  let detectionMethod: 'header' | 'content' | 'hybrid';
  if (!hasHeaders) {
    detectionMethod = 'content';
  } else if (headerScores[fieldType as keyof typeof headerScores] > 0.5) {
    detectionMethod = confidence > 0.7 ? 'hybrid' : 'header';
  } else {
    detectionMethod = 'content';
  }

  return {
    columnIndex: index,
    headerName: header,
    fieldType: confidence > 0.3 ? (fieldType as ColumnAnalysis['fieldType']) : 'unknown',
    confidence,
    sampleValues: values.slice(0, 3),
    detectionMethod,
  };
}

const balanceHeader = /\b(bal|balance|saldo|guthaben)\b/i;
const moneyHeader = /\b(amount|amt|debits?|credits?|withdrawals?|deposits?|money|paid|inflow|outflow|total|value|charges?)\b/i;

/**
 * A running balance looks exactly like an amount, and so does a check or card number. Sort them
 * out before choosing, or a file could import its balance as every purchase.
 */
function settleMoneyColumns(columns: ColumnAnalysis[], rows: string[][], hasHeaders: boolean) {
  const set = (column: ColumnAnalysis, fieldType: ColumnAnalysis['fieldType'], confidence = column.confidence) => {
    column.fieldType = fieldType;
    column.confidence = confidence;
  };
  const money = () => columns.filter(column => ['amount', 'debit', 'credit', 'balance'].includes(column.fieldType));
  for (const column of money()) {
    if (hasHeaders && balanceHeader.test(column.headerName) && !/\bamount\b/i.test(column.headerName)) set(column, 'balance');
    else if (column.fieldType === 'balance') set(column, 'amount');
  }
  for (const column of money()) {
    if (column.fieldType === 'balance' || (hasHeaders && moneyHeader.test(column.headerName.replace(/_/g, ' ')))) continue;
    const values = rows.map(row => row[column.columnIndex]?.trim() ?? '').filter(Boolean);
    if (values.length && values.every(value => /^#?\d+$/.test(value))) set(column, 'unknown', Math.min(column.confidence, 0.4));
  }
  const open = columns.filter(column => column.fieldType === 'amount');
  if (open.length < 2 || columns.some(column => column.fieldType === 'balance') || columns.some(column => column.fieldType === 'debit')) return;
  if (hasHeaders && open.filter(column => moneyHeader.test(column.headerName.replace(/_/g, ' '))).length === 1) return;
  const running = findBalanceColumn(rows, open.map(column => column.columnIndex));
  if (running) set(columns[running.balance], 'balance');
  const left = columns.filter(column => column.fieldType === 'amount');
  if (left.length !== 2 || hasHeaders) return;
  // Two unnamed money columns that are never both filled are money out and money in.
  const [first, second] = left.map(column => column.columnIndex);
  const filled = (row: string[], index: number) => !!parseMoney(row[index])?.value;
  if (rows.some(row => filled(row, first) && filled(row, second))) return;
  const firstCount = rows.filter(row => filled(row, first)).length, secondCount = rows.filter(row => filled(row, second)).length;
  if (!firstCount || !secondCount) return;
  set(columns[first], firstCount >= secondCount ? 'debit' : 'credit');
  set(columns[second], firstCount >= secondCount ? 'credit' : 'debit');
}

/** Prefer the column that names the payee and is filled in on every row. An empty memo column helps nobody. */
function settleDescription(columns: ColumnAnalysis[], rows: string[][]) {
  const texts = columns.filter(column => column.fieldType === 'description');
  if (texts.length < 2) return;
  for (const column of texts) {
    const filled = rows.filter(row => row[column.columnIndex]?.trim()).length / Math.max(1, rows.length);
    if (filled < 0.8) column.confidence *= filled;
  }
}

/**
 * Find the best matching column for a field type
 */
function findBestMatch(columns: ColumnAnalysis[], fieldType: string): number | null {
  const matches = columns.filter(c => c.fieldType === fieldType);
  if (matches.length === 0) return null;

  const best = matches.reduce((a, b) => (a.confidence > b.confidence ? a : b));
  return best.confidence > 0.5 ? best.columnIndex : null;
}

/**
 * Detect if first row contains headers
 */
function detectHeaders(data: string[][]): boolean {
  if (data.length < 2) return true; // Only one row, assume headers

  const firstRow = data[0];
  const secondRow = data[1];

  if (!secondRow) return true;

  // Check if first row has mostly text and second row has numbers/dates
  const firstRowNumeric = firstRow.filter(v => {
    const cleaned = v.trim().replace(/[$,\s()]/g, '');
    return !isNaN(parseFloat(cleaned)) && cleaned !== '';
  }).length;

  const secondRowNumeric = secondRow.filter(v => {
    const cleaned = v.trim().replace(/[$,\s()]/g, '');
    return !isNaN(parseFloat(cleaned)) && cleaned !== '';
  }).length;

  // If second row has significantly more numbers, first row is likely headers
  return secondRowNumeric > firstRowNumeric;
}

/**
 * Generate fingerprint for CSV format
 * Used to match against saved templates
 * 
 * IMPORTANT: This uses the actual first row data, not detected headers.
 * This ensures consistent fingerprinting regardless of header detection results.
 * 
 * @param firstRow - The first row of the CSV (actual data, not normalized headers)
 */
function generateFingerprint(firstRow: string[]): string {
  // Normalize the first row: lowercase, trim, and handle empty values
  const normalized = firstRow.map(cell => (cell || '').trim().toLowerCase());
  const str = normalized.join('|');
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32bit integer
  }
  return `${firstRow.length}-${Math.abs(hash).toString(16)}`;
}


