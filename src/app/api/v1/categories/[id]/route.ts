import { ExternalApiValidationError, getByAccountId, getExternalDb } from '@/lib/external-api/query-helpers';
import { createIdCrudHandlers } from '@/lib/external-api/resource-routes';

/** The same rule as save_guarded_record. The database would take the envelope off its transactions. */
const handlers = createIdCrudHandlers('categories', 'categories', 'account_id', async (request, context, id) => {
  if (request.method !== 'DELETE') return null;
  const envelope = await getByAccountId('categories', 'account_id', context.budgetAccountId, id);
  if (envelope.is_system || envelope.is_goal) {
    throw new ExternalApiValidationError('Use the linked goal or buffer to manage this envelope.');
  }
  // Splits don't name a budget. The envelope was just found in this one.
  const { data: splits, error } = await getExternalDb()
    .from('transaction_splits')
    .select('id')
    .eq('category_id', id)
    .limit(1);
  if (error) throw error;
  if (Number(envelope.current_balance) !== 0 || splits.length) {
    throw new ExternalApiValidationError(
      'This envelope has money or transactions. Move its money first, then archive it to preserve its history.'
    );
  }
  return null;
});

export const GET = handlers.GET;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
