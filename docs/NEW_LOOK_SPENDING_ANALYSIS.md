# Longer-term spending analysis (N07)

Reports in the new look answer four questions. Each answer ends in something the person can do about it.

| Question | Where | What they can do next |
| --- | --- | --- |
| Am I spending faster than usual this month? | Spending review, when it shows this month | Open what's ahead of usual, cover an overdrawn envelope, see which usual spending hasn't shown up yet |
| What's getting more or less expensive? | Trends (`?view=trends`) | See what's behind a change, open that envelope or merchant, review the envelope's amount |
| How often do I go over plan, and does an amount need to change? | Plan check (`?view=plan`) | Review the suggested amount in Envelopes |
| For one envelope, where does the money go, what's typical, and what stands out? | One envelope (`?view=envelope&categoryId=…`) | Open the merchant, purchase or month behind a number |

Net worth stays as it was.

## One rule for refunds

**Spending is purchases minus refunds.** Home, the envelope money dialog, envelope balances, goals and the classic reports already count it this way. Only the new Reports page listed refunds separately, so a returned $300 coat still looked like $300 spent.

- Money in counts as a refund when it's in an ordinary envelope. It lowers that envelope, that merchant and the month it arrived in.
- Money in with no envelope is never subtracted. It could be a paycheck.
- System categories (transfers, card payments, income) and the income buffer are left out, as before.
- A month can be below zero when more came back than went out. It's shown that way rather than hidden.

Every report view says this in the same words. The Envelopes page uses the same rule by default, so its suggestion matches the plan check. Its "Subtract credits" box still turns that off for one envelope.

## Periods and incomplete data

An unfinished month or a missing import can look like a trend, so each view says which months it used.

- **Only complete months are compared.** The current month appears as "so far" and never counts in an average.
- **The last month counts once it looks finished**: something is recorded in its last five days or later.
- **The first month counts** only if the history starts on its first day or earlier.
- **A month with nothing recorded is left out**, and the page says so. It isn't treated as a $0 month.
- **A thin month** (under 40% of the usual number of transactions) counts, with a warning.
- **A quiet account or card** is named when it usually has activity and has none in a recent month. A forgotten card is the most common gap.

## How each part is worked out

### Pace

Uses up to six complete months, and needs at least three.

- *Usual by now* is the middle (median) of what those months had reached by the same day. One big month doesn't move it much.
- The shaded band runs from the lowest to the highest of those months.
- It's "about usual" within $25 or 10%, whichever is more.
- If the newest transaction is more than three days old, the comparison stops at that day. Otherwise a late import would look like slow spending.
- There's no verdict before the 5th. A bill that lands a day early would decide it.
- *Where the month may finish* adds what those months went on to spend after this day. It's a range, not a promise.
- Envelopes ahead of their own usual are listed. So are regular bills that haven't shown up yet, which means every one of those months had most of it by now.

### Trends

- Compares the average month in the last 3, 6 or 12 months with either the months before or the same months a year earlier. A year earlier is the default when the history allows it, because seasons cancel out.
- A change is listed when it's at least $10 a month, and either 10% or well past the envelope's usual month-to-month swing. That second part catches a mortgage that went up 4%.
- **One-time differences are kept apart.** If taking out the single largest purchase removes more than half of the change, it isn't a trend. A $1,900 vet bill doesn't mean pets are getting more expensive.
- For a merchant, the reason is split into going more often and paying more each time.
- For an envelope, the reason is the merchants behind most of the change.

### Plan check

- Replaces the three-month check. Covers 3, 6 or 12 complete months.
- Compares with **today's** monthly amounts. Past amounts are only saved in months when money was allocated, so a history of them would have holes. Today's amount is also the one that can be changed.
- The whole-budget chart includes everyday envelopes only, with the plan for those same envelopes. Spending outside the plan is stated under it.
- Suggestions come from `calculateEnvelopeHistory`, the same tested code as the Envelopes page. "Review amount" opens that page on the same number of months, so both give the same answer.
- One difference remains: the Envelopes page counts last month as soon as it ends, even if its transactions aren't all in yet. Until they are, its suggestion can be a little lower.
- Yearly envelopes get their own section: spent so far this year against the yearly amount, last year's total, and what's set aside.
- Reserves and goals are left out. They're measured by balance, not monthly spending.

### One envelope

- Works for archived envelopes too. They have history but no plan to change.
- *Typical* is the median month and the median purchase. The average and the largest purchase are shown beside them. A yearly cost leads with its total instead, because most of its months are $0.
- Advice about the amount always uses the last six complete months, whatever period is shown, so it matches Plan check.
- *Stands out* lists purchases far above this envelope's own normal (above the upper quartile by 1.5 times the middle spread, at least twice the typical purchase, and at least $25), and merchants that are new in the last three months.

## What happened to each classic chart

| Classic | Now | Why |
| --- | --- | --- |
| Monthly spending trend | Kept, in Trends | Gives the overall direction. Now separates the two periods being compared. |
| Budget vs. actual | Kept, in Plan check | Now compares matching envelopes, and counts how often rather than only drawing it |
| Category spending trends | Rethought, in Trends | Ten crossing lines are hard to read. A ranked list says what changed and why. |
| Merchant spending trends | Rethought, in Trends | Same |
| Spending velocity | Rethought as Pace | Average dollars per day by month is the monthly total again, divided by 30 |
| Category monthly trend | Kept, in One envelope | |
| Merchant breakdown | Kept, in One envelope | |
| Average, largest transaction | Kept, in One envelope | |
| Year-to-date against a yearly amount | Kept, in Plan check and One envelope | |
| Spending by category (pie) | Already replaced by Spending review | Ranked bars compare better than slices |
| Day of week | Dropped | Shows when a bank posted a purchase as much as when it was made, and leads to no change |
| Week of month | Dropped | Pace answers this, and compares it with your own usual |
| Transaction sizes | Dropped | The typical purchase and the ones that stand out say the same thing in words |
| Recurring transactions by category | Dropped here | Subscriptions & bills owns this |

## Code

- `src/lib/spending-history/` holds the calculations, without React or database code, with tests.
- `GET /api/reports/spending-history` returns one compact list of purchases and refunds for up to 24 complete months and the current one. Trends, Plan check and One envelope work from that one read, so changing the range is instant. Pace asks for six months.
- `src/components/new-look/reports/` holds the views. `budget-reports.tsx` holds the page, its tabs and the Spending review.
- No migration. Nothing is written.

## Who can use it

Same as before: Premium with Advanced Reporting turned on. Without it, the Spending review still works for any dates, and the other views explain what they would show.
