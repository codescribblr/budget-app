import { z } from 'zod';
import { cents } from '@/lib/new-look';
import { getDashboardSummary } from '@/lib/supabase-queries';
import { amount } from './change-transactions';
import { holdsMoney, loadEnvelopes, money, noRepeats, pick, plural, refuse, rowsOf, sameMoney, saveChanges, versions, type Envelope, type Step } from './changes';
import type { BudgetReader } from './reads';

const name = z.string().trim().min(1).max(200);
const signed = z.number().min(-99_999_999.99).max(99_999_999.99).multipleOf(0.01);
const positiveOrZero = z.number().min(0).max(99_999_999.99).multipleOf(0.01);
export const availableNow = async () => money((await getDashboardSummary()).current_savings);

const plan = {
  monthly_budget: positiveOrZero.optional().describe('What to set aside each month.'),
  yearly_budget: positiveOrZero.optional().describe('For a cost that builds up over a year, such as insurance. A twelfth is set aside each month.'),
  target_balance: positiveOrZero.optional().describe('For an envelope to fill up to an amount and keep there, such as an emergency fund.'),
  notes: z.string().trim().max(2000).optional(),
};
/** An envelope is one of three types. Which amounts were sent says which one. */
function planFor(item: { name: string; monthly_budget?: number; yearly_budget?: number; target_balance?: number }, now?: Envelope) {
  if (item.yearly_budget !== undefined && item.target_balance !== undefined) refuse(`Send either yearly_budget or target_balance for "${item.name}", not both.`);
  if (item.yearly_budget !== undefined && item.monthly_budget !== undefined) refuse(`Send either yearly_budget or monthly_budget for "${item.name}", not both.`);
  if (item.yearly_budget !== undefined) return { category_type: 'accumulation', annual_target: item.yearly_budget };
  if (item.target_balance !== undefined) {
    return { category_type: 'target_balance', target_balance: item.target_balance, ...(item.monthly_budget !== undefined ? { monthly_amount: item.monthly_budget } : {}) };
  }
  if (item.monthly_budget === undefined) return {};
  if (now?.category_type === 'accumulation') return { category_type: 'accumulation', annual_target: money(item.monthly_budget * 12) };
  if (now?.category_type === 'target_balance') return { monthly_amount: item.monthly_budget };
  return { category_type: 'monthly_expense', monthly_amount: item.monthly_budget };
}

export const envelopeChanges = z.object({
  envelopes: z
    .array(
      z.object({
        name: name.describe('Its exact name now.'),
        new_name: z.string().trim().min(1).max(255).optional(),
        ...plan,
        balance: signed.optional().describe('Set what the envelope holds, to correct it. To move money between envelopes use move_money, and to add money from what is available use fund_envelopes.'),
        archived: z.boolean().optional().describe('True puts it away, and false brings it back. It has to be empty first.'),
      })
    )
    .min(1)
    .max(100)
    .describe('Only what you send for each one changes.'),
});

const view = (envelope: Envelope) => ({ name: envelope.name, balance: money(envelope.current_balance), monthly_budget: money(envelope.monthly_amount), ...(envelope.is_archived ? { archived: true } : {}) });

