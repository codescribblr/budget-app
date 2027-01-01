# The home page

`/new` answers "where do I stand?" in one look. It isn't a list of chores.

## Who it's for

Someone who opens Jarback a few times a week, often on a phone, usually for one of these:

1. See account balances and Available to save.
2. Check an envelope before buying something. They do the math in their head, in a second or two.
3. Review purchases that came in on their own.
4. Fund the new month, or cover an envelope that went over.
5. Look at their net worth.

**In 5 seconds they should know:** whether the numbers can be trusted, how much is available, and what's left in the envelopes they use.

## What it shows, in order

| Section | What's in it |
| --- | --- |
| **Status** | "You're caught up", or the one next thing to do with a button. All the checks are one tap away. |
| **Available to save** | The number, with bank, card and envelope totals under it. It says so when purchases are waiting, because the number may drop. |
| **Your envelopes** | One line each: balance, what it gets each month, and what's coming up. Search finds the rest. |
| **What stands out** | Up to three things in their own numbers that are different from usual, each with a link to act on it. Not there when nothing is. |
| **Net worth** | The total and the change over 30 days. |
| **Account balances** | The six used most. The rest are folded away. |
| **Everything else** | Property, investments, vehicles and other assets, and loans, folded by kind with a total for each. |
| **Goals** | The ones that are past due, falling behind or due soon. Otherwise, the one due next. |

The rules for **What stands out** and **Goals** are in [their own note](HOME_INSIGHTS.md).

Home keeps the list short. Open **All envelopes** to compare the monthly budget with projected income, try edits and review spending. The totals stay visible as you scroll through Envelopes.

## The status checks itself off

Nobody marks anything as done. Each check reads the budget ([`home-status.ts`](../src/lib/home-status.ts)), so it doesn't matter whether a person, a bank connection or an AI agent did the work.

| Check | Done when |
| --- | --- |
| Purchases | Nothing is waiting for review, and something was recorded in the last 7 days |
| Balances | No account in use looks behind |
| Envelopes | None is below zero |
| This month | Money has gone into envelopes. Through day 5, it also asks for the rest while there's money to do it |

**An account looks behind** when money moved at least 3 days after its balance last changed and doesn't add up to zero. A transfer that came in and went right back out is fine, and so is a quiet savings account. Nobody has to confirm "still the same". Only accounts included in the totals count.

**Each button opens just what it’s about.** "Cover" lists only the envelopes below zero, "Update" lists only the balances that look behind, and "Review" goes to the purchases that are waiting. The filter is in the address, so opening an envelope and coming back keeps it.

**Only one thing is asked for at a time**, in this order: fund a new month, review purchases, update balances, cover envelopes, allocate a paycheck.

## Which envelopes show

- **Pinned** ones always show, first. Pins belong to a person, not to the budget.
- **Most used** ones fill the list to six. The score is purchases plus times opened over 90 days, so an envelope someone often opens just to check moves up too. A new budget starts with purchases alone.
- **Also worth a look** lists others, only with a reason: over budget, or a charge that's coming up and doesn't fit. An envelope already on the list keeps its place and shows the reason there, so nothing jumps around.
- **Payments that next month's funding covers** share one line with their total. Near the end of a month most bill envelopes are waiting for that, so it isn't a problem to fix.

**Coming up** is the known charges in the next 14 days, from [Subscriptions & bills](SUBSCRIPTIONS.md). If the balance doesn't cover them, it says whether next month's funding will. Without a known charge, it may show what the envelope is expected to still spend this month.

**The words say what it is.** Most of these are on autopay or are habits, so nothing is called "due". Each names the merchant and its type, like "Nebula subscription: $30.00 expected Dec 30". The type is a subscription, a bill, giving or an annual fee only when the merchant or the bank's text supports it. Anything else is a "regular payment". An amount that changes each time says "about".

This is all arithmetic. No AI is used.

## Everything else

Each kind is one line with its total, and opening it lists every record, largest first. The first kind starts open. After that, the browser remembers which ones were left open in each budget.

- **A bar shows how much of an asset is theirs.** It appears when a loan is linked to the asset, and the amount owed opens the loan. Two loans on one asset are added together. The line's total is what's left after those loans.
- **Other loans** has the ones that aren't linked to an asset. Paid-off loans aren't listed.
- **Totals wait for both lists.** If the assets or the loans can't be read, the card says so instead of showing a total that leaves something out.
- Someone with no assets or loans doesn't see the card.

The rules are in [`home-owned.ts`](../src/lib/home-owned.ts).

## A new budget’s first month

A card on the home page lists five steps, and these check themselves off too. "Catch up after your first week" is done when spending is added about a week in. "Look back at your first month" is done when the report is opened once that month is over. Someone who starts after the 20th gets the following month instead.
