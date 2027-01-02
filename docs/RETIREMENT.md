# Retirement planning in the new interface

`/new/retirement` (N10). It answers four questions with what the budget already knows: when could I retire, will the money last, what would I actually be living on, and what would change the answer most?

## Who it's for

Somebody who keeps a budget and wonders about retirement a few times a year: after a raise, after a statement arrives, or when a big decision comes up. They mostly look on a laptop, and check or play with it on a phone. They aren't a planner, and they don't know what a required minimum distribution is. Many own property, and have more in a house than in the bank.

In five seconds a first-time visitor should understand: **an age range they could retire, whether the age they picked works, and how much of what they own they could really spend by then.**

| Job | What the page does |
|---|---|
| When could I retire? | The first thing on the page is an age range, like "Around 63 to 67". |
| Will it last? | One sentence for the age they picked, and the smallest change that would close a gap. |
| What would I live on? | A table puts today, the earliest age and the age they picked next to each other: what they'd own, what a month would cost, and what would pay for it. |
| Where does the money come from, year after year? | Two charts on the same ages. One shows each month's costs and what pays them. The other shows what they own, with net worth as a line. Any year opens up below them. |
| What if…? | Four controls. Every change shows right away and isn't saved until they say so. |
| What matters most? | A short list ranked by real effect on their own numbers, good and bad. Each one can be tried with a click. |
| Can I trust it? | What looks off is listed near the top, with how much it changes the answer. What came from the budget and what we assumed are all in plain sight and changeable. |

## What we took from others

- **Fidelity's retirement score** tests a plan against weak markets instead of only average ones, and offers the same few levers: save more, spend less, retire later. We do both, but show ages and dollars instead of a score.
- **ProjectionLab and Boldin** show income against spending for every year, and what somebody owns as it's used up. We keep that to two charts and one year at a time, and leave out their dozens of inputs.

## What we left out

- **A success percentage.** "82% likely" sounds more exact than it is. We show a range and say what the range means.
- **Classic's long form.** Of its ten settings, three are controls on the page (with living costs added), and the rest are assumptions with a sensible start. Required withdrawals aren't a setting, because the law decides them.
- **State taxes, the 3.8% federal tax on investment income over $200,000 ($250,000 for a couple), help paying for health insurance, long-term care, and a partner's separate benefits.** The page says what it leaves out.
- **Ways around the 10% early withdrawal tax,** like leaving a job at 55 or later. Counting the tax makes the answer a little cautious.

## The page

1. **The answer.** The age range, then the chosen age with "On track", "Tight" or "Falls short", the smallest change that would close a gap, and how much of what they'd own is spendable, in retirement accounts, and in property.
2. **What you'd have to live on.** The table: today, the earliest age that works, and the age they picked. Somebody who has already retired gets one column.
3. **Worth a look.** Anything missing, guessed or odd, most important first, with how far it moves the answer where we can work that out. Each can be fixed there or marked as fine.
4. **Try a change.** Retirement age, living costs, saving, and when Social Security starts.
5. **Year by year.** The two charts, one year up close, and every year as a table. Growth can be slower, as expected or faster.
6. **What happens along the way.** Sales, an inheritance, a big expense or a change in living costs, next to what follows from the plan: a loan paid off, Medicare, Social Security, when savings run low.
7. **What would change your answer most.**
8. **What this is based on.** Left: what the budget knows, with links to fix it. Right: the assumptions.

If the birth year or a spending plan is missing, the page shows what it already found and asks only for that.

## How the estimate works

The math is in `src/lib/retirement/` and has tests. It takes one step a year, and everything on screen is in today's dollars.

- **What counts as money to live on.** Cash, investments, and retirement and health savings accounts. Property and belongings don't, until they're sold. Accounts marked as hard to turn into cash, or named for the kids, are left out until somebody says to count them.
- **Before retirement,** pay covers the bills and the monthly saving goes in at the end of each year, growing with raises. What comes out of a paycheck goes to pre-tax accounts.
- **After,** costs come out at the start of each year. Rent, pensions and Social Security pay first, then cash, regular investments, pre-tax accounts, and health savings last. From 65, health savings pay for Medicare first, since that's tax-free.
- **What a year costs.** Living costs, property costs, loan payments, health insurance, one-time costs, and tax. Goals stop at retirement.
- **Rentals.** A budget whose only income comes from property is for running that property. Its costs are kept apart from living costs, shared out by what each place is worth, and a rental's rent, costs and loan all stop when it's sold.
- **Selling something.** The price that year, less selling costs, what's still owed, and federal tax on the gain. Only what's left becomes money to spend.
- **The range.** The expected case uses the growth rates as they are. The cautious case takes 2 points off every year. Over 30 years that's close to one standard deviation for a balanced portfolio, so it's a bad run but not a crash. The better case adds 2 points.
  - *On track:* lasts in the cautious case. *Tight:* lasts only in the expected one. *Falls short:* neither.
- **Loans** keep their fixed payments until they're paid off, and then the payment stops. The part of a home loan's payment that looks like property tax and insurance carries on.
- **Coming up short while still working** is borrowed and paid back from later saving. After work stops, it means the money has run out.

### Rules and where they come from

