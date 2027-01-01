import { ExternalApiValidationError, getExternalDb } from '@/lib/external-api/query-helpers';
import { createIdCrudHandlers } from '@/lib/external-api/resource-routes';

const handlers = createIdCrudHandlers('loans', 'loans', 'account_id', async (request, context, id) => {
  if (request.method !== 'DELETE') return null;
  // The database would delete the goal along with its loan.
  const { data: goals, error } = await getExternalDb()
    .from('goals')
    .select('id')
    .eq('account_id', context.budgetAccountId)
    .eq('linked_loan_id', id)
    .limit(1);
  if (error) throw error;
  if (goals.length) {
    throw new ExternalApiValidationError(
      'A goal still follows this loan. Set its balance to 0 to keep both, or remove the goal first.'
    );
  }
  return null;
});

export const GET = handlers.GET;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
