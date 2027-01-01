import { newHelpPath } from '@/lib/help/moved';
import type { UserContext } from './types';
import { getCreditCardBalanceOwed, getCreditCardStatementBalance } from '@/lib/credit-card-balance';

export type IncomeProfile = 'regular' | 'irregular' | 'multiple_streams' | 'unconfigured';
export type DebtProfile = 'none' | 'credit_card' | 'mixed';

export interface ChatQuickAction {
  id: string;
  label: string;
  query: string;
  priority: number;
}

export interface UserWorkflowProfile {
  incomeProfile: IncomeProfile;
  incomeProfileLabel: string;
  debtProfile: DebtProfile;
  totalCreditCardDebt: number;
  totalLoanDebt: number;
  hasDebtPaydownGoal: boolean;
  hasCreditCardPaymentCategory: boolean;
  hasIncomeBuffer: boolean;
  incomeBufferBalance: number;
  payFrequencies: string[];
  incomeStreamCount: number;
}

const IRREGULAR_PAY_FREQUENCIES = new Set(['weekly', 'quarterly', 'annually']);
const REGULAR_PAY_FREQUENCIES = new Set(['bi-weekly', 'semi-monthly', 'monthly']);
const IRREGULAR_INCOME_KEYWORDS = /\b(freelance|contract|commission|1099|gig|consult|self[- ]?employ|variable|seasonal|hourly)\b/i;

const CC_PAYMENT_CATEGORY_PATTERN =
  /\b(credit\s*card|cc\s*payment|card\s*payment|debt\s*payment|pay\s*off\s*card)\b/i;

const HELP_LINKS = {
  irregularIncome: '/help/tutorials/irregular-income',
  incomeBuffer: '/help/features/income-buffer',
  incomeBufferWizard: '/help/wizards/income-buffer',
  accounts: '/help/features/accounts',
  moneyMovement: '/help/features/money-movement',
  categories: '/help/features/categories',
  envelopes: '/help/features/envelopes',
  goals: '/help/features/goals',
  loans: '/help/features/loans',
  quickStart: '/help/getting-started/quick-start',
  firstBudget: '/help/tutorials/first-budget',
} as const;

type Look = 'classic' | 'new';
type HelpLinks = Record<keyof typeof HELP_LINKS, string>;
/** The new interface has its own articles for the same things. */
const NEW_HELP_LINKS = Object.fromEntries(
  Object.entries(HELP_LINKS).map(([name, path]) => [name, newHelpPath(path)]),
) as HelpLinks;
const helpLinks = (look: Look): HelpLinks => (look === 'new' ? NEW_HELP_LINKS : HELP_LINKS);

function sumCreditCardDebt(context: UserContext): number {
  return (context.creditCards || []).reduce(
    (sum, cc) => sum + getCreditCardBalanceOwed(cc),
    0
  );
}

function sumLoanDebt(context: UserContext): number {
  return (context.loans || []).reduce((sum, loan) => sum + Math.max(0, loan.balance || 0), 0);
}

function hasCreditCardPaymentCategory(context: UserContext): boolean {
  return context.categories.some((cat) => CC_PAYMENT_CATEGORY_PATTERN.test(cat.name));
}

function classifyIncomeProfile(context: UserContext): Pick<
  UserWorkflowProfile,
  'incomeProfile' | 'incomeProfileLabel' | 'payFrequencies' | 'incomeStreamCount'
