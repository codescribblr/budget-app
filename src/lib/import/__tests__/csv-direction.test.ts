import { beforeEach, describe, expect, it, vi } from 'vitest';
import Papa from 'papaparse';

const { loadTemplate } = vi.hoisted(() => ({ loadTemplate: vi.fn() }));
vi.mock('@/lib/mapping-templates', () => ({ loadTemplate }));

import { analyzeCSV } from '@/lib/column-analyzer';
import { parseCSVFile } from '@/lib/csv-parser';
import { parseCSVWithMapping } from '@/lib/csv-parser-helpers';
import { detectMapping } from '@/lib/import/detect-mapping';
import type { ColumnMapping } from '@/lib/mapping-templates';

// Every row in this file is invented.
const csv = (...lines: string[]) => lines.join('\n');
const read = (text: string) => Papa.parse(text).data as string[][];
const parse = async (text: string, skipTemplate = true) =>
  (await parseCSVFile(new File([text], 'activity.csv'), { skipTemplate })).transactions;
const types = async (text: string) =>
  Object.fromEntries((await parse(text)).map(t => [t.description, t.transaction_type]));

const mostlySpending = csv(
  'Date,Description,Amount',
  '12/01/2026,GROCERY STORE,-45.20',
  '12/02/2026,PAYROLL DEPOSIT,1500.00',
  '12/03/2026,COFFEE SHOP,-12.00',
  '12/04/2026,ELECTRIC BILL,-80.00',
);
const mostlySpendingTypes = {
  'GROCERY STORE': 'expense', 'PAYROLL DEPOSIT': 'income', 'COFFEE SHOP': 'expense', 'ELECTRIC BILL': 'expense',
};
const cardPurchases = csv(
  'Date,Description,Amount',
  '12/01/2026,GROCERY STORE,45.20',
  '12/02/2026,PAYMENT THANK YOU,-200.00',
  '12/03/2026,COFFEE SHOP,12.00',
  '12/04/2026,BOOK STORE,30.00',
);
const cardPurchaseTypes = {
  'GROCERY STORE': 'expense', 'PAYMENT THANK YOU': 'income', 'COFFEE SHOP': 'expense', 'BOOK STORE': 'expense',
};

beforeEach(() => loadTemplate.mockReset());

describe('checking files where spending is negative', () => {
  it('reads a mostly-spending file', async () => {
    const transactions = await parse(mostlySpending);
    expect(transactions.map(t => [t.date, t.description, t.amount, t.transaction_type])).toEqual([
      ['2026-12-01', 'GROCERY STORE', 45.2, 'expense'],
      ['2026-12-02', 'PAYROLL DEPOSIT', 1500, 'income'],
      ['2026-12-03', 'COFFEE SHOP', 12, 'expense'],
      ['2026-12-04', 'ELECTRIC BILL', 80, 'expense'],
    ]);
  });

  it('reads amounts in parentheses', async () => {
    expect(await types(mostlySpending.replace(/-(\d+\.\d\d)/g, '($1)'))).toEqual(mostlySpendingTypes);
  });

  it('does not mistake dashes in dates for a type column', async () => {
    expect(await types(mostlySpending.replace(/12\/(\d\d)\/2026/g, '2026-12-$1'))).toEqual(mostlySpendingTypes);
  });

  it('does not mistake descriptions that mention debit cards for a type column', async () => {
    expect(await types(csv(
      'Date,Description,Amount',
      '12/01/2026,DEBIT CARD GROCERY STORE,-45.20',
      '12/02/2026,DIRECT DEPOSIT EXAMPLE CO,1500.00',
      '12/03/2026,DEBIT CARD COFFEE SHOP,-12.00',
      '12/04/2026,DEBIT CARD HARDWARE STORE,-80.00',
    ))).toEqual({
      'DEBIT CARD GROCERY STORE': 'expense', 'DIRECT DEPOSIT EXAMPLE CO': 'income',
      'DEBIT CARD COFFEE SHOP': 'expense', 'DEBIT CARD HARDWARE STORE': 'expense',
    });
  });

  it('does not mistake other columns that contain type-like text for a type column', async () => {
    expect(await types(csv(
      'Date,Description,Amount,City,Reference',
      '12/01/2026,GROCERY STORE,-45.20,Crestview,10-001',
      '12/02/2026,PAYROLL DEPOSIT,1500.00,Crestview,10-002',
      '12/03/2026,COFFEE SHOP,-12.00,Crestview,10-003',
      '12/04/2026,ELECTRIC BILL,-80.00,Crestview,10-004',
    ))).toEqual(mostlySpendingTypes);
  });

  it('is not turned around by one stray refund or deposit-like purchase', async () => {
    expect(await types(csv(
      'Date,Description,Amount',
      '12/01/2026,TAX REFUND HELPERS,-45.20',
      '12/02/2026,HOTEL DEPOSIT,-90.00',
      '12/03/2026,COFFEE SHOP,-12.00',
      '12/04/2026,ELECTRIC BILL,-80.00',
    ))).toEqual({
      'TAX REFUND HELPERS': 'expense', 'HOTEL DEPOSIT': 'expense', 'COFFEE SHOP': 'expense', 'ELECTRIC BILL': 'expense',
    });
  });
});

