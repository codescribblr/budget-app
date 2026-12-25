import type { PayFrequency } from "@/lib/types";

/** quick: a pasted list. move: files from another budgeting app. */
export type SetupPath = "questions" | "quick" | "move";
export type Experience = "new" | "tracker" | "envelopes";
export type Focus = "stretch" | "debt" | "save" | "see" | "together";
export type HomeKind = "rent" | "own" | "free";
/** Where a figure came from. Guesses are the only amounts setup may trim for someone. */
export type Origin = "you" | "story" | "statement" | "app" | "guess";
export type EatingOut = "rarely" | "weekly" | "often" | "daily";

/** Money stays as typed text until it is planned, so a half-typed amount is never lost. */
export interface DraftAccount {
  id: string;
  name: string;
  type: "checking" | "savings" | "cash";
  balance: string;
  /** Everyday money funds envelopes; set-aside money starts inside its own envelope. */
  purpose: "everyday" | "emergency" | "other";
  goal?: string;
  origin?: Origin;
  check?: boolean;
}
export interface DraftCard {
  id: string;
  name: string;
  owed: string;
  limit: string;
  payoff: "full" | "carry" | null;
  payment: string;
  dueDay: string;
  origin?: Origin;
  check?: boolean;
}
export interface DraftIncome {
  id: string;
  name: string;
  amount: string;
  frequency: PayFrequency;
  nextDate: string;
  varies: boolean;
  origin?: Origin;
  check?: boolean;
}
export interface DraftBill {
  id: string;
  key?: string;
  name: string;
  amount: string;
  dueDay: string;
  origin?: Origin;
  check?: boolean;
}
export interface DraftSpending {
  id: string;
  key?: string;
  name: string;
  amount: string;
  origin?: Origin;
  check?: boolean;
}
export type YearlyEvery = "year" | "half" | "quarter";
export interface DraftYearly {
  id: string;
  key?: string;
  name: string;
  amount: string;
  every: YearlyEvery;
  /** YYYY-MM, or empty when there is no set date. */
  nextMonth: string;
  origin?: Origin;
  check?: boolean;
}
/** Jobs setup can give to money left after bills and spending. */
export type SavingsKey = "cushion" | "emergency" | "goal" | "debt";
/** What came from another budgeting app. The files themselves are never saved, only how they map. */
export interface MoveDraft {
  app: string;
  files: string[];
  from: string | null;
  to: string | null;
  /** Transactions ready to bring over, and whether they want them. */
  count: number;
  history: boolean;
  before: number;
  /** Old category to new envelope. A category that is not listed keeps its history in an archived envelope. */
  links: { old: string; key: string }[];
  /** Old account name to the account or card row it became. */
  accounts: { old: string; row: string }[];
}
export interface SetupAnswers {
  version: 1;
  path: SetupPath | null;
  experience: Experience | null;
  focus: Focus | null;
  story: string;
  storyRead: boolean;
  statementRead: boolean;
  household: {
    adults: 1 | 2 | null;
    kids: number;
    home: HomeKind | null;
    car: boolean | null;
    pets: boolean | null;
    eatingOut: EatingOut | null;
    /** Everyday-life chips someone tapped. Each one adds a specific envelope. */
    habits: string[];
    habitsAsked: boolean;
  };
  accounts: DraftAccount[];
  noCards: boolean;
  cards: DraftCard[];
  income: DraftIncome[];
  bills: DraftBill[];
  spending: DraftSpending[];
  yearly: DraftYearly[];
  gapsDismissed: string[];
  savingFor: string;
  /** null means "let setup decide"; text means the person chose the amount. */
  savings: Record<SavingsKey, string | null>;
  funding: Record<string, string>;
  /** Suggestion lists are filled once, so removed rows do not come back. */
  seeded: string[];
  /** Money each envelope already held in the old app, by plan key. */
  held?: Record<string, string>;
  move?: MoveDraft | null;
}

export function emptyAnswers(): SetupAnswers {
  return {
    version: 1, path: null, experience: null, focus: null, story: "", storyRead: false, statementRead: false,
    household: { adults: null, kids: 0, home: null, car: null, pets: null, eatingOut: null, habits: [], habitsAsked: false },
    accounts: [], noCards: false, cards: [], income: [], bills: [], spending: [], yearly: [],
    gapsDismissed: [], savingFor: "", savings: { cushion: null, emergency: null, goal: null, debt: null }, funding: {}, seeded: [],
  };
}

export type PlanGroup = "bills" | "everyday" | "yearly" | "debt" | "savings";
export interface PlanEnvelope {
  key: string;
  group: PlanGroup;
  name: string;
  monthly: number;
  origin: Origin;
  priority: number;
  type: "monthly_expense" | "accumulation";
  annual?: number;
  /** Money that already belongs in this envelope, such as existing savings. */
  opening: number;
  /** What this envelope held in another app. It is part of today's money, unlike `opening`. */
  held?: number;
  /** For card payments: the part that has to be paid even when money is short. */
  minimum?: number;
  dueDay?: number;
  dueDate?: string;
  notes: string;
  /** Short explanation shown beside the amount. */
  detail?: string;
}
export interface SetupPlan {
  income: number;
  planned: number;
  /** Positive: money without a job. Negative: the plan costs more than comes in. */
  left: number;
  envelopes: PlanEnvelope[];
  nextPayday: string | null;
  nextPayAmount: number;
}
export interface FirstFunding {
  /** Money on hand after set-aside savings and cards paid in full. */
  available: number;
  amounts: Record<string, number>;
  total: number;
  left: number;
  /** Bills due before the next payday that this money does not cover. */
  uncovered: { key: string; name: string; short: number; dueDate: string }[];
}
export type SetupStatus = "draft" | "guided" | "skipped" | "complete";
export interface SetupResult {
  accounts?: number;
  cards?: number;
  income?: number;
  envelopes?: number;
  funded?: number;
  nextPayday?: string | null;
  nextPayAmount?: number;
  focus?: Focus | null;
  experience?: Experience | null;
  path?: SetupPath | null;
  /** Kept so history can still come over later, from the import page. */
  move?: MoveResult | null;
}
export interface MoveResult {
  app: string;
  count: number;
  links: { old: string; envelope: string }[];
  accounts: { old: string; name: string; card: boolean }[];
}
export interface SetupMilestones {
  tour?: string;
  firstSpend?: string;
  dismissed?: string;
}
export interface SetupState {
  budgetId: number;
  budgetName: string;
  canEdit: boolean;
  empty: boolean;
  ai: boolean;
  yearlyEnvelopes: boolean;
  status: SetupStatus | null;
  step: string | null;
  answers: SetupAnswers | null;
  result: SetupResult;
  milestones: SetupMilestones;
  completedAt: string | null;
}