> {
  const streams = context.incomeStreamsDetail || [];
  const payFrequencies = streams.length > 0
    ? [...new Set(streams.map((s) => s.pay_frequency))]
    : context.incomeSettings.pay_frequency
      ? [context.incomeSettings.pay_frequency]
      : [];

  if (streams.length === 0 && !context.incomeSettings.annual_income) {
    return {
      incomeProfile: 'unconfigured',
      incomeProfileLabel: 'Income not configured',
      payFrequencies,
      incomeStreamCount: 0,
    };
  }

  if (streams.length > 1) {
    return {
      incomeProfile: 'multiple_streams',
      incomeProfileLabel: 'Multiple income streams',
      payFrequencies,
      incomeStreamCount: streams.length,
    };
  }

  const stream = streams[0];
  const payFrequency = stream?.pay_frequency || context.incomeSettings.pay_frequency || 'monthly';
  const streamName = stream?.name || '';
  const linkedAsset = stream?.linked_asset_name;

  if (
    IRREGULAR_PAY_FREQUENCIES.has(payFrequency) ||
    IRREGULAR_INCOME_KEYWORDS.test(streamName) ||
    linkedAsset
  ) {
    return {
      incomeProfile: 'irregular',
      incomeProfileLabel: 'Variable or non-traditional income',
      payFrequencies: payFrequencies.length > 0 ? payFrequencies : [payFrequency],
      incomeStreamCount: streams.length || 1,
    };
  }

  if (REGULAR_PAY_FREQUENCIES.has(payFrequency)) {
    return {
      incomeProfile: 'regular',
      incomeProfileLabel: `Regular ${payFrequency.replace('-', ' ')} income`,
      payFrequencies: [payFrequency],
      incomeStreamCount: streams.length || 1,
    };
  }

  return {
    incomeProfile: 'irregular',
    incomeProfileLabel: 'Variable income pattern',
    payFrequencies: [payFrequency],
    incomeStreamCount: streams.length || 1,
  };
}

export function analyzeUserWorkflowProfile(context: UserContext): UserWorkflowProfile {
  const income = classifyIncomeProfile(context);
  const totalCreditCardDebt = sumCreditCardDebt(context);
  const totalLoanDebt = sumLoanDebt(context);
  const hasDebtPaydownGoal = context.goals.some((g) => g.goal_type === 'debt-paydown');

  let debtProfile: DebtProfile = 'none';
  if (totalCreditCardDebt > 0 && totalLoanDebt > 0) {
    debtProfile = 'mixed';
  } else if (totalCreditCardDebt > 0) {
    debtProfile = 'credit_card';
  } else if (totalLoanDebt > 0) {
    debtProfile = 'mixed';
  }

  return {
    ...income,
    debtProfile,
    totalCreditCardDebt,
    totalLoanDebt,
    hasDebtPaydownGoal,
    hasCreditCardPaymentCategory: hasCreditCardPaymentCategory(context),
    hasIncomeBuffer: context.incomeBuffer !== null,
    incomeBufferBalance: context.incomeBuffer?.current_balance || 0,
  };
}

function buildIncomeWorkflowQuery(profile: UserWorkflowProfile): ChatQuickAction {
  const baseInstruction =
    'Recommend a step-by-step workflow for using THIS budgeting app based on my income setup. Reference specific app features (Money Movement, categories, Income Buffer, Smart Allocation, etc.) and link to relevant help pages using paths like /help/.... Be practical and ordered by what I should do first.';

  if (profile.incomeProfile === 'unconfigured') {
    return {
      id: 'income-workflow',
      label: 'Set Up My Workflow',
      query: `I haven't configured my income yet. ${baseInstruction} Start with what I should set up first in Settings/Income, then how to run my monthly budget cycle.`,
      priority: 100,
    };
  }

  if (profile.incomeProfile === 'irregular' || profile.incomeProfile === 'multiple_streams') {
    const bufferNote = profile.hasIncomeBuffer
      ? 'I already have an Income Buffer category — build on that.'
      : 'I do not have an Income Buffer set up yet.';
    return {
      id: 'income-workflow',
      label: 'My Income Workflow',
      query: `My income is variable or comes from multiple sources (${profile.incomeProfileLabel}). ${bufferNote} ${baseInstruction} Focus on the Income Buffer approach vs conservative budgeting, and which help guides apply (${HELP_LINKS.irregularIncome}, ${HELP_LINKS.incomeBuffer}).`,
      priority: 100,
    };
  }

  const freq = profile.payFrequencies[0] || 'regular';
  const fundingNote =
    freq === 'bi-weekly' || freq === 'semi-monthly'
      ? 'I get paid more than once per month — address Monthly Funding Tracking and how to allocate each paycheck without double-funding categories.'
      : 'Walk me through the ideal monthly cycle from paycheck to allocation to spending.';

  return {
    id: 'income-workflow',
    label: 'My Income Workflow',
    query: `I have ${profile.incomeProfileLabel}. ${fundingNote} ${baseInstruction}`,
    priority: 100,
  };
}

