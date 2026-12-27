import { cardPayment, ownMoney } from "@/lib/setup/statement";
import { subscriptionWords } from "./merchants";
import type { Purchase } from "./types";

/** One transaction as the database has it, with its names filled in. The query must filter by budget. */
export interface BudgetTransaction {
  id: number;
  date: string;
  description: string;
  amount: number;
  type: "income" | "expense";
  merchant: { key: string; name: string } | null;
  envelopes: { name: string; system: boolean }[];
  paidFrom: string | null;
}

const loan = /MORTG|\bMTG\b|LOAN|\bLN\b/i;

/** Paying off a card or moving money to savings. The purchases themselves are already on the card. */
const movedMoney = ({ description, envelopes }: BudgetTransaction) =>
  envelopes.some(({ name, system }) => system && name === "Transfer") ||
  (!loan.test(description) &&
    !subscriptionWords.test(description) &&
    !/PAYPAL/i.test(description) &&
    (cardPayment.test(description) || ownMoney.test(description)));

/** The app files checks, fees and the like under a few merchants of its own, such as "System: Payment". */
const placeholder = /^System:/;
const plainText = (description: string) => description.replace(/\S*\d\S*/g, " ").replace(/[^A-Za-z&' ]+/g, " ").replace(/\s+/g, " ").trim();

export const toPurchases = (transactions: BudgetTransaction[]): Purchase[] =>
  transactions
    .filter((transaction) => transaction.type === "expense" && transaction.amount > 0 && !movedMoney(transaction))
    .map(({ id, date, description, amount, merchant, envelopes, paidFrom }) => {
      const own = merchant && !placeholder.test(merchant.name) ? merchant : null;
      const name = own?.name ?? (plainText(description) || description);
      return {
        id, date, description, paidFrom,
        merchantKey: own?.key ?? `text:${name.toLowerCase()}`,
        merchant: name,
        cents: Math.round(amount * 100),
        envelope: envelopes[0]?.name ?? null,
      };
    });