describe('files with close counts', () => {
  it('uses deposit wording when purchases and deposits are even', async () => {
    expect(await types(csv(
      'Date,Description,Amount',
      '12/01/2026,GROCERY STORE,-45.20',
      '12/02/2026,PAYROLL EXAMPLE CO,1500.00',
      '12/03/2026,COFFEE SHOP,-12.00',
      '12/04/2026,MOBILE DEPOSIT,80.00',
    ))).toEqual({
      'GROCERY STORE': 'expense', 'PAYROLL EXAMPLE CO': 'income', 'COFFEE SHOP': 'expense', 'MOBILE DEPOSIT': 'income',
    });
  });

  it('is not misled by an outgoing payment', async () => {
    expect(await types(csv(
      'Date,Description,Amount',
      '12/01/2026,CARD PAYMENT,-200.00',
      '12/02/2026,PAYROLL EXAMPLE CO,1500.00',
      '12/03/2026,LOAN PAYMENT,-150.00',
      '12/04/2026,TRANSFER FROM SAVINGS,80.00',
    ))).toEqual({
      'CARD PAYMENT': 'expense', 'PAYROLL EXAMPLE CO': 'income', 'LOAN PAYMENT': 'expense', 'TRANSFER FROM SAVINGS': 'income',
    });
  });

  it('reads the other direction when deposits are the negative rows', async () => {
    expect(await types(csv(
      'Date,Description,Amount',
      '12/01/2026,GROCERY STORE,45.20',
      '12/02/2026,PAYROLL EXAMPLE CO,-1500.00',
      '12/03/2026,COFFEE SHOP,12.00',
      '12/04/2026,MOBILE DEPOSIT,-80.00',
    ))).toEqual({
      'GROCERY STORE': 'expense', 'PAYROLL EXAMPLE CO': 'income', 'COFFEE SHOP': 'expense', 'MOBILE DEPOSIT': 'income',
    });
  });

  it('keeps a card file as a card when payments and refunds match purchases', async () => {
    expect(await types(csv(
      'Date,Description,Amount',
      '12/01/2026,GROCERY STORE,45.20',
      '12/02/2026,PAYMENT RECEIVED,-200.00',
      '12/03/2026,COFFEE SHOP,12.00',
      '12/04/2026,SHOE STORE REFUND,-30.00',
    ))).toEqual({
      'GROCERY STORE': 'expense', 'PAYMENT RECEIVED': 'income', 'COFFEE SHOP': 'expense', 'SHOE STORE REFUND': 'income',
    });
  });

  it('asks when nothing in the file helps', () => {
    const data = read(csv(
      'Date,Description,Amount',
      '12/01/2026,ALPHA,45.20', '12/02/2026,BRAVO,-20.00', '12/03/2026,CHARLIE,12.00', '12/04/2026,DELTA,-30.00',
    ));
    expect(detectMapping(data, analyzeCSV(data)).signsSure).toBe(false);
  });
});

describe('card files where purchases are positive', () => {
  it('reads purchases as spending and the payment as money in', async () => {
    expect(await types(cardPurchases)).toEqual(cardPurchaseTypes);
  });

  it('works with ISO dates', async () => {
    expect(await types(cardPurchases.replace(/12\/(\d\d)\/2026/g, '2026-12-$1'))).toEqual(cardPurchaseTypes);
  });

  it('reads a quiet month with more payments and refunds than purchases', async () => {
    expect(await types(csv(
      'Date,Description,Amount',
      '12/01/2026,ONLINE PAYMENT - THANK YOU,-200.00',
      '12/02/2026,SHOE STORE REFUND,-30.00',
      '12/03/2026,COFFEE SHOP,12.00',
      '12/04/2026,AUTOMATIC PAYMENT - THANK YOU,-90.00',
    ))).toEqual({
      'ONLINE PAYMENT - THANK YOU': 'income', 'SHOE STORE REFUND': 'income',
      'COFFEE SHOP': 'expense', 'AUTOMATIC PAYMENT - THANK YOU': 'income',
    });
  });
});

