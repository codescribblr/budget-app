# Subscriptions & bills

This replaces recurring transactions. It's a Premium feature, and it lives in the new interface.

The old recurring transactions pages stay until every budget has moved. See [What's left](#whats-left). In code it's called "recurring charges", because "subscription" already means a person's Jarback plan.

## The idea

You shouldn't have to manage this. The app looks at your transactions, works out what repeats, and speaks up when something is coming up or costs more. There's no Detect button and nothing to confirm.

- **Who it's for:** someone who opens Jarback a few times a week, mostly on a phone. They don't come here to do work. They come because an alert sent them, or to ask "what am I paying for?"
- **What they should get in 5 seconds:** what changed, what it all costs, and what's coming up next.

| Page | What it shows first |
| --- | --- |
| `/new/subscriptions` | What changed lately. Then the monthly cost of subscriptions and of bills, what's expected in the next 2 weeks, and the full list. |
| `/new/subscriptions/[id]` | The latest change and the next charge. Then every payment, alerts for this one, and why it's on the list. |
| `/new/subscriptions/alerts` | The three alerts with an example of each, which day the roundup comes, where to send them, and which items are set differently. |
| `/new/subscriptions/alerts/[message]` | Everything that was in one email, with a switch for each. The email links here. |

Two folded sections sit at the bottom of the list. "Not sure" holds guesses you can answer or ignore. "Looks stopped" holds charges that quit coming.

**Left out on purpose:** confidence scores, a review queue, bulk actions, adding one by hand, and paychecks. Income has its own page.

**What we took from others:** Rocket Money only alerts on a price rise above [$1.99 and 5%](https://www.rocketmoney.com/learn/personal-finance/is-there-an-app-that-can-tell-me-when-my-subscription-price-increased), which would miss a $1 increase, so ours is more sensitive for fixed prices. Monarch groups by merchant and [keeps the payment history with each one](https://www.monarchmoney.com/whats-new/track-recurring-bills-and-subscriptions). We do too.

## What was wrong with the old one

| Old behavior | What we do instead |
| --- | --- |
| It only searches when someone presses Detect. | Search every day, and again when someone opens the page after transactions change. |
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
7. **The bank's text says so.** A charge that calls itself a subscription or membership counts after one. With no second charge in 45 days, we take it as yearly.
8. **Maybe.** It repeated, but the rules can't be sure. It waits in "Not sure" until the next charge settles it or someone answers.

Anything else isn't recurring. An item in "maybe" never sends an alert.

It also keeps a normal gap apart from a real stop. A charge only counts as missed if newer purchases came in from the same card or account. Otherwise you just haven't imported yet. A card with nothing new for three months, while others are busy, counts as closed.

**Known weak spots:**

- A merchant that isn't on our list needs two or three charges before it shows up.
- After the last charge, an item you canceled looks active until the next one is well past its usual date.
- A plan that changes its schedule, such as monthly to yearly, shows the old one until then too.
- Two bills from one company show the same name. The amount, date and envelope tell them apart.
- A Costco membership paid at the register looks like groceries, and app stores (Apple, Google) hide what was bought.
- It has only been tuned on one real budget. Other banks write their text differently.

### AI isn't connected

No AI is called. The limits and the privacy filter are written and tested in [`ai.ts`](../src/lib/recurring-charges/ai.ts), so it can be added if "Not sure" gets long.

For a "maybe", it would answer one question: does this merchant normally bill on a schedule? It would see the merchant's name, a rounded dollar amount, how often, and how many times. It would never see dates, accounts, the bank's text, or payments to a person such as Zelle. It would stay off for a budget with AI features turned off.

### What AI would cost

**This is an estimate, not a bill.** It uses Gemini 3.1 Flash-Lite at $0.25 per million tokens in and $1.50 per million out. A token is about three quarters of a word. Those prices came from third-party trackers, so check Google's page first.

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
| **Weekly roundup** | Once a week, on Sunday unless you pick another day. It lists every payment expected in the next 7 days. | "3 payments expected this week, about $1,559." |
| **Price went up** | A fixed price rises at least 50¢ and 1%, compared with the price it had settled on and the last charge. | "Netflix went up $2.00." |
| **Much higher than usual** | A bill that varies is over its usual by $20 or more, by 20% or more, and by three times its normal wobble. Without a year of history: $25 and 30%. A fixed price that jumps $20 and 40% counts too. | "Riverbend Electric was higher than usual. $75.20 more than last December." |

- **"Usual" for a power bill** is the same time last year, adjusted for how this year has been running. A cold January isn't a surprise. With less than a year of history, it's the middle of the last six.
- **The roundup is on by default and holds everything.** A reminder for each charge gets noisy fast, because the same payments come up every month. Grouped, it's one message a week, so nothing has to be left out to keep it quiet.
- **Yearly and twice-a-year charges show up twice:** once 14 to 20 days ahead under "Renewing soon", so there's time to cancel, and again the week they're expected.
- **A week with no payments sends nothing.** If the daily job misses the day, the roundup can still go out up to 2 days late.
- **One message a day at most**, however many budgets you have. A price change found on roundup day rides along in the roundup. One found later that day waits until tomorrow.
- **Moving over is quiet.** Price changes from before a budget moved, or before someone joined it, never set off an alert. Neither does importing old statements.
- **Settings are per person.** Each item follows your usual settings until you change it there.

### More than one budget

Somebody with several budgets gets one email and one phone alert, with a section for each budget that has news. The subject adds the budgets together, and each section has its own link and its own "Choose which ones you get". A section is only there for a budget that person can open, so somebody who shares only Personal never sees Rentals.

The bell still gets one line for each budget, because each opens the budget it's about.

The job looks at every budget first and sends afterward. If it runs out of time, a budget it didn't reach goes first the next day, in an email of its own.

### Turning things off from an email

Every email ends with "Don't want all of these? Choose which ones you get." The link opens a page with everything that was in that email and a switch for each, plus one switch to turn off the whole kind. An email about one thing says "Don't want this? Turn it off here." and opens the same page.

Someone can also turn the roundup off and switch single items back on. Then it only has those.

The link asks for a sign-in if you're signed out, then goes to the page and opens the budget the email was about. That way, forwarding an email doesn't let anyone else see or change your alerts.

## What we store

The tables come from [`175_recurring_charges.sql`](../migrations/175_recurring_charges.sql), tested in `scripts/test-release-database.py`.

| Table | Holds |
| --- | --- |
| `recurring_charges` | One row per subscription or bill, and whether you said keep or hide |
| `recurring_charge_transactions` | Which payments belong to it |
| `recurring_charge_preferences` | One person's alert choices for one item |
| `recurring_charge_messages` | Messages sent, one a day and one roundup a week at most |
| `recurring_charge_alerts` | What each message said, so nothing repeats and the email's link can list it |
| `recurring_charge_budgets` | Whether a budget uses the old or new system |

The list is a saved copy of what the search found. When transactions change, or a new day starts, the next look searches again and updates it ([`store.ts`](../src/lib/recurring-charges/store.ts)). Each new result is matched to a saved item by the payments they share ([`match.ts`](../src/lib/recurring-charges/match.ts)), so a "hide" stays on the right one of two similar bills.

Any member of a budget can see its list. Owners and editors can hide or keep. Viewers can still set their own alerts. A person can belong to several budgets, and nothing here stops budgets from being linked later.

## Moving from the old one

A budget with old recurring items sees the offer once, in place of the page. One tap switches the whole budget:

- Confirmed and paused items come over, even if the new search isn't sure about them. A reminder you turned off stays off.
- Dismissed items stay hidden.
- Guesses nobody confirmed get a fresh look.
- Nothing is deleted, and the Alerts page has a way back.

A budget with no old items just starts on the new one.

**Nobody gets both.** Each budget is on one system. If you're in two budgets and one is still on the old system with active items, you keep the old alerts and the new ones wait until that budget moves too. The jobs check this, and the database refuses a notification from the wrong system as a backstop.

**Nothing goes stale for a budget that moved.** The old pages send people to the new one. The old Detect button and API refuse changes, and reading through the API gives the new items in the old shape. AI agents, exports, backups and category reports all use the new items. `get_recurring` takes paychecks from Income.

## Later: help canceling

Nothing is built for this. Here's where it fits:

- **Where:** a "Cancel this" button on an item's page, under Next charge. The roundup's "Renewing soon" part could link to it.
- **What it needs:** a table of actions tied to `recurring_charges` (who asked, what was sent, what came back), and how to cancel each merchant.
- **A good first step:** "I canceled this." The search already notices when charges stop, so it could warn you if one comes back.

## How it runs

| Piece | Where |
| --- | --- |
| Search, rules, dates, alert decisions, wording | Plain functions in [`src/lib/recurring-charges/`](../src/lib/recurring-charges/), tested without a database |
| Reading and saving | [`store.ts`](../src/lib/recurring-charges/store.ts). It uses the server's access for reads, so it always filters by budget. |
| The daily check | [`run.ts`](../src/lib/recurring-charges/run.ts), inside the old `check_recurring_transactions` job, at 8:00 UTC |
| Pages | [`data.tsx`](../src/components/new-look/subscriptions/data.tsx) and `/api/new/subscriptions` |

If one budget's check fails, the others still run and the next day tries again.

## What's left

1. Try the search on budgets with other banks, and tune it.
2. Once every budget has moved, delete the old pages, API writes, job, tables, and the three `RECURRING_TRANSACTIONS_*` plans.
