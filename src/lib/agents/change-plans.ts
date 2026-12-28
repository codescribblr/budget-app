import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { calculateStreamMonthlyNet } from '@/lib/income-calculations';
import { getAllIncomeStreams } from '@/lib/supabase-queries';
import type { IncomeStream, PreTaxDeductionItem } from '@/lib/types';
import { amount, day } from './change-transactions';
import { holdsMoney, loadEnvelopes, money, noRepeats, pick, plural, refuse, rowsOf, saveChanges, versions, type Step } from './changes';
import type { BudgetReader } from './reads';

const name = z.string().trim().min(1).max(200);
const positiveOrZero = z.number().min(0).max(99_999_999.99).multipleOf(0.01);

const describeStream = (stream: IncomeStream) => ({
  name: stream.name,
  yearly_income: money(stream.annual_income),
  tax_percent: Number((stream.tax_rate * 100).toPrecision(12)),
  paid: stream.pay_frequency,
  counts_extra_paychecks: stream.include_extra_paychecks,
  deductions_before_tax: stream.pre_tax_deduction_items.map(({ name: label, type, value }) => ({ name: label, type, value })),
  counted_in_budget: stream.include_in_budget,
  monthly_take_home: money(calculateStreamMonthlyNet(stream)),
});
const monthlyTotal = (streams: IncomeStream[]) => money(streams.filter((stream) => stream.include_in_budget).reduce((sum, stream) => sum + calculateStreamMonthlyNet(stream), 0));

export async function readIncome() {
  const streams = await getAllIncomeStreams();
  return { expected_monthly_take_home: monthlyTotal(streams), income: streams.map(describeStream) };
}

export const incomeChanges = z.object({
  income: z
    .array(
      z.object({
        name: name.describe('Its exact name from get_income, or the name for a new one.'),
        is_new: z.boolean().optional().describe('True adds a new source of income.'),
        new_name: z.string().trim().min(1).max(255).optional(),
        yearly_income: positiveOrZero.optional().describe('Before taxes.'),
        tax_percent: z.number().min(0).max(100).optional().describe('Share of each paycheck that goes to taxes, such as 22.'),
        paid: z.enum(['weekly', 'bi-weekly', 'semi-monthly', 'monthly', 'quarterly', 'annually']).optional().describe('How often it is paid.'),
        counts_extra_paychecks: z.boolean().optional().describe('For weekly and bi-weekly pay: true spreads the extra paychecks in long months over the year.'),
        deductions_before_tax: z
          .array(
            z.object({
              name,
              type: z.enum(['percentage', 'fixed']),
              value: positiveOrZero.describe('A percent of pay, or dollars from each paycheck.'),
            })
          )
          .max(30)
          .optional()
          .describe('Replaces the whole list.'),
        counted_in_budget: z.boolean().optional().describe('Whether the budget counts on this money.'),
      })
    )
    .min(1)
    .max(20)
    .describe('Only what you send for each one changes.'),
});