export async function changeEnvelopes(reader: BudgetReader, input: z.infer<typeof envelopeChanges>) {
  noRepeats(input.envelopes.map((item) => item.name), 'envelope');
  const all = await loadEnvelopes(reader);
  const editable = all.filter((envelope) => !envelope.is_system && !envelope.is_buffer);
  const steps: Step[] = [];
  const touched: Envelope[] = [];
  const renamed = new Map(all.map((envelope) => [envelope.id, envelope.name]));
  for (const item of input.envelopes) {
    // An archived envelope can share a live one's name.
    const live = editable.filter((envelope) => !envelope.is_archived);
    const envelope = item.archived === false ? pick(editable.filter((one) => one.is_archived), item.name, 'archived envelope') : pick(live, item.name, 'envelope');
    const patch: Record<string, unknown> = planFor(item, envelope);
    if (item.new_name !== undefined) {
      patch.name = item.new_name;
      renamed.set(envelope.id, item.new_name);
    }
    if (item.notes !== undefined) patch.notes = item.notes || null;
    if (item.archived !== undefined) patch.is_archived = item.archived;
    if (Object.keys(patch).length && envelope.is_goal) {
      refuse(`"${envelope.name}" belongs to a goal. Use update_goals to change its name or monthly amount.`);
    }
    if (item.balance !== undefined && !sameMoney(item.balance, envelope.current_balance)) {
      if (envelope.is_archived) refuse(`"${envelope.name}" is archived. Bring it back before changing its balance.`);
      steps.push({ do: 'money', command: { kind: 'set-balance', categoryId: envelope.id, amount: item.balance } });
    } else if (item.balance === undefined && !Object.keys(patch).length) {
      refuse(`Say what to change about "${envelope.name}".`);
    }
    if (Object.keys(patch).length) steps.push({ do: 'record', table: 'categories', id: envelope.id, patch });
    touched.push(envelope);
  }
  for (const envelope of touched) {
    const wanted = renamed.get(envelope.id)!.trim().toLowerCase();
    if (all.some((one) => one.id !== envelope.id && !one.is_archived && renamed.get(one.id)!.trim().toLowerCase() === wanted)) {
      refuse(`There is already an envelope named "${renamed.get(envelope.id)}".`);
    }
  }
  if (steps.length) await saveChanges(reader, steps, versions('categories', touched));
  const after = new Map((await loadEnvelopes(reader)).map((envelope) => [envelope.id, envelope]));
  return {
    summary: steps.length ? `Updated ${plural(touched.length, 'envelope')}.` : 'Everything was already that way.',
    changed: steps.length ? touched.map((envelope) => ({ before: view(envelope), after: view(after.get(envelope.id)!) })) : [],
    available_to_save: await availableNow(),
  };
}

export const newEnvelopes = z.object({
  envelopes: z.array(z.object({ name: z.string().trim().min(1).max(255), ...plan })).min(1).max(50).describe('Each one starts empty.'),
});

export async function createEnvelopes(reader: BudgetReader, input: z.infer<typeof newEnvelopes>) {
  noRepeats(input.envelopes.map((item) => item.name), 'envelope');
  const all = await loadEnvelopes(reader);
  for (const item of input.envelopes) {
    const same = all.find((envelope) => envelope.name.trim().toLowerCase() === item.name.toLowerCase());
    if (same) refuse(`There is already an ${same.is_archived ? 'archived ' : ''}envelope named "${same.name}".`);
  }
  await saveChanges(
    reader,
    input.envelopes.map((item): Step => {
      const wanted: { category_type?: string; monthly_amount?: number; annual_target?: number; target_balance?: number } = planFor(item);
      const monthly = wanted.annual_target !== undefined ? money(wanted.annual_target / 12) : (wanted.monthly_amount ?? 0);
      const type = wanted.category_type ?? 'monthly_expense';
      return { do: 'envelope', values: { ...wanted, name: item.name, notes: item.notes || null, category_type: type, monthly_amount: monthly, ...(type === 'monthly_expense' ? { monthly_target: monthly } : {}) } };
    }),
    {}
  );
  return { summary: `Created ${plural(input.envelopes.length, 'envelope')}. Each one is empty.`, created: input.envelopes.map((item) => item.name) };
}

export const moneyMoves = z.object({
  moves: z
    .array(
      z.object({
        from: name.describe('The envelope to take money from. Use its exact name.'),
        to: name.describe('The envelope to put it in. Use its exact name.'),
        amount,
        from_balance: signed.describe('What get_envelopes says the first envelope holds now, before any of these moves. Nothing moves if that is no longer right.'),
      })
    )
    .min(1)
    .max(50)
    .describe('Either all of these happen or none do.'),
});

