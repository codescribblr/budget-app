/**
 * STUB: made-up purchases for the preview pages and tests. The merchants are
 * real or invented names; every amount and date is made up. Dates count back
 * from today so the pages always show something due soon and something new.
 * The preview runs the real engine on these, so what you see is what it found.
 */
import type { OldItem } from "./old-system";
import { addDays, addMonths } from "./schedule";
import type { DateOnly, Purchase } from "./types";

interface Series {
  merchant: string;
  description?: string;
  envelope: string;
  paidFrom?: string;
  /** Days until the next charge, or since the latest one. */
  nextIn?: number;
  latestAgo?: number;
  everyMonths?: number;
  /** Latest first. */
  amounts: number[];
}

const same = (amount: number, times: number) => Array<number>(times).fill(amount);
const card = "Everyday card";
const bank = "Checking";

const series: Series[] = [
  { merchant: "Netflix", envelope: "Streaming", latestAgo: 9, amounts: [17.99, ...same(15.99, 13)] },
  { merchant: "Spotify", envelope: "Streaming", nextIn: 8, amounts: same(11.99, 14) },
  { merchant: "Disney+", envelope: "Streaming", latestAgo: 4, amounts: [9.99] },
  { merchant: "Hulu", envelope: "Streaming", latestAgo: 112, amounts: same(9.99, 8) },
  { merchant: "iCloud", description: "APPLE.COM/BILL ICLOUD STORAGE", envelope: "Software", nextIn: 12, amounts: same(2.99, 14) },
  { merchant: "New York Times", envelope: "Software", nextIn: 19, amounts: same(4, 9) },
  { merchant: "Costco", description: "COSTCO ANNUAL MEMBERSHIP RENEWAL", envelope: "Memberships", nextIn: 11, everyMonths: 12, amounts: [65, 65] },
  { merchant: "Amazon Prime", envelope: "Memberships", nextIn: 143, everyMonths: 12, amounts: [139, 139] },
  { merchant: "Planet Fitness", envelope: "Health", nextIn: 6, amounts: same(15, 14) },
  { merchant: "Maple Court Apartments", description: "MAPLE COURT RENT", envelope: "Housing", paidFrom: bank, nextIn: 5, amounts: [...same(1480, 8), ...same(1425, 6)] },
  {
    merchant: "Riverbend Electric", envelope: "Utilities", paidFrom: bank, latestAgo: 6,
    amounts: [193.4, 104.15, 92.8, 108.6, 131.25, 138.9, 121.4, 97.35, 94.1, 99.8, 112.45, 121.7, 118.2, 101.3, 90.1, 105.9, 127.7, 135.2, 118.65, 95.2],
  },
  { merchant: "Lakeside Water District", envelope: "Utilities", paidFrom: bank, nextIn: 3, everyMonths: 2, amounts: [61.2, 74.85, 88.1, 66.4, 58.75, 60.3, 71.9] },
  { merchant: "T-Mobile", envelope: "Phone & internet", nextIn: 13, amounts: same(85, 14) },
  { merchant: "Xfinity", envelope: "Phone & internet", nextIn: 21, amounts: [...same(79, 5), ...same(75, 9)] },
  { merchant: "Progressive", description: "PROGRESSIVE INSURANCE", envelope: "Insurance", paidFrom: bank, nextIn: 47, everyMonths: 6, amounts: [612.4, 598.2, 598.2] },
  // Not sure yet: two charges each, from merchants no rule knows.
  { merchant: "BrightNest Home", envelope: "Household", latestAgo: 12, amounts: [39, 39] },
  { merchant: "Pinecone Learning", envelope: "Kids", latestAgo: 16, amounts: [24, 24] },
  // Shopping. None of this should show up.
  { merchant: "Kroger", envelope: "Groceries", latestAgo: 2, amounts: [92.14, 118.42, 87.33, 104.9] },
  { merchant: "Costco", description: "COSTCO WHSE #0123", envelope: "Groceries", latestAgo: 14, amounts: [184.22, 203.18, 176.4, 190.02] },
  { merchant: "Starbucks", envelope: "Eating out", latestAgo: 1, amounts: [6.45, 6.45, 6.45] },
  { merchant: "Amazon", description: "AMZN MKTP", envelope: "Household", latestAgo: 3, amounts: [23.99, 41.5, 12.75] },
  { merchant: "Harbor Hardware", envelope: "Household", latestAgo: 40, amounts: [57.3] },
];

export function samplePurchases(today: DateOnly): Purchase[] {
  let id = 1;
  return series.flatMap(({ merchant, description, envelope, paidFrom = card, nextIn, latestAgo, everyMonths = 1, amounts }) =>
    amounts.map((amount, turn) => {
      const date =
        nextIn === undefined
          ? addMonths(addDays(today, -latestAgo!), -turn * everyMonths)
          : addMonths(addDays(today, nextIn), -(turn + 1) * everyMonths);
      return {
        id: id++, date, merchant, envelope, paidFrom,
        merchantKey: merchant.toLowerCase(),
        description: description ?? merchant.toUpperCase(),
        cents: Math.round(amount * 100),
      };
    }),
  );
}

const old = (id: number, name: string, amount: number, status: OldItem["status"], frequency = "monthly", remind = true): OldItem =>
  ({ id, name, cents: Math.round(amount * 100), frequency, status, remind });
export const sampleOldItems: OldItem[] = [
  old(1, "Netflix", 15.99, "confirmed"),
  old(2, "Spotify", 11.99, "confirmed", "monthly", false),
  old(3, "Maple Court Apartments", 1480, "confirmed"),
  old(4, "Riverbend Electric", 112.4, "confirmed"),
  old(5, "T-Mobile", 85, "confirmed"),
  old(6, "Xfinity", 79, "confirmed"),
  old(7, "Planet Fitness", 15, "paused"),
  old(8, "Kroger", 98.2, "dismissed", "weekly"),
  old(9, "Starbucks", 6.45, "dismissed", "weekly"),
  old(10, "iCloud", 2.99, "suggested"),
  old(11, "Lakeside Water District", 61.2, "suggested", "every 2 months"),
];
