# Subscriptions & bills

**Status: a local preview on made-up data.** The search has been tuned on one real budget, read-only. No one can see the pages on jarback.com, nothing is sent, and no AI is called. The database update is a proposal and hasn't been approved.

This replaces recurring transactions in the new interface. In code it's called "recurring charges", because "subscription" already means a person's Jarback plan.

## The idea

You shouldn't have to manage this. The app looks at your transactions, works out what repeats, and speaks up when something is due or costs more. There's no Detect button and nothing to confirm.

- **Who it's for:** someone who opens Jarback a few times a week, mostly on a phone. They don't come here to do work. They come because an alert sent them, or to ask "what am I paying for?"
- **What they should get in 5 seconds:** what changed, what it all costs, and what's due next.

| Page | What it shows first |
| --- | --- |
| `/new/subscriptions` | What changed lately. Then the monthly cost of subscriptions and of bills, what's due in the next 2 weeks, and the full list. |
| `/new/subscriptions/[id]` | The latest change and the next charge. Then every payment, alerts for this one, and why it's on the list. |
| `/new/subscriptions/alerts` | The three alerts with an example of each, which day the roundup comes, where to send them, and which items are set differently. |
| `/new/subscriptions/alerts/[message]` | Everything that was in one email, with a switch for each. The email links here. |

Two folded sections sit at the bottom of the list. "Not sure" holds guesses you can answer or ignore. "Looks stopped" holds charges that quit coming.

**Left out on purpose:** confidence scores, a review queue, bulk actions, adding one by hand, and paychecks. Income has its own page.