export async function moveMoney(reader: BudgetReader, input: z.infer<typeof moneyMoves>) {
  const all = await loadEnvelopes(reader);
  const choices = all.filter(holdsMoney);
  const left = new Map(choices.map((envelope) => [envelope.id, cents(Number(envelope.current_balance))]));
  const touched = new Map<number, Envelope>();
  const steps = input.moves.map((move): Step => {
    const from = pick(choices, move.from, 'envelope');
    const to = pick(choices, move.to, 'envelope');
    if (from.id === to.id) refuse(`"${from.name}" can’t be moved into itself.`);
    if (!sameMoney(from.current_balance, move.from_balance)) {
      refuse(`"${from.name}" holds ${money(from.current_balance).toFixed(2)}, not ${move.from_balance.toFixed(2)}. This may already have been done. Check get_envelopes first.`);
    }
    if (left.get(from.id)! < cents(move.amount)) refuse(`"${from.name}" doesn’t hold enough to move ${move.amount.toFixed(2)}.`);
    left.set(from.id, left.get(from.id)! - cents(move.amount));
    left.set(to.id, left.get(to.id)! + cents(move.amount));
    touched.set(from.id, from).set(to.id, to);
    return { do: 'money', command: { kind: 'transfer', categoryId: from.id, toCategoryId: to.id, amount: move.amount } };
  });
  await saveChanges(reader, steps, versions('categories', [...touched.values()]));
  return {
    summary: `Moved money ${input.moves.length === 1 ? 'once' : `${input.moves.length} times`}.`,
    changed: [...touched.values()].map((envelope) => ({ envelope: envelope.name, before: money(envelope.current_balance), after: left.get(envelope.id)! / 100 })),
  };
}

export const funding = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month must be written as YYYY-MM.').describe('The month this money is for, as YYYY-MM.'),
  envelopes: z.array(z.object({ name: name.describe('Its exact name.'), amount })).min(1).max(300).describe('How much to add to each envelope.'),
  expected_available: signed.describe('What get_budget_overview says is available_to_save now. Nothing is funded if that is no longer right.'),
  from_income_buffer: amount.optional().describe('How much of the total to take from the income buffer first. Leave out unless the person asks for it.'),
});

export async function fundEnvelopes(reader: BudgetReader, input: z.infer<typeof funding>) {
  noRepeats(input.envelopes.map((item) => item.name), 'envelope');
  const all = await loadEnvelopes(reader);
  const choices = all.filter(holdsMoney);
  const chosen = input.envelopes.map((item) => ({ envelope: pick(choices, item.name, 'envelope'), amount: item.amount }));
  const total = money(chosen.reduce((sum, item) => sum + cents(item.amount), 0) / 100);
  const available = await availableNow();
  if (!sameMoney(available, input.expected_available)) {
    refuse(`${available.toFixed(2)} is available to save, not ${input.expected_available.toFixed(2)}. This may already have been done. Check get_budget_overview and get_envelopes first.`);
  }
  if (cents(total) > Math.max(0, cents(available) + cents(input.from_income_buffer ?? 0))) {
    refuse(`These add up to ${total.toFixed(2)}, and only ${available.toFixed(2)} is available to save.`);
  }
  await saveChanges(
    reader,
    [{
      do: 'money',
      command: {
        kind: 'allocate',
        month: `${input.month}-01`,
        expectedAvailable: money(input.expected_available),
        allocations: chosen.map(({ envelope, amount: value }) => ({ categoryId: envelope.id, amount: value })),
        ...(input.from_income_buffer ? { bufferWithdrawAmount: input.from_income_buffer } : {}),
      },
    }],
    versions('categories', chosen.map(({ envelope }) => envelope))
  );
  return {
    summary: `Added ${total.toFixed(2)} to ${plural(chosen.length, 'envelope')} for ${input.month}.`,
    funded: chosen.map(({ envelope, amount: value }) => ({ envelope: envelope.name, added: value, before: money(envelope.current_balance), after: (cents(Number(envelope.current_balance)) + cents(value)) / 100 })),
    available_to_save: await availableNow(),
  };
}
