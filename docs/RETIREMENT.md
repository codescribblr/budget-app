# Retirement planning in the new interface

`/new/retirement` (N10). It answers three questions with what the budget already knows: when could I retire, will the money last, and what would change the answer most?

## Who it's for

Somebody who keeps a budget and wonders about retirement a few times a year: after a raise, after a statement arrives, or when a big decision comes up. They mostly look on a laptop, and check or play with it on a phone. They aren't a planner, and they don't know what a required minimum distribution is.

In five seconds a first-time visitor should understand: **an age range they could retire, and whether their current plan gets there.**

| Job | What the page does |
|---|---|
| When could I retire? | The first thing on the page is an age range, like "Around 63 to 67". |
| Will it last? | One sentence for the age they picked, and a chart of their savings by age. |
| What if…? | Four controls sit beside the chart. Every change shows right away and isn't saved until they say so. |
| What matters most? | A short list ranked by real effect on their own numbers, good and bad. Each one can be tried with a click. |
| Can I trust it? | What came from the budget, what we assumed, and what's missing, all in plain sight and changeable. |

## What we took from others

- **Fidelity's retirement score** tests a plan against weak markets instead of only average ones, and offers the same few levers: save more, spend less, retire later. We do both, but show ages and dollars instead of a score.
- **ProjectionLab and Boldin** let people drag an input and watch the chart. We keep that, and leave out their dozens of inputs.

## What we left out

- **A success percentage.** "82% likely" sounds more exact than it is. We show a range and say what the range means.
- **Classic's long form.** Of its ten settings, three are controls on the page (with spending added), and the rest are assumptions with a sensible start. Required withdrawals aren't a setting, because the law decides them.
- **Net worth over time.** It has its own page. Here only money they could spend counts, so a house isn't counted unless they plan to sell it.
- **Health costs, capital gains tax, state rules, a partner's separate benefits.** The page says so where it matters.

## The page

1. **The answer.** The age range, then the chosen age with "On track", "Tight" or "Falls short", and the smallest change that would close a gap.
2. **Try a change** and **your savings by age**, side by side. Trying something keeps the line from before as a dashed one to compare with.
3. **What would change the answer most.**
4. **Where the money would come from**, in a typical month at each stage.
5. **Along the way.** A sale, an inheritance, a big expense, a change in spending.
6. **What this is based on.** Left: what the budget knows, with links to fix it. Right: the assumptions.

If the birth year or a spending plan is missing, the page shows what it already found and asks only for that.

## How the estimate works

The math is in `src/lib/retirement/` and has tests. It takes one step a year and everything on screen is in today's dollars.

- **Before retirement,** pay covers the bills and the monthly saving goes in at the end of each year, growing with raises.
- **After,** spending and loan payments come out at the start of each year: first from Social Security and other income, then cash, then regular investments, then pre-tax accounts.
- **The range.** The expected case uses the growth rates as they are. The cautious case takes 2 points off every year. Over 30 years that's close to one standard deviation for a balanced portfolio, so it's a bad run but not a crash. The better case adds 2 points.
  - *On track:* lasts in the cautious case. *Tight:* lasts only in the expected one. *Falls short:* neither.
- **Loans** keep their fixed payments until they're paid off, and then the payment stops.

### Rules and where they come from

| Rule | Used here | Source |
|---|---|---|
| Required withdrawals | Uniform Lifetime Table: 26.5 at 73, 24.6 at 75, 12.2 at 90 | IRS Publication 590-B (2025), Table III |
| When they start | 73 if born 1951 to 1959, 75 if born 1960 or later | 26 CFR 1.401(a)(9)-2(b)(2). 1959 follows the 2024 proposed rule |
| Early withdrawals | 10% extra tax on pre-tax money before 59½ | IRS Topic 558 |
| Social Security benefit | 90%, 32% and 15% of monthly pay, split at $1,340 and $8,077. Pay counts up to $192,300 | Federal Register, 91 FR 67380, for 2027 |
| Claiming early or late | 5/9% off a month for 36 months, then 5/12%. 2/3% more a month after full retirement age, up to 70 | 20 CFR 404.409, 404.410, 404.313 |
| Social Security after 2032 | 78% of benefits could be paid if nothing changes | 2026 Trustees Report |
| Inflation reference | 2.4% a year over the long run | 2026 Trustees Report |

Check the 2027 figures each January in `rules.ts`.

### Starting assumptions for somebody with no saved plan

Retire at 67, plan through 95, prices up 3%, pay up 3%, investments without their own rate 6%, cash 1%, and 12% tax on pre-tax withdrawals and on the 85% of Social Security that can be taxed. 12% is the federal bracket that covers taxable income up to about $52,000 for one person in 2027, so it's a little cautious for most people.

## What we fill in, and say so

- An investment recorded at 0% growth uses the general rate. New assets start at 0, so a 0 almost always means nobody set it.
- An account named like a 401(k) or traditional IRA counts as pre-tax even if it wasn't marked.
- Retirement deductions in a paycheck and retirement goals count as saving.
- An income source that's a pension or Social Security keeps going after retirement and rises with prices. The page says that's an assumption for a pension. Social Security that's already in the budget isn't estimated again, and the possible cut from 2033 applies to it too.

## Saved plans

Plans stay in `forecast_settings`, one per person, in the same JSON that classic reads. Saving uses the existing revision check (`save_personal_preferences`), so a change on another device is never overwritten silently. That function adds what it gets to the saved plan (migration 213). The page's endpoint sends the whole plan with the change in it, which gives the same result. The external API (`/api/v1/retirement/forecast-settings`) reads and adds to the same plan, for the person who made the key.

Keys only the new page uses, which classic keeps and ignores: `retirement_monthly_spending`, `retirement_monthly_saving`, `social_security_amount`, `social_security_reduced`, `investment_growth_rate`, `cash_growth_rate`, `retirement_tax_rate`, `excluded_asset_ids`, `save_paid_off_loans`.

- The first save for somebody new writes every setting, so classic and the assistant use the same numbers.
- Classic's `savings_rate` keeps working as a share of what the budget leaves over, until a monthly amount is set here.
- Event amounts stay in the dollars of the year they happen, as in classic.
- Classic's `retirement_savings_rate` and `rmd_age` aren't used here. Income above spending is always kept, and the law sets the age.
