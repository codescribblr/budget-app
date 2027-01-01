import { NotificationService } from './notification-service';
import { LOW_BALANCE, type BalanceKind } from './low-balance';

const service = new NotificationService();

export interface CategoryOverBudgetItem {
  categoryId: number;
  categoryName: string;
  spent: number;
  budget: number;
  overBy: number;
}

export interface LowBalanceAccountItem {
  kind: BalanceKind;
  accountId: number;
  accountName: string;
  /** The recorded balance for cash accounts or available credit for cards. */
  balance: number;
  threshold: number;
}

function formatMoney(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

/**
 * Send a grouped notification when one or more categories exceed their monthly budget.
 */
export async function createGroupedCategoryOverBudgetNotification(
  userId: string,
  budgetAccountId: number,
  categories: CategoryOverBudgetItem[],
  monthKey: string
): Promise<number> {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
  const actionUrl = `${baseUrl}/dashboard`;

  const count = categories.length;
  const title =
    count === 1
      ? `${categories[0].categoryName} is over budget`
      : `${count} categories are over budget`;

  const lines = categories.map(
    (c) =>
      `${c.categoryName}: ${formatMoney(c.spent)} spent of ${formatMoney(c.budget)} budget (${formatMoney(c.overBy)} over)`
  );
  const message =
    count === 1
      ? `${lines[0]}.`
      : `These categories exceeded their budget this month:\n${lines.join('\n')}`;

  return service.createNotification({
    userId,
    budgetAccountId,
    notificationTypeId: 'budget_category_over_limit',
    title,
    message,
    actionUrl,
    actionLabel: 'View Dashboard',
    metadata: {
      month_key: monthKey,
      category_ids: categories.map((c) => c.categoryId),
      categories: categories.map((c) => ({
        category_id: c.categoryId,
        category_name: c.categoryName,
        spent: c.spent,
        budget: c.budget,
        over_by: c.overBy,
      })),
    },
  });
}

/**
 * Send a grouped notification when one or more accounts fall below the low balance threshold.
 */
export async function createGroupedLowBalanceNotification(
  userId: string,
  budgetAccountId: number,
  accounts: LowBalanceAccountItem[]
): Promise<number> {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
  const actionUrl = `${baseUrl}/accounts`;

  const count = accounts.length;
  const first = accounts[0];
  const cardCount = accounts.filter((a) => a.kind === 'card').length;
  let title: string;
  let message: string;
  if (!cardCount) {
    title = count === 1 ? `Low balance: ${first.accountName}` : `${count} accounts have low balances`;
    const lines = accounts.map(
      (a) => `${a.accountName}: ${formatMoney(a.balance)} (threshold: ${formatMoney(a.threshold)})`
    );
    message = count === 1
      ? `${first.accountName} balance is ${formatMoney(first.balance)}, below your ${formatMoney(first.threshold)} alert threshold.`
      : `These accounts are below your alert threshold:\n${lines.join('\n')}`;
  } else if (count === 1) {
    title = `Low available credit on ${first.accountName}`;
    message = `You have ${formatMoney(first.balance)} in available credit on ${first.accountName}, below your ${formatMoney(first.threshold)} alert threshold.`;
  } else {
    const cardsOnly = cardCount === count;
    title = cardsOnly ? `${count} cards have low available credit` : 'Low balances and low available credit';
    const intro = cardsOnly
      ? 'Available credit on these cards is below your alert thresholds.'
      : 'These accounts and cards are below your alert thresholds.';
    const lines = accounts.map((a) => {
      const amount = a.kind === 'card' ? 'available credit' : 'balance';
      return `${a.accountName} — ${amount} ${formatMoney(a.balance)} (below ${formatMoney(a.threshold)})`;
    });
    message = [intro, ...lines].join('\n');
  }

  return service.createNotification({
    userId,
    budgetAccountId,
    notificationTypeId: LOW_BALANCE,
    title,
    message,
    actionUrl,
    actionLabel: 'View Accounts',
    metadata: {
      accounts: accounts.map((a) => ({
        ...(a.kind === 'card'
          ? { credit_card_id: a.accountId, available_credit: a.balance }
          : { account_id: a.accountId, balance: a.balance }),
        account_name: a.accountName,
        threshold: a.threshold,
      })),
    },
  });
}
