import { cents } from '@/lib/new-look';
import { ExternalApiValidationError } from './query-helpers';

export type ExternalCreateTransactionBody = {
  description?: string;
  amount?: unknown;
  date?: string;
  account_id?: number | null;
  credit_card_id?: number | null;
  category_id?: number | null;
  merchant?: string | null;
  transaction_type?: 'income' | 'expense';
  is_historical?: boolean;
  notes?: string | null;
  splits?: Array<{ category_id?: unknown; amount?: unknown }>;
};

export type ExternalSplitInsert = {
  category_id: number;
  amount: number;
};

/** What save_transaction_command takes. It adds up the total from the splits. */
export type ExternalTransactionCreate = {
  description: string;
  date: string;
  account_id: number | null;
  credit_card_id: number | null;
  transaction_type: 'income' | 'expense';
  is_historical: boolean;
  splits: ExternalSplitInsert[];
};

export function parsePositiveAmount(value: unknown, label: string): number {
  const amount = cents(Math.abs(Number(value))) / 100;
  if (!Number.isFinite(amount) || amount === 0) {
    throw new ExternalApiValidationError(`${label} must be a non-zero number`);
  }
  return amount;
}

export function parseCategoryId(value: unknown, label: string): number {
  const categoryId = Number(value);
  if (!Number.isInteger(categoryId) || categoryId <= 0) {
    throw new ExternalApiValidationError(`${label} must be a positive integer`);
  }
  return categoryId;
}

export function parseSplits(splits: Array<{ category_id?: unknown; amount?: unknown }>): ExternalSplitInsert[] {
  return splits.map((split, index) => ({
    category_id: parseCategoryId(split?.category_id, `splits[${index}].category_id`),
    amount: parsePositiveAmount(split?.amount, `splits[${index}].amount`),
  }));
}

export function buildExternalTransactionCreate(body: ExternalCreateTransactionBody): ExternalTransactionCreate {
  if (!body.description?.trim() || !body.date) {
    throw new ExternalApiValidationError('description, amount, and date are required');
  }

  if (body.account_id != null && body.credit_card_id != null) {
    throw new ExternalApiValidationError(
      'Transaction cannot be linked to both an account and a credit card'
    );
  }

  const rawSplits = Array.isArray(body.splits) ? body.splits : [];
  let splits: ExternalSplitInsert[];

  if (rawSplits.length > 0) {
    splits = parseSplits(rawSplits);
  } else if (body.category_id != null && body.amount !== undefined) {
    splits = [
      {
        category_id: parseCategoryId(body.category_id, 'category_id'),
        amount: parsePositiveAmount(body.amount, 'amount'),
      },
    ];
  } else {
    throw new ExternalApiValidationError(
      'Provide splits, or category_id and amount, so the transaction can be categorized'
    );
  }

  return {
    description: body.description.trim(),
    date: body.date,
    account_id: body.account_id ?? null,
    credit_card_id: body.credit_card_id ?? null,
    transaction_type: body.transaction_type === 'income' ? 'income' : 'expense',
    is_historical: body.is_historical === true,
    splits,
  };
}