**What we took from others:** Rocket Money only alerts on a price rise above [$1.99 and 5%](https://www.rocketmoney.com/learn/personal-finance/is-there-an-app-that-can-tell-me-when-my-subscription-price-increased), which would miss a $1 increase, so ours is more sensitive for fixed prices. Monarch groups by merchant and [keeps the payment history with each one](https://www.monarchmoney.com/whats-new/track-recurring-bills-and-subscriptions). We do too.

## What was wrong with the old one

| Old behavior | What we do instead |
| --- | --- |
| It only searches when someone presses Detect. | Search every day and after each import. |
| Every guess waits for you to confirm it. | Show it right away. Hide is one tap. |
| One charge gives no next date, so no reminder. | A known subscription counts after one charge. |
| It splits a merchant's history by amount, so a price increase looks like a different item. | Follow each bill from one charge to the next, through price changes. Two bills from one company stay separate. |
| The "amount changed" alert can never fire. It only looks at charges within the greater of $5 or 5%, then only alerts on a bigger change than that. | Compare each charge with the usual one. |
| After a bigger price change it says the payment was missed, then turns the item off. | A new price is still the same bill. |
| It only reads transactions added by one person. | Read the whole budget, whoever imported it. |

**Kept:** the list of merchants people already have, their confirmed and dismissed choices, and the notification system (bell, email, phone).

## How it finds them

First it leaves out what isn't a purchase: income, transfers, card payments, and money moved to savings ([`purchases.ts`](../src/lib/recurring-charges/purchases.ts)).

Then it follows the trail ([`streams.ts`](../src/lib/recurring-charges/streams.ts)). For each merchant, it links every charge to the one it most likely continues as, using the date, the amount, the account number in the bank's text, and the card. It keeps the longest believable trail, sets it aside, and looks again at what's left. That's how it tells apart two houses on one electric company, or several web domains that renew on different days.

A trail has to be more than luck:

- A shop needs six matching charges, all close to the day.
- A price that shows up most weeks always has a match a month or a year later, so that proves nothing.
- Something that repeats once or twice a year has to match closely on date and price.

Then the rules decide. They're free, and the first one with an answer wins ([`rules.ts`](../src/lib/recurring-charges/rules.ts)).

1. **You said so.** Keep or hide always wins.
2. **It's a shop.** Kroger every Friday isn't a bill.
3. **It only bills on a schedule.** Netflix counts after one charge. The price tells a monthly plan from a yearly one.
4. **It reads like a bill and it's on a schedule.** Three charges a month apart from an electric company count, even if the amount changes. So do two a year apart.
5. **Same amount, on a schedule.** Three or more times counts, or twice for a yearly charge.
6. **Same day, amount moves.** A monthly one takes at least six, with little else from that merchant.
7. **Maybe.** It repeated, but the rules can't be sure. This is the only case AI sees.

Anything else isn't recurring. An item in "maybe" never sends an alert.

It also keeps a normal gap apart from a real stop. A charge only counts as missed if newer purchases came in from the same card or account. Otherwise you just haven't imported yet. A card with nothing new for three months, while others are busy, counts as closed.

**Known weak spots:**

- A merchant that isn't on our list needs two or three charges before it shows up.
- After the last charge, an item you canceled looks active until the next one is well overdue.
- A plan that changes its schedule, such as monthly to yearly, shows the old one until then too.
- Two bills from one company show the same name. The amount, date and envelope tell them apart.
- A Costco membership paid at the register looks like groceries, and app stores (Apple, Google) hide what was bought.
- It has only been tuned on one real budget. Other banks write their text differently.

### What AI does

For a "maybe", it answers one question: does this merchant normally bill on a schedule? It sees the merchant's name, a rounded dollar amount, how often, and how many times. It never sees dates, accounts, the bank's text, or payments to a person such as Zelle.

AI is off when the budget has AI features turned off. The rules still work, and the maybes stay in "Not sure".

### What AI costs

**This is an estimate, not a bill.** It uses Gemini 3.1 Flash-Lite at $0.25 per million tokens in and $1.50 per million out. A token is about three quarters of a word. Those prices came from third-party trackers, so check Google's page before release.

| | Estimate |
| --- | --- |
| One request, up to 25 merchants | $0.0017 |
| First look at a budget, 50 merchants at most | $0.0035 |
| Each month after, 20 merchants at most | $0.0014 |
| 1,000 budgets | about $3.50 once, then up to $1.40 a month |

Real use could run three times that. The caps are in [`ai.ts`](../src/lib/recurring-charges/ai.ts):

- 50 merchants on the first look, then 20 a month per budget.
- 2,000 merchants a day for everyone together. At that cap, a day costs about 14 cents.
- Every question counts, even if no answer comes back.
- An answer is saved and never asked again. If the merchant is in our shared directory, the answer helps every budget.
- Past a cap, an item stays in "Not sure" and costs nothing.

## The three alerts

The numbers are in [`alerts.ts`](../src/lib/recurring-charges/alerts.ts) and are starting points to tune.

| Alert | When | Example |
| --- | --- | --- |
| **Weekly roundup** | Once a week, on Sunday unless you pick another day. It lists everything due in the next 7 days. | "3 due this week, about $1,559." |
| **Price went up** | A fixed price rises at least 50¢ and 1%, compared with the price it had settled on and the last charge. | "Netflix went up $2.00." |
| **Much higher than usual** | A bill that varies is over its usual by $20 or more, by 20% or more, and by three times its normal wobble. Without a year of history: $25 and 30%. A fixed price that jumps $20 and 40% counts too. | "Riverbend Electric was higher than usual. $75.20 more than last December." |

- **"Usual" for a power bill** is the same time last year, adjusted for how this year has been running. A cold January isn't a surprise. With less than a year of history, it's the middle of the last six.
- **The roundup is on by default and holds everything.** A reminder for each charge gets noisy fast, because the same payments come up every month. Grouped, it's one message a week, so nothing has to be left out to keep it quiet.
- **Yearly and twice-a-year charges show up twice:** once 14 to 20 days ahead under "Renewing soon", so there's time to cancel, and again the week they're due.
- **A week with nothing due sends nothing.** If the daily job misses the day, the roundup can still go out up to 2 days late.
- **One message a day at most** for each budget. A price change found on roundup day rides along in the roundup. One found later that day waits until tomorrow.
- **The first look is silent,** and importing old statements never sets off alerts.
- **Settings are per person.** Each item follows your usual settings until you change it there.

### Turning things off from an email

Every email ends with "Don't want all of these? Choose which ones you get." The link opens a page with everything that was in that email and a switch for each, plus one switch to turn off the whole kind. An email about one thing says "Don't want this? Turn it off here." and opens the same page.

Someone can also turn the roundup off and switch single items back on. Then it only has those.

The link asks for a sign-in if you're signed out, then goes to the page. That way, forwarding an email doesn't let anyone else see or change your alerts.

## What we store

The proposed update is [`migrations/proposed/recurring_charges.sql`](../migrations/proposed/recurring_charges.sql). Nothing runs files in that folder. Its tests run with the other database tests in `scripts/test-release-database.py`.

| Table | Holds |
| --- | --- |
| `recurring_charges` | One row per subscription or bill, and whether you said keep or hide |
| `recurring_charge_transactions` | Which payments belong to it |
| `recurring_charge_preferences` | One person's alert choices for one item |
| `recurring_charge_messages` | Messages sent, one a day and one roundup a week at most |
| `recurring_charge_alerts` | What each message said, so nothing repeats and the email's link can list it |
| `recurring_charge_budgets` | Whether a budget uses the old or new system |
| `merchant_billing_facts` | AI answers about merchants in the shared directory. No budget data. |

Any member of a budget can see its list. Owners and editors can hide or keep. Viewers can still set their own alerts. A person can belong to several budgets, and nothing here stops budgets from being linked later.

## Moving from the old one

A budget with old recurring items sees the offer once, in place of the page. One tap switches the whole budget:

- Confirmed and paused items come over, even if the new search isn't sure about them. A reminder you turned off stays off.
- Dismissed items stay hidden.
- Guesses nobody confirmed get a fresh look.
- Nothing is deleted, and the Alerts page has a way back.

A budget with no old items just starts on the new one.

**Nobody gets both.** Each budget is on one system. If you're in two budgets and one is still on the old system with active items, you keep the old alerts and the new ones wait until that budget moves too. The jobs check this, and the database refuses a notification from the wrong system as a backstop.

## Later: help canceling

Nothing is built for this. Here's where it fits:

- **Where:** a "Cancel this" button on an item's page, under Next charge. The roundup's "Renewing soon" part could link to it.
- **What it needs:** a table of actions tied to `recurring_charges` (who asked, what was sent, what came back), and how to cancel each merchant, next to `merchant_billing_facts`.
- **A good first step:** "I canceled this." The search already notices when charges stop, so it could warn you if one comes back.

## What works and what's a stub

| Piece | State |
| --- | --- |
| Search, rules, dates, alert decisions, wording | Works on plain data, with tests |
| Emails | Built with the app's own email template. Nothing sends them. |
| Pages | Work, on made-up purchases run through the real search |
| Merchant list | More than 50 national brands, plus the setup page's list of common bills and shops |
| AI question | Limits and privacy filter work. Nothing calls an AI. |
| Daily run (`run.ts`) | Written, not connected to a job or the database |
| Saving | Only changes the open page |
| Database | Proposed and tested locally |

To see the pages: run the app locally and open `/new/subscriptions`. The Preview menu at the top switches between states.

## Before release

1. Tune the search on more real budgets, with other banks, until it's accurate.
2. Approve the database update, give it the next number, and move it to `migrations/`.
3. Fill the pages from the database (`data.tsx`) and connect the daily run and the after-import run. Match each saved item to a new result by the payments they share, not by `key`, which can change. Otherwise a "hide" could land on the wrong one of two similar bills.
4. Make the old job skip budgets that moved, and make the old Detect button and API refuse them.
5. Point these at the new data for budgets that moved, so none of it goes stale: the AI agents' `get_recurring`, `/api/v1/recurring-transactions` and the export, category reports, dashboard activity, and the help pages. `get_recurring` also returns paychecks today, so keep those coming from Income.
6. Add the new tables to backups, restore, account deletion, and merchant merging.
7. Send people to the right page when they switch between classic and new.
8. Link Alerts from Settings → Notifications, and point the "Manage notification preferences" line in these emails at it. It stays a Premium feature, like the old one.
9. Make an email's link open in the budget it's about, even if another one is open.
10. Turn on `release.ts`.
11. Once everyone has moved, delete the old pages, job, tables, and the three `RECURRING_TRANSACTIONS_*` plans.