function buildDebtWorkflowQuery(profile: UserWorkflowProfile, context: UserContext): ChatQuickAction {
  const liveCcDebt = profile.totalCreditCardDebt;
  const statementDebt = (context.creditCards || []).reduce((sum, cc) => {
    const stmt = getCreditCardStatementBalance(cc);
    return sum + (stmt ?? 0);
  }, 0);
  const ccDebtForSummary = statementDebt > 0 ? statementDebt : liveCcDebt;

  const ccSummary =
    ccDebtForSummary > 0
      ? `I owe about $${ccDebtForSummary.toFixed(0)} across ${context.creditCards?.length || 0} credit card(s).`
      : '';
  const loanSummary =
    profile.totalLoanDebt > 0
      ? `I also have about $${profile.totalLoanDebt.toFixed(0)} in loan debt.`
      : '';
  const setupNotes = [
    profile.hasCreditCardPaymentCategory
      ? 'I already have a credit card payment category.'
      : 'I do NOT have a dedicated credit card payment category yet.',
    profile.hasDebtPaydownGoal
      ? 'I have debt-paydown goal(s) set up.'
      : 'I have NOT set up debt-paydown goals yet.',
  ].join(' ');

  return {
    id: 'debt-workflow',
    label: 'Pay Down Debt',
    query: `I carry balances month to month and want to pay down debt systematically in this app. ${ccSummary} ${loanSummary} ${setupNotes} Recommend a concrete monthly workflow: how to set up categories, allocate payments each month, record/import CC purchases (categories track in-month spending), enter statement balance at reconcile time, use debt-paydown goals, and measure progress. Net worth uses live balance (limit − available credit); statement balance is for payoff planning only. Reference help pages like ${HELP_LINKS.accounts}, ${HELP_LINKS.moneyMovement}, ${HELP_LINKS.goals}, and ${HELP_LINKS.categories}.`,
    priority: 95,
  };
}

function shouldOfferDebtWorkflow(profile: UserWorkflowProfile, context: UserContext): boolean {
  if (profile.totalLoanDebt > 0) return true;
  const hasStatementDebt = (context.creditCards || []).some((cc) => {
    const stmt = getCreditCardStatementBalance(cc);
    return stmt != null && stmt > 0;
  });
  if (hasStatementDebt) return true;
  if (profile.hasDebtPaydownGoal || profile.hasCreditCardPaymentCategory) return true;
  // Live CC balance alone often reflects in-month usage before payoff — not a debt signal
  return false;
}

export function buildPersonalizedQuickActions(context: UserContext): ChatQuickAction[] {
  const profile = analyzeUserWorkflowProfile(context);
  const actions: ChatQuickAction[] = [
    buildIncomeWorkflowQuery(profile),
    {
      id: 'budget-check',
      label: 'Budget Check',
      query: 'Am I on track with my budget this month? Highlight any categories that need attention.',
      priority: 50,
    },
  ];

  if (shouldOfferDebtWorkflow(profile, context)) {
    actions.push(buildDebtWorkflowQuery(profile, context));
  } else {
    actions.push({
      id: 'savings-tips',
      label: 'Savings Tips',
      query: 'Based on my spending patterns, where can I save money this month?',
      priority: 40,
    });
  }

  return actions.sort((a, b) => b.priority - a.priority);
}

export function buildUserSituationSummary(context: UserContext): string {
  const profile = analyzeUserWorkflowProfile(context);
  const lines = [
    `Income profile: ${profile.incomeProfileLabel} (${profile.incomeStreamCount} stream(s), pay frequencies: ${profile.payFrequencies.join(', ') || 'unknown'})`,
  ];

  if (profile.hasIncomeBuffer) {
    lines.push(
      `Income Buffer: configured, balance $${profile.incomeBufferBalance.toFixed(2)}`
    );
  }

  if (profile.totalCreditCardDebt > 0) {
    const cardDetails = (context.creditCards || [])
      .filter((cc) => getCreditCardBalanceOwed(cc) > 0)
      .map((cc) => {
        const owed = getCreditCardBalanceOwed(cc);
        const stmt = getCreditCardStatementBalance(cc);
        const stmtNote =
          stmt != null
            ? ` | Last statement: $${stmt.toFixed(2)}${cc.statement_balance_as_of ? ` (${cc.statement_balance_as_of})` : ''}`
            : '';
        return `${cc.name}: $${owed.toFixed(2)} owed (live)${stmtNote}`;
      })
      .join('; ');
    lines.push(`Credit card debt: $${profile.totalCreditCardDebt.toFixed(2)} total (${cardDetails})`);
    lines.push(
      `CC payment category: ${profile.hasCreditCardPaymentCategory ? 'yes' : 'NOT set up'}`
    );
  }

  if (profile.totalLoanDebt > 0) {
    lines.push(`Loan debt: $${profile.totalLoanDebt.toFixed(2)} total`);
  }

  if (profile.hasDebtPaydownGoal) {
    lines.push('Has debt-paydown goal(s) configured');
  }

  const enabled = context.enabledFeatures || [];
  if (enabled.length > 0) {
    lines.push(`Enabled app features: ${enabled.join(', ')}`);
  }

  return lines.join('\n');
}

