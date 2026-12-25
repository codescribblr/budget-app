# Guided setup and tour

New budgets start at `/new/setup`. It turns a few answers into accounts, cards, income, envelopes, and a first round of funding. It is built first for people who have never budgeted.

## Ways in

| Choice | For | What happens |
| --- | --- | --- |
| Set it up for me | Most people | Questions, mostly taps. A plan to review. Then the budget is created. |
| Show me how to do it | People who want to learn by doing | A tour that points at the real buttons and notices when each step is done. |
| I already have a budget | People switching apps | Paste a list of categories, then accounts, cards and income. |
| Skip | Everyone else | Goes to Home, which keeps offering setup until the budget has something in it. |

A new sign-up lands here unless they were invited, chose a page, or are paying for Premium. Anyone else with an empty budget is sent here once from Home or the classic dashboard. Viewers are never sent. `Finish later` keeps every answer.

## Principles

- **AI reads words, code does the math, the person approves everything.** Gemini only turns someone's own words into form answers, or a request into proposed changes. It never supplies an amount that was not said, and setup works fully without it.
- **The server rebuilds the plan from the answers.** The browser sends answers, never records. If the totals differ from what was on screen, nothing is created.
- **One transaction, once.** `complete_budget_setup` (migration 171) creates everything or nothing, refuses a budget that already has data, and returns the first result when the same `operationId` is sent again.
- **Guesses are labeled.** `origin` records whether an amount came from the person, their words, a statement, or us. Only our guesses can be lowered to make a plan fit.

## Planning rules

- **Income** uses the app's existing planning rule: every-two-weeks pay counts two paychecks a month. The rest is extra.
- **Once-in-a-while costs** are spread over the months left until they are due.
- **Leftover money** goes to a small "Things I forgot" envelope, then an emergency fund, a savings goal, or debt, based on what the person said would help most.
- **Today's money** is assigned in this order: food and gas until payday; bills due before payday; other household basics; card payments with no known date; bills due within two weeks after payday; everything else. Bills it cannot cover are listed with the date and the amount missing.
- **Cards paid in full** count as money already spent. **Cards with a carried balance** stay out of "Available to save" and get a "Pay off" envelope. If someone keeps buying on a carried card, those purchases are not subtracted from "Available to save"; setup advises using a debit card meanwhile.
- **Yearly envelopes** use the yearly type only where that Premium feature is on. Otherwise they are monthly envelopes with the right monthly amount.

## Bank statements

`src/lib/setup/statement.ts` finds paychecks, monthly bills and average spending using a built-in list of common merchants. It does not use AI, stored history, or any other customer's data. CSV files are read in the browser. PDFs go through the existing PDF reader, in memory. Only the totals someone accepts are saved.

## AI

`/api/setup/understand` and `/api/setup/adjust` use the shared Gemini client, with 20 requests a person a day. Long number sequences are removed before sending. Prompts and replies are never logged. Without `GOOGLE_GEMINI_API_KEY`, both boxes are hidden.

## Tour

`src/components/new-look/tour` finds controls by `data-tour`. When moving or renaming one of those controls, keep the attribute. Nothing is blocked during a stop, and moving on uses ordinary links, so unsaved-change warnings still work. The place is kept in the browser per person and budget. `?tour=show` and `?tour=build` start it.

Home's **Your first month** card reads real activity (`/api/setup/progress`), not ticked boxes. It retires when finished, hidden, or 45 days old.

## Checks

`npx vitest run src/lib/setup src/components/new-look/tour src/app/auth/callback` covers planning, funding, statements, AI merging, pasted lists, tour placement and sign-up redirects.
