import { NextResponse } from 'next/server';
import { withExternalApiService, externalApiData } from '@/lib/external-api/handler';
import { ExternalApiValidationError, getExternalDb } from '@/lib/external-api/query-helpers';
import { forecastSettingsProblem } from '@/lib/forecast-settings';

/** What the API can change. A plan holds more than this, and the rest has to survive a save. */
const FORECAST_SETTING_KEYS = [
  'forecast_age',
  'income_growth_rate',
  'savings_rate',
  'retirement_savings_rate',
  'repeatable_events',
  'timeline_events',
  'retirement_age',
  'social_security_start_age',
  'social_security_benefit_level',
  'other_retirement_income',
  'distribution_amount',
  'distribution_increase_rate',
  'distribution_type',
  'rmd_age',
  'inflation_rate',
];

const LISTS = ['repeatable_events', 'timeline_events'];

/** A plan belongs to a person and not a budget, so a key reads and changes the plan of whoever made it. */
async function savedPlan(userId: string): Promise<{ settings: Record<string, unknown>; revision: string } | null> {
  const { data, error } = await getExternalDb()
    .from('forecast_settings')
    .select('settings, revision')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export const GET = withExternalApiService('reports', async (_request, context) => {
  const plan = await savedPlan(context.createdBy);
  return NextResponse.json(externalApiData(plan?.settings ?? {}, context));
});

export const POST = withExternalApiService('reports', async (request, context) => {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ExternalApiValidationError('Send the settings to change as a JSON object');
  }
  const changes = Object.fromEntries(Object.entries(body).filter(([key]) => FORECAST_SETTING_KEYS.includes(key)));
  const problem = forecastSettingsProblem(changes);
  if (problem) throw new ExternalApiValidationError(problem);
  const notList = LISTS.find((key) => key in changes && !Array.isArray(changes[key]));
  if (notList) throw new ExternalApiValidationError(`${notList} must be a list`);

  if (Object.keys(changes).length) await addToPlan(context.createdBy, changes);
  return NextResponse.json(externalApiData({ success: true }, context));
});

/** Saves only over the plan it read. If that changed in between, it starts again from the newer one. */
async function addToPlan(userId: string, changes: Record<string, unknown>) {
  const supabase = getExternalDb();
  for (let attempt = 0; attempt < 5; attempt++) {
    const plan = await savedPlan(userId);
    if (!plan) {
      const { error } = await supabase.from('forecast_settings').insert({ user_id: userId, settings: changes });
      if (!error) return;
      // Somebody saved a first plan just now.
      if (error.code !== '23505') throw error;
      continue;
    }
    const { data, error } = await supabase
      .from('forecast_settings')
      .update({ settings: { ...plan.settings, ...changes }, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('revision', plan.revision)
      .select('id');
    if (error) throw error;
    if (data.length) return;
  }
  throw new Error('The retirement plan kept changing while it was being saved');
}