function envelopeGuide(): string {
  const guide = NEW_HELP_LINKS.envelopes;
  return `
ENVELOPES IN THE NEW LOOK
- Monthly Plan is now part of [Envelopes](/new/budget). Start there for monthly amounts, spending, or envelope details.
- With edit access, change Monthly budget in the list or open an envelope. The summary updates as you edit and stays visible as you scroll. It compares the entire monthly budget with projected income. [Monthly budget](${guide}#monthly-budget)
- In Overview, choose 3M, 6M or 1Y to compare completed months with the current draft. Open a month or use Activity for individual entries. Suggestions need spending history covering at least three full months for monthly expenses or a full year for yearly costs. Reserves show target progress. [Suggestions](${guide}#suggestions)
- Choose “Use” with the suggested amount, if offered, to update the draft. In Details, edit the name, purpose, amounts, notes and funding priority where available. For “Save for yearly costs,” edit Yearly target for an exact annual amount. Change goal-linked contributions in Goals & buffer.
- New envelope → Add to draft. Switching envelopes or tabs on this page keeps drafts. Choose Review changes → Save changes before leaving, or Discard to abandon edits. The assistant cannot see unsaved amounts or apply changes.
- Saving a budget guides future funding. Use Allocate paycheck to fund envelopes. Under a negative Available amount, Cover opens Adjust. Enter the desired balance ($0 to cover it fully), review Available to save after, then choose Apply adjustment. Available to save can go below zero. Move uses another envelope instead. Activity shows past changes. These balance changes take effect when confirmed separately. Discarding budget edits cannot undo them. [Cover a shortfall](${guide}#cover)
`.trim();
}

