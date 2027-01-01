export const LOW_BALANCE = "budget_low_balance";
export type BalanceKind = "account" | "card";
export type BalanceTarget = { kind: BalanceKind; id: number };
export type BalanceChoice = BalanceTarget & { budgetId: number; enabled: boolean };
type Settings = Record<string, unknown> | undefined;

export function lowBalanceThreshold(settings: Settings) {
  const amount = settings?.low_balance_threshold;
  return typeof amount === "number" && Number.isFinite(amount) && amount >= 0 ? amount : 100;
}

export const balanceKey = ({ kind, id }: BalanceTarget) => `${kind}:${id}`;

function choices(settings: Settings): Record<string, unknown> {
  const stored = settings?.low_balance_choices;
  return stored && typeof stored === "object" && !Array.isArray(stored) ? stored as Record<string, unknown> : {};
}

// Accounts already received alerts before these switches existed. Cards are opt-in.
export function lowBalanceEnabled(settings: Settings, budgetId: number, target: BalanceTarget) {
  const choice = choices(settings)[`${budgetId}:${balanceKey(target)}`];
  return typeof choice === "boolean" ? choice : target.kind === "account";
}

export function withBalanceChoice(settings: Settings, choice: BalanceChoice) {
  const overrides = { ...choices(settings) };
  const key = `${choice.budgetId}:${balanceKey(choice)}`;
  if (choice.enabled === (choice.kind === "account")) delete overrides[key];
  else overrides[key] = choice.enabled;
  return { ...settings, low_balance_choices: overrides };
}
