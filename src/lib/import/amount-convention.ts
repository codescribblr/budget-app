import type { CSVAnalysisResult } from '../column-analyzer';
import { parseAmount, readTransactionType } from '../csv-parser-helpers';

/**
 * Works out how a CSV without a saved template marks money in and money out. The parser and the
 * column mapping screen share this, so the screen starts from what an automatic import would do.
 */
type Analysis = Pick<CSVAnalysisResult, 'columns' | 'hasHeaders' | 'dateColumn' | 'amountColumn' | 'descriptionColumn'>;

const SAMPLE_ROWS = 20;
/** One side has to outnumber the other by this much before the counts settle it. */
const CLEAR_MAJORITY = 1.5;

const TYPE_PATTERNS = ['CREDIT', 'DEBIT', 'CR', 'DB', 'INCOME', 'EXPENSE', 'DEPOSIT', 'WITHDRAWAL', '+', '-'];

/** Money coming back to a card. Bank accounts word their own card payments differently. */
const CARD_CREDIT = /\bREFUND|PAYMENT.*THANK YOU|THANK YOU.*PAYMENT|PAYMENT RECEIVED/i;
const MONEY_IN = /\b(?:PAYROLL|SALARY|DIR(?:ECT)? ?DEP|DEPOSIT)/i;
const MONEY_OUT = /\b(?:WITHDRAWAL|PURCHASE)\b/i;
/** Wording that turns the hints above around, such as a deposit fee or a returned purchase. */
const UNCLEAR = /\b(?:FEES?|RETURN(?:ED)?|REVERSAL|(?:SECURITY|SAFE) DEPOSIT)\b/i;

const dataRows = (data: string[][], hasHeaders: boolean) => (hasHeaders ? data.slice(1) : data);

/**
 * Find a column that says whether each row is money in or out (credit/debit/income/expense).
 *
 * Dates and amounts are never that column, even though "2026-12-01" and "-45.20" contain a "-".
 * Descriptions mention deposits and debit cards in passing, so they only count when the whole
 * value is a type. Any other column needs at least one value the parser can read as a type;
 * without one, every row would fall back to its sign anyway.
 */
export function detectTransactionTypeColumn(data: string[][], analysis: Analysis): number | null {
  const rows = dataRows(data, analysis.hasHeaders);

  for (const { columnIndex } of analysis.columns ?? []) {
    if (columnIndex === analysis.dateColumn || columnIndex === analysis.amountColumn) continue;

    const valuesIn = (from: string[][]) => from.map(row => row?.[columnIndex]?.trim().toUpperCase()).filter(Boolean);
    const values = valuesIn(rows.slice(0, SAMPLE_ROWS));
    const matches = values.filter(value => columnIndex === analysis.descriptionColumn
      ? readTransactionType(value) !== null
      : TYPE_PATTERNS.some(pattern => value.includes(pattern)));

    if (values.length >= 3 && matches.length / values.length >= 0.7
      && valuesIn(rows).some(value => readTransactionType(value) !== null)) {
      return columnIndex;
    }
  }

  return null;
}

/**
 * Decide what the sign of a single amount column means.
 *
 * Mostly negative amounts are spending on a bank account ('positive_is_income'); mostly positive
 * amounts are purchases on a card ('positive_is_expense'). When the counts are close, or there are
 * too few rows to count, descriptions decide, and with no hints the file is read as a card.
 *
 * A plain "payment" is deliberately not a hint: it is money in on a card and money out of a bank
 * account, and both usually export it as a negative amount.
 */
export function detectAmountSignConvention(
  data: string[][],
  analysis: Analysis
): 'positive_is_expense' | 'positive_is_income' {
  const { amountColumn, descriptionColumn, hasHeaders } = analysis;
  if (amountColumn === null) return 'positive_is_expense';

  let negatives = 0;
  let positives = 0;
  let negativeCardCredits = 0;
  // Above zero when money in is positive, below zero when money in is negative.
  let hints = 0;

  for (const row of dataRows(data, hasHeaders).slice(0, SAMPLE_ROWS)) {
    const amount = parseAmount(row?.[amountColumn] ?? '');
    if (amount === 0) continue;
    if (amount < 0) negatives++;
    else positives++;

    const description = descriptionColumn === null ? '' : row[descriptionColumn] ?? '';
    if (UNCLEAR.test(description)) continue;
    const sign = Math.sign(amount);
    const cardCredit = CARD_CREDIT.test(description);
    if (cardCredit && amount < 0) negativeCardCredits++;
    if (cardCredit || MONEY_IN.test(description)) hints += sign;
    else if (MONEY_OUT.test(description)) hints -= sign;
  }

  if (negatives + positives >= 3) {
    if (positives > negatives * CLEAR_MAJORITY) return 'positive_is_expense';
    if (negatives > positives * CLEAR_MAJORITY) {
      // A quiet month on a card can hold more payments and refunds than purchases.
      return negativeCardCredits * 2 > negatives ? 'positive_is_expense' : 'positive_is_income';
    }
  }

  return hints > 0 ? 'positive_is_income' : 'positive_is_expense';
}