export function getAppWorkflowDocumentation(look: Look = 'classic'): string {
  const modern = look === 'new';
  const links = helpLinks(look);
  const allocation = modern ? 'Allocate paycheck' : 'Money Movement';
  return `
APP WORKFLOW GUIDE (use when recommending how to use this budgeting app):

This is an envelope budgeting app. Money lives in bank accounts (locations) and is allocated to categories (envelopes) before spending.

KEY FEATURES AND HELP PAGES:
- Quick Start: ${links.quickStart}
${modern ? '- Set up a budget by answering questions: /new/setup (only for an empty budget)' : '- First Budget Tutorial: ' + links.firstBudget}
- Accounts & Credit Cards: ${links.accounts}
${modern
    ? '- Envelopes (Spend each month, Save for yearly costs, Build a reserve): ' + links.envelopes
    : '- Budget Categories (Monthly Expense, Accumulation, Target Balance): ' + links.categories}
- ${allocation} (allocate income to categories): ${links.moneyMovement}
- Income Buffer (smooth irregular income): ${links.incomeBuffer}
${modern ? '- Add to or use the income buffer: /new/goals#income-buffer' : `- Income Buffer Wizard: ${links.incomeBufferWizard}
- Irregular Income Tutorial: ${links.irregularIncome}`}
- Financial Goals (including debt-paydown goals): ${links.goals}
- Loans: ${links.loans}
${modern ? '\n' + envelopeGuide() + '\n' : ''}

INCOME WORKFLOWS BY TYPE:

1. REGULAR PAYCHECK (bi-weekly, semi-monthly, monthly):
   - Configure income in ${modern ? 'Income' : 'Settings → Income'} (streams with pay frequency and tax rate)
   - On payday: update checking account balance, then use ${allocation} to allocate to categories
   - If paid more than once per month: enable Monthly Funding Tracking so categories aren't double-funded
   - Use category priorities (1=highest) so essentials get funded first when money is tight
   - ${modern ? "Use Suggest by priority when enabled, check Fund now, then choose Review allocation and confirm." : "With Smart Allocation, calculate a distribution by priority and review it before applying."}

2. VARIABLE / IRREGULAR INCOME (freelance, commission, seasonal):
   - Recommended: Income Buffer method — save 1-2 months of expenses, then budget from the buffer each month
   - High-income months: add extra to Income Buffer; start of month: fund all categories from buffer
   - Alternative: Conservative budgeting — budget only for lowest expected monthly income
   - See ${modern ? links.irregularIncome : `${links.irregularIncome} and ${links.incomeBuffer}`}

3. MULTIPLE INCOME STREAMS:
   - Set up each stream separately in Income settings (different pay frequencies and tax rates)
   - Allocate from each deposit as it arrives, OR aggregate through Income Buffer for simpler monthly planning
   - Linked asset income (rental, etc.) stops when asset is sold — mention if relevant

CREDIT CARD DEBT WORKFLOW (for users who carry balances month-to-month):

Most users with credit card debt need a different workflow than paying in full each month.
Debt is tracked two ways:
- **Live balance** (credit_limit − available_credit): used for net worth and reflects in-month card usage
- **Statement balance** (optional, updated at import/reconcile): anchors monthly payoff planning only

Category envelopes track in-month spending separately — do NOT conflate the two.

1. SET UP CARDS: Add each credit card with credit limit and available credit. When importing
   or reconciling monthly, enter the **statement balance** from the bill — this anchors debt payoff tracking.

2. CREATE PAYMENT CATEGORY: Add a ${modern ? '"Spend each month" envelope' : 'Monthly Expense category'} like "Credit Card Payment" with a monthly
   target = minimum payment + extra payoff amount. Set priority 5-6 (debt payments).

3. MONTHLY ALLOCATION CYCLE:
   - When income arrives: allocate to "Credit Card Payment" category via ${allocation} FIRST (after essentials)
   - Record/import CC purchases as expense transactions on the card — these update category envelopes
   - CC statement balance / available credit are updated separately at reconcile time, not from each transaction
     (charges can take days to clear; most users import once per month)

4. PAY THE BILL: When the statement is due, record the payment. Update statement balance or available
   credit to reflect the new owed amount after payment.

5. DEBT PAYDOWN GOALS: Create a debt-paydown goal linked to the credit card — uses statement balance
   when set to track payoff progress.

6. MEASURE PROGRESS: Compare statement balance month-over-month; ensure payment category is funded before due date.

7. PAYOFF STRATEGIES: Mention avalanche (highest interest first) or snowball (smallest balance first) if multiple cards.

8. IMPORTANT DISTINCTION: Category balances = in-month spending plan. Statement balance / CC debt = what you owe.
   "Available to Save" is cash minus allocated envelopes — CC debt affects net worth separately.

When recommending workflows:
- Tailor to the user's ACTUAL income profile and debt situation (see User Situation Summary)
- Give numbered steps using app feature names from this guide
- Include relevant help page paths as markdown links, e.g. [Income Buffer guide](${links.incomeBuffer})
- Do NOT assume they pay credit cards in full monthly unless their data shows zero balances
- If income is not configured, start with income setup before budgeting workflows
`.trim();
}

export function buildWorkflowPromptInstructions(look: Look = 'classic'): string {
  return `
WORKFLOW RECOMMENDATION MODE:
When the user asks about workflows, how to use the app, income setup, or paying down debt:
1. Use the APP WORKFLOW GUIDE and User Situation Summary above — do not give generic budgeting advice divorced from this app's features
2. Provide numbered, actionable steps using the feature names and links in this guide
3. Link to help documentation using relative paths in markdown, e.g. [guide](${helpLinks(look).irregularIncome})
4. Adapt to their income type (regular vs irregular vs unconfigured) and debt status (CC balances, existing categories/goals)
5. For credit card debt: assume they carry balances unless balances are zero; focus on payment categories, monthly allocation, and tracking payoff progress
`.trim();
}