describe('files with no header row', () => {
  const body = (text: string) => text.split('\n').slice(1).join('\n');

  it('reads a checking file, including its first row', async () => {
    expect(await types(body(mostlySpending))).toEqual(mostlySpendingTypes);
  });

  it('reads a card file, including its first row', async () => {
    expect(await types(body(cardPurchases))).toEqual(cardPurchaseTypes);
  });

  it('reads date, amount, marker, blank, description order', async () => {
    expect(await types(csv(
      '12/01/2026,-45.20,*,,GROCERY STORE',
      '12/02/2026,1500.00,*,,PAYROLL DEPOSIT',
      '12/03/2026,-12.00,*,,COFFEE SHOP',
      '12/04/2026,-80.00,*,,ELECTRIC BILL',
    ))).toEqual(mostlySpendingTypes);
  });
});

describe('columns that state the direction', () => {
  const expected = { 'GROCERY STORE': 'expense', 'EXAMPLE CO': 'income', 'COFFEE SHOP': 'expense' };

  it.each([
    ['unsigned amounts', ['45.20', '1500.00', '12.00']],
    ['signed amounts', ['-45.20', '1500.00', '-12.00']],
  ])('uses a type column with %s, whatever the date format', async (_, [first, second, third]) => {
    for (const date of ['12/01/2026', '2026-12-01']) {
      expect(await types(csv(
        'Date,Description,Amount,Type',
        `${date},GROCERY STORE,${first},DEBIT`, `${date},EXAMPLE CO,${second},CREDIT`, `${date},COFFEE SHOP,${third},DEBIT`,
      ))).toEqual(expected);
    }
  });

  it('uses a type column that is also the only description', async () => {
    const transactions = await parse(csv(
      'Date,Type,Amount', '12/01/2026,WITHDRAWAL,45.20', '12/02/2026,DEPOSIT,1500.00', '12/03/2026,WITHDRAWAL,12.00',
    ));
    expect(transactions.map(t => t.transaction_type)).toEqual(['expense', 'income', 'expense']);
  });

  it('does not treat stores as types when every amount is positive', async () => {
    expect(await types(csv(
      'Date,Description,Amount', '12/01/2026,CHECKS UNLIMITED,45.20', '12/02/2026,DEPOSIT REFUND CO,15.00', '12/03/2026,COFFEE SHOP,12.00', '12/04/2026,BOOK STORE,9.00',
    ))).toEqual({ 'CHECKS UNLIMITED': 'expense', 'DEPOSIT REFUND CO': 'expense', 'COFFEE SHOP': 'expense', 'BOOK STORE': 'expense' });
  });

  it('goes by the signs when a type column never says credit or debit in a way we can read', async () => {
    expect(await types(csv(
      'Date,Description,Amount,Type',
      '12/01/2026,GROCERY STORE,-45.20,Debit Card', '12/02/2026,EXAMPLE CO,1500.00,ACH Credit', '12/03/2026,COFFEE SHOP,-12.00,Debit Card',
    ))).toEqual(expected);
  });

  it('uses separate debit and credit columns', async () => {
    expect(await types(csv(
      'Date,Description,Debit,Credit',
      '12/01/2026,GROCERY STORE,45.20,', '12/02/2026,EXAMPLE CO,,1500.00', '12/03/2026,COFFEE SHOP,12.00,',
    ))).toEqual(expected);
  });
});

describe('choices that outrank detection', () => {
  const mapping = (amountSignConvention: ColumnMapping['amountSignConvention']): ColumnMapping => ({
    dateColumn: 0, descriptionColumn: 1, amountColumn: 2, debitColumn: null, creditColumn: null,
    transactionTypeColumn: null, statusColumn: null, amountSignConvention, dateFormat: 'MM/DD/YYYY', hasHeaders: true,
  });

  it('keeps the convention in a saved template', async () => {
    loadTemplate.mockResolvedValue({ id: 7, mapping: mapping('positive_is_expense') });
    const transactions = await parse(mostlySpending, false);
    expect(transactions.map(t => t.transaction_type)).toEqual(['income', 'expense', 'income', 'income']);
  });

  it('starts the mapping screen from the same answer and lets a manual choice replace it', async () => {
    const data = read(mostlySpending);

    // The screen passes its selected convention straight to this parser.
    const chosen = await parseCSVWithMapping(data, mapping('positive_is_expense'), 'checking.csv');
    expect(chosen.map(t => t.transaction_type)).toEqual(['income', 'expense', 'income', 'income']);
  });
});
