# Guided setup and tour

New budgets start at `/new/setup`. It turns a few answers into accounts, cards, income, envelopes, and a first round of funding. It is built first for people who have never budgeted.

## Ways in

| Choice | For | What happens |
| --- | --- | --- |
| Set it up for me | Most people | Questions, mostly taps. A plan to review. Then the budget is created. |
| Show me how to do it | People who want to learn by doing | A tour that points at the real buttons and notices when each step is done. |
| I already have a budget | People switching apps | Files from their old app become a suggested plan to review. Or paste a list of categories. |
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

## Another budgeting app

`src/lib/import/budget-apps` reads exports from YNAB, EveryDollar, Goodbudget, Monarch, Rocket Money, Copilot, Simplifi, Quicken, Tiller, Actual, Empower and Mint, by their column names. Anything else goes through **Which column is which?** (`columns.ts`). No file is uploaded or sent to AI; it is read in the browser and lives in memory only, so after a reload the person chooses it again to bring history.

1. **Read** (`tables.ts`, `read.ts`). Every row becomes a transaction, a row to fix, or a row listed as left out with the reason. Column formats came from each app's help pages and public examples, not from real customer files. When a real export reads wrong, add its header to `tables.ts` and a case to `read.test.ts`.
2. **Improve** (`src/lib/setup/move.ts`). `planMove` compares the plan with real spending. It raises amounts that were always overspent, turns occasional costs into yearly ones (with three to five months of files, a cost seen once can only be a guess, and the reason says so), combines small look-alike categories, and leaves unused ones behind. Each suggestion says why, and the person can rename, move, combine or split any of them.
3. **Put money back** (`funding.ts`). Money already in the old envelopes (`answers.held`) goes back where it was. It never exceeds what is in the bank. Anything else stays unassigned unless the person taps **fill what's short**.
4. **Bring history** (`history.ts`, `/api/import/history`, migration 172). Past transactions are `is_historical`, so they show in reports and never change an envelope or account. Old categories without an envelope are kept as archived ones. The same row is never added twice, a purchase already imported from a bank is matched one for one, and an import can be undone from `/new/imports/history`.

Notes from the old app stay in the import record. They never go in `description`, because descriptions feed a merchant list shared by every customer.

## Bank statements

`src/lib/setup/statement.ts` finds paychecks, monthly bills and average spending using a built-in list of common merchants. It does not use AI, stored history, or any other customer's data. CSV files are read in the browser. PDFs go through the existing PDF reader, in memory. Only the totals someone accepts are saved.

## AI

`/api/setup/understand` and `/api/setup/adjust` use the shared Gemini client, with 20 requests a person a day. Long number sequences are removed before sending. Prompts and replies are never logged. Without `GOOGLE_GEMINI_API_KEY`, both boxes are hidden.

## Tour

`src/components/new-look/tour` finds controls by `data-tour`. When moving or renaming one of those controls, keep the attribute. Moving to another page uses an ordinary link so unsaved-change warnings still work. Two stops on the same page use buttons that keep filters and drafts intact. The browser remembers each person’s place for each budget.

- `/new?tour=show` starts the tour. On Envelopes, it highlights the first visible row or empty state, then the monthly summary. People can open an envelope, look at Overview, Activity and Details, and return with Done on a phone. The tour leaves room for Review changes and explains when a balance change takes effect.
- `/new?tour=build` starts guided setup. The first envelopes use the Add envelope form under Manage envelopes. On the main Envelopes page, New envelope adds to a draft that needs Review changes and Save changes.

The [Envelopes help article](../src/app/(dashboard)/help/features/envelopes/page.tsx) covers spending suggestions and shortfalls. Update it along with the tour if the controls change.

Home's **Your first month** card reads real activity (`/api/setup/progress`), not ticked boxes. It retires when finished, hidden, or 45 days old.

## Checks

`npx vitest run src/lib/setup src/lib/import/budget-apps src/components/new-look/tour src/app/auth/callback` covers planning, funding, statements, other apps' files, AI merging, pasted lists, tour placement and sign-up redirects.