export async function changeIncome(reader: BudgetReader, input: z.infer<typeof incomeChanges>) {
  noRepeats(input.income.map((item) => item.name), 'source of income');
  const before = await getAllIncomeStreams();
  const revisions = await rowsOf<{ id: number; revision: string }>(reader.db.from('income_streams').select('id,revision').eq('account_id', reader.budgetId));
  const touched: number[] = [];
  const steps = input.income.map((item): Step => {
    const values = Object.fromEntries(
      Object.entries({
        name: item.new_name,
        annual_income: item.yearly_income,
        tax_rate: item.tax_percent === undefined ? undefined : Number((item.tax_percent / 100).toFixed(4)),
        pay_frequency: item.paid,
        include_extra_paychecks: item.counts_extra_paychecks,
        pre_tax_deduction_items: item.deductions_before_tax?.map((deduction): PreTaxDeductionItem => ({ id: randomUUID(), ...deduction })),
        include_in_budget: item.counted_in_budget,
      }).filter(([, value]) => value !== undefined)
    );
    if (item.is_new) {
      if (before.some((stream) => stream.name.trim().toLowerCase() === item.name.toLowerCase())) refuse(`There is already income named "${item.name}".`);
      if (item.yearly_income === undefined || !item.paid) refuse(`Send yearly_income and paid for "${item.name}".`);
      return {
        do: 'income',
        values: { tax_rate: 0, include_extra_paychecks: true, pre_tax_deduction_items: [], include_in_budget: true, ...values, name: item.new_name ?? item.name },
      };
    }
    const stream = pick(before, item.name, 'source of income');
    if (!Object.keys(values).length) refuse(`Say what to change about "${stream.name}".`);
    touched.push(stream.id);
    return { do: 'record', table: 'income_streams', id: stream.id, patch: values };
  });
  await saveChanges(reader, steps, versions('income_streams', revisions.filter((row) => touched.includes(row.id))));
  const after = await getAllIncomeStreams();
  const old = new Map(before.map((stream) => [stream.id, stream]));
  return {
    summary: `Updated ${plural(steps.length, 'source')} of income.`,
    changed: after
      .filter((stream) => touched.includes(stream.id) || !old.has(stream.id))
      .map((stream) => ({ before: old.has(stream.id) ? describeStream(old.get(stream.id)!) : null, after: describeStream(stream) })),
    expected_monthly_take_home: { before: monthlyTotal(before), after: monthlyTotal(after) },
  };
}

export const newGoal = z.object({
  name: z.string().trim().min(1).max(255),
  kind: z
    .enum(['save_in_envelope', 'save_in_account', 'grow_investment', 'pay_off_debt'])
    .describe('save_in_envelope keeps the money in an envelope. save_in_account tracks a whole bank account set aside for this. grow_investment tracks an investment for retirement. pay_off_debt tracks a credit card or loan.'),
  purpose: z.enum(['purchase', 'reserve', 'retirement']).optional().describe('What the savings are for: something to buy, a cushion to keep, or retirement. Leave out for a debt.'),
  target_amount: amount.optional().describe('How much to save. Leave out for a debt, which uses what is owed now.'),
  monthly_contribution: positiveOrZero.describe('What to put toward it each month.'),
  target_date: day.optional().describe('When to reach it by.'),
  tracks: name.optional().describe('The exact name of the bank account, investment, credit card or loan it tracks. For save_in_envelope, an existing envelope to use. Leave that out to create one.'),
  payment_envelope: name.optional().describe('For a debt: an existing envelope that pays it, by exact name, or "new" to create one.'),
  notes: z.string().trim().max(2000).optional(),
});