| Rule | Used here | Source |
|---|---|---|
| Required withdrawals | Uniform Lifetime Table: 26.5 at 73, 24.6 at 75, 12.2 at 90 | IRS Publication 590-B (2025), Table III |
| When they start | 73 if born 1951 to 1959, 75 if born 1960 or later | 26 CFR 1.401(a)(9)-2(b)(2). 1959 follows the 2024 proposed rule |
| Early withdrawals | 10% extra tax on pre-tax money before 59½ | IRS Topic 558 |
| Health savings | 20% extra tax on anything but medical costs before 65. Most insurance premiums don't count as medical until then, and Medicare's do | IRS Publication 969 (2025) |
| Tax on gains | 15%. It's 0% up to $51,050 of taxable income for one person and $102,100 for a couple, and 20% over $563,200 and $633,600 | IRS Topic 409, and Rev. Proc. 2026-35 for 2027 |
| A rental's write-offs | The building is written off over 27.5 years, and that part of the gain is taxed at 25% | IRS Publication 527 (2025), Publication 544 (2025) and Topic 409 |
| Selling a home | $250,000 of gain a person isn't taxed, after living there two of the last five years | IRS Topic 701 |
| Selling costs | 8% of the price. Agents usually take 3 to 8%, and fees and taxes another 2 to 4% | Freddie Mac, "Costs of selling" |
| Health insurance to 65 | $703 a month at 40 for 2027, times the federal age curve | KFF average benchmark premium, CMS default age curve |
| Health insurance from 65 | $209.40 a month for 2027 | medicare.gov, standard Part B premium |
| Social Security benefit | 90%, 32% and 15% of monthly pay, split at $1,340 and $8,077. Pay counts up to $192,300 | Federal Register, 91 FR 67380, for 2027 |
| Claiming early or late | 5/9% off a month for 36 months, then 5/12%. 2/3% more a month after full retirement age, up to 70 | 20 CFR 404.409, 404.410, 404.313 |
| Social Security after 2032 | 78% of benefits could be paid if nothing changes | 2026 Trustees Report |
| Inflation reference | 2.4% a year over the long run | 2026 Trustees Report |

Check the 2027 figures each January in `rules.ts`.

### Starting assumptions for somebody with no saved plan

- Retire at 67 and plan through 95. Prices and pay both go up 3% a year.
- Investments without their own rate grow 6% a year, and cash earns 1%. Nothing is counted on to grow more than 7%, whatever rate it was given, because a rate from a few good years doesn't last for decades. 7% is what J.P. Morgan's 2027 long-term assumptions expect of a mix of 60% stocks and 40% bonds.
- 12% tax on pre-tax withdrawals and on the 85% of Social Security that can be taxed. That's the federal bracket that covers taxable income up to about $52,000 for one person in 2027, so it's a little cautious for most people.
- 15% tax on gains, and each year on what investments outside retirement accounts earn.
- Health insurance for one person.

## What we fill in, and say so

- **An investment recorded at 0% growth** uses the general rate. New assets start at 0, so a 0 almost always means nobody set it.
- **An account named like a 401(k) or traditional IRA** counts as pre-tax even if it wasn't marked. One named like an HSA counts as health savings.
- **Property without a purchase price** was bought 10 years ago for half of what it's worth now, or for the most that was ever borrowed on it if that's more. 80% of a rental's price is the building. These are our own guesses, and the page asks for the real ones as soon as there's a sale.
- **The most valuable place nobody rents** is the home. Planning to sell it raises the question of where they'd live next.
- Retirement deductions in a paycheck and retirement goals count as saving. What an employer adds isn't in a budget, so the page says it's missing.
- An income source that's a pension or Social Security keeps going after retirement and rises with prices. The page says that's an assumption for a pension. Social Security that's already in the budget isn't estimated again, and the possible cut from 2033 applies to it too.
- **What they really spend** is compared with what their envelopes plan, over the last 12 full months, so every yearly bill is in it once. Budgets that are only for rentals stay out of it.

### A change in spending that isn't counted yet

Classic's spending change is a new total for the whole year, in that year's dollars, and for a long time it only looked at one budget. Next to every budget that counts, the same number can leave almost nothing to live on, which makes an early retirement look easy. So when a saved change would leave less than 75% of what they'd live on without it, the page doesn't count it. It says so next to the answer, shows what the answer would be with it, and lets them fix it or say it's right.

On this page the same event asks for living costs a month in today's dollars, and we work out the yearly total for classic.

## Saved plans

Plans stay in `forecast_settings`, one per person, in the same JSON that classic reads. Saving uses the existing revision check (`save_personal_preferences`), so a change on another device is never overwritten silently. That function adds what it gets to the saved plan (migration 213). The page's endpoint sends the whole plan with the change in it, which gives the same result. The external API (`/api/v1/retirement/forecast-settings`) reads and adds to the same plan, for the person who made the key.

Keys only the new page uses, which classic keeps and ignores: `retirement_monthly_spending`, `retirement_monthly_saving`, `social_security_amount`, `social_security_reduced`, `investment_growth_rate`, `investment_growth_limit`, `cash_growth_rate`, `retirement_tax_rate`, `capital_gains_tax_rate`, `property_selling_cost_rate`, `retirement_people`, `health_insurance_monthly`, `excluded_asset_ids`, `included_asset_ids`, `save_paid_off_loans`, `retirement_checks_settled`.

An event can also carry `today` and `todayOf` (what was typed here in today's dollars, and the amount it came to), and for a sale `paid`, `bought`, `costs` and `use`. Classic keeps them when it saves the event, and if it changes the amount, `today` no longer applies.

- The first save for somebody new writes every setting, so classic and the assistant use the same numbers.
- Classic's `savings_rate` keeps working as a share of what the budget leaves over, until a monthly amount is set here.
- Event amounts stay in the dollars of the year they happen, as in classic.
- Classic's `retirement_savings_rate` and `rmd_age` aren't used here. Income above spending is always kept, and the law sets the age.
- Classic keeps its own calculation, which has no selling costs, tax on gains or health insurance. The two pages can give different answers for the same plan.