export async function createGoal(reader: BudgetReader, input: z.infer<typeof newGoal>) {
  const { db, budgetId } = reader;
  const named = (table: string, columns = '') => rowsOf<{ id: number; name: string; asset_type?: string }>(db.from(table).select(`id,name${columns}`).eq('account_id', budgetId));
  const goals = await named('goals');
  if (goals.some((goal) => goal.name.trim().toLowerCase() === input.name.toLowerCase())) refuse(`There is already a goal named "${input.name}".`);

  const debt = input.kind === 'pay_off_debt';
  if (!debt && input.target_amount === undefined) refuse('Send target_amount.');
  if (!debt && !input.purpose) refuse('Send purpose.');
  if (debt && (input.purpose || input.target_amount !== undefined)) refuse('Leave out purpose and target_amount for a debt.');
  if (!debt && input.payment_envelope) refuse('Only a debt has a payment envelope.');
  const tracks = () => input.tracks ?? refuse('Send tracks, the name of what this goal follows.');
  const envelopes = (await loadEnvelopes(reader)).filter(holdsMoney);
  const values: Record<string, unknown> = {
    name: input.name,
    creation_key: randomUUID(),
    target_amount: input.target_amount,
    target_date: input.target_date ?? null,
    monthly_contribution: input.monthly_contribution,
    notes: input.notes ?? null,
    purpose: debt ? 'debt' : input.purpose,
  };
  if (input.kind === 'save_in_envelope') {
    values.goal_type = 'envelope';
    if (input.tracks) values.linked_category_id = pick(envelopes, input.tracks, 'envelope').id;
    else if (envelopes.some((envelope) => envelope.name.trim().toLowerCase() === input.name.toLowerCase())) {
      refuse(`There is already an envelope named "${input.name}". Send it as tracks to use it, or choose another name.`);
    }
  } else if (input.kind === 'save_in_account') {
    values.goal_type = 'account-linked';
    values.linked_account_id = pick(await named('accounts'), tracks(), 'bank account').id;
  } else if (input.kind === 'grow_investment') {
    values.goal_type = 'asset-linked';
    values.linked_non_cash_asset_id = pick((await named('non_cash_assets', ',asset_type')).filter((asset) => asset.asset_type === 'investment'), tracks(), 'investment').id;
  } else {
    values.goal_type = 'debt-paydown';
    const [cards, loans] = await Promise.all([named('credit_cards'), named('loans')]);
    const debts = [...cards.map((row) => ({ ...row, link: 'linked_credit_card_id' })), ...loans.map((row) => ({ ...row, link: 'linked_loan_id' }))];
    const found = pick(debts, tracks(), 'credit card or loan');
    values[found.link] = found.id;
    if (input.payment_envelope?.toLowerCase() === 'new') values.create_funding_envelope = true;
    else if (input.payment_envelope) values.funding_category_id = pick(envelopes, input.payment_envelope, 'envelope').id;
  }
  await saveChanges(reader, [{ do: 'goal', values }], {});
  return { summary: `Created the goal "${input.name}".`, next_step: 'Use get_goals to see its progress.' };
}

export const goalChanges = z.object({
  goals: z
    .array(
      z.object({
        name: name.describe('Its exact name from get_goals.'),
        new_name: z.string().trim().min(1).max(255).optional(),
        target_amount: amount.optional(),
        monthly_contribution: positiveOrZero.optional(),
        target_date: day.nullable().optional().describe('Send null to remove the date.'),
        status: z.enum(['active', 'paused', 'completed']).optional(),
        notes: z.string().trim().max(2000).optional(),
      })
    )
    .min(1)
    .max(50)
    .describe('Only what you send for each one changes.'),
});

interface GoalRow { id: number; revision: string; name: string; goal_type: string; target_amount: number; monthly_contribution: number; target_date: string | null; status: string }

export async function changeGoals(reader: BudgetReader, input: z.infer<typeof goalChanges>) {
  noRepeats(input.goals.map((item) => item.name), 'goal');
  const load = () =>
    rowsOf<GoalRow>(reader.db.from('goals').select('id,revision,name,goal_type,target_amount,monthly_contribution,target_date,status').eq('account_id', reader.budgetId));
  const before = await load();
  const touched: GoalRow[] = [];
  const steps = input.goals.map(({ name: current, new_name, ...rest }): Step => {
    const goal = pick(before, current, 'goal');
    if (goal.goal_type === 'debt-paydown' && rest.target_amount !== undefined) refuse(`"${goal.name}" follows a debt, so its target can’t be changed.`);
    const patch = Object.fromEntries(Object.entries({ ...rest, name: new_name }).filter(([, value]) => value !== undefined));
    if (!Object.keys(patch).length) refuse(`Say what to change about "${goal.name}".`);
    touched.push(goal);
    return { do: 'record', table: 'goals', id: goal.id, patch };
  });
  await saveChanges(reader, steps, versions('goals', touched));
  const after = new Map((await load()).map((goal) => [goal.id, goal]));
  // Notes are private. The person can see them in the app.
  const describe = ({ id: _id, revision: _revision, goal_type: _type, ...goal }: GoalRow) => ({ ...goal, target_amount: money(goal.target_amount), monthly_contribution: money(goal.monthly_contribution) });
  return { summary: `Updated ${plural(steps.length, 'goal')}.`, changed: touched.map((goal) => ({ before: describe(goal), after: describe(after.get(goal.id)!) })) };
}
