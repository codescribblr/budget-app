# Multiple budgets

One login, more than one budget. Each budget keeps its own accounts, envelopes and transactions, and net worth still counts everything once.

**Status:** decided, and built phase by phase. New interface (`/new`) only.

All names and amounts below are made up.

## The problem

Someone has a paycheck and a few rental properties, all in one budget. The rental money needs its own accounts and envelopes, so it has to be tracked. But it also raises **Available to save**, so it gets spent on groceries.

Leaving the rental accounts out of the totals doesn't help. That one switch (`include_in_totals`) controls both Available to save and net worth, so net worth would drop and the rental envelopes would have no money behind them.

Two budgets fix it. "Personal" only sees the paycheck. "Rentals" only sees the rental money. Net worth adds the two together.

## Who it's for

| Job | How often | Where |
| --- | --- | --- |
| Work in Personal without seeing rental money | Several times a week | Phone, laptop |
| Switch to Rentals, review purchases, check the envelopes | Weekly | Laptop, sometimes phone |
| See net worth across everything | Weekly | Phone, laptop |
| Set up a second budget and move accounts into it | Once | Laptop |

**In 5 seconds they should know:** which budget they're in, and that the other one is one tap away.

**What other apps do.** YNAB lets you keep [several plans under one subscription](https://apps.apple.com/app/id1010865877) and [switch by clicking the plan's name](https://support.ynab.com/en_us/navigating-multiple-plans-r1qeOvbC5). QuickBooks also uses one sign-in, but [each company needs its own subscription](https://quickbooks.intuit.com/learn-support/en-us/manage-your-account/create-or-subscribe-to-another-company/00/262742) and its own bank connections. We take the switcher and the single subscription from YNAB, and the full separation from both. Combined net worth and moving accounts with their history are the parts this plan adds.

## The words we use

"Account" means too many things today. From here on:

| Word | Means | Never means |
| --- | --- | --- |
| **Budget** | The container: Personal, Rentals | A login |
| **Account** | A bank account, card, loan or property | A budget or a login |
| **Your login** | The person's email and password | A budget |

- "Switch Account" becomes "Switch budget". "Create My Own Account" becomes "New budget". "Budget account" becomes "Budget". "Delete Account" becomes either "Delete this budget" or "Delete your login".
- Database and code names (`budget_accounts`, `account_id`) don't change. Renaming them adds risk and nobody sees them.
- The switcher is shared with classic, so classic gets the new words too.

## Decisions

These are settled.

| # | Question | Choice | Why |
| --- | --- | --- | --- |
| 1 | How do existing rental accounts get into the new budget? | **Move them with their history** | Starting over with only balances loses past reports and lets re-imported files add old purchases twice |
| 2 | Does a second budget cost more? | **No.** Premium belongs to the person and covers every budget they own | Paying twice for your own money feels wrong, and it's how YNAB does it |
| 3 | Do API keys open every budget? | **No.** One key opens one budget. An AI app can be given several, picked by name | A key can't reach the wrong budget by mistake |
| 4 | One big budget with a fenced-off group instead? | No | Every total, report, goal, import and AI tool would have to learn about groups. Separate budgets already exist in the database |
| 5 | How many budgets? | 1 on the free plan, up to 5 with Premium | Enough for real use, and stops runaway creation |
| 6 | Is Available to save ever added across budgets? | Never | Mixing that money is the problem being solved |
| 7 | Can one bank account be in two budgets? | No | That's how net worth would get counted twice |
| 8 | Does the retirement forecast follow the net worth switch? | **No.** It has its own switch for each budget | Someone may count a business in net worth without planning to retire on it |
| 9 | One release or several? | Each phase goes live when it's ready | Smaller releases are safer to check and undo |

## What already exists

Budgets and people are separate in the database, because budgets can be shared.

| Ready | Not ready |
| --- | --- |
| Nearly every table is stored per budget | Linked transfers and reports across budgets (see [Later](#later)) |
| Create, switch, copy settings, pick a default, delete and bring back | |
| One AI connection covers the budgets its owner ticks | |
| One weekly email about subscriptions and bills, with a section per budget | |
| Net worth and the retirement forecast add up the budgets you count | |
| Accounts, envelopes and their history move between budgets | |
| Each tab keeps its own budget, and a save says which budget it's for | |
| One Premium plan covers every budget its owner has, and turns bank connections on for all of them | |
| Deleting a budget stops everything that ran for it | |
| Links and alerts open the budget they're about, and say which one it is | |
| Sharing, with owner, editor and viewer | |
| Live updates, API keys and AI connections, per budget | |

This comes from the code, the migrations and a local test database. The live database hasn't been checked. That check is still open in phase 1.

## Which settings go where

| Per budget | Per login | Per device |
| --- | --- | --- |
| Budget name and color | Profile and password | Light or dark |
| Envelopes, goals, income, paychecks | Premium and billing | Last budget opened |
| Budget tools (features turned on) | Notification choices | Each tab's budget |
| People and what they can do | Default budget | Push notifications |
| Automatic imports and CSV layouts | Daily AI limits | |
| Merchants, rules, tags | "Count in my net worth" and "Count in my retirement forecast", per budget | |
| Bank connections | Retirement forecast settings | |
| Backups | | |
| API keys, AI activity | AI connections, each with a list of budgets | |
| Property value lookups (RentCast) | | |

- The settings pages already carry a scope label ([`catalog.ts`](../src/components/new-look/settings/catalog.ts)). Per-budget pages show the budget's real name instead of "Current budget".
- A new budget starts with the Premium tools on when its owner has Premium, and with every tool off when they don't. **Copy settings from** another budget you own brings its tools, merchant names, tags, tag rules and CSV layouts instead.
- Copying never brings accounts, balances, people, keys or bank connections. Rules that pick an envelope stay behind too, because the new budget doesn't have those envelopes.
- Both "count in" switches are per person and per budget, because two people sharing a budget may answer differently.

## How it works

### Switching

- The budget's name and color sit at the top of the sidebar and in the phone's top bar, on every page. The name is always there, so color is never the only clue.
- Tapping it lists your budgets, then the ones shared with you, then **New budget** and **Manage budgets**.
- With one budget it looks the same, so New budget can be found. The setup questions show it only when there's another budget to go back to. Nothing else gets more complicated for people who don't need this.
- Switching opens the same section in the other budget. A page about one record, such as a single envelope, goes back to its list, because that record isn't in the other budget.
- Each tab keeps its own budget, so Personal and Rentals can be open side by side.

**Which budget opens:**

1. The one the tab was already using.
2. The last one used on this device.
3. After signing in, or on a new device: the **default budget**.
4. If there's no default: the oldest one you own, then one shared with you.

Signing out clears the device's last budget. The default is saved on the person's profile and changed in Manage budgets.

**Links.** `?budget=` in any link opens that budget in that tab, before the page asks for anything. If the person can't open it, they see a plain page that doesn't say its name and lists the budgets they can open.

### Never saving to the wrong budget

This is the biggest risk in the project, so one rule in one place covers every save:

- Every request from the new interface says which budget it's for, in a header. The shared request helpers ([`view-freshness.ts`](../src/lib/view-freshness.ts), [`budget-request.ts`](../src/lib/budget-request.ts)) add it.
- `getActiveAccountId()` ([`account-context.ts`](../src/lib/account-context.ts)) uses the header when the person belongs to that budget, and refuses the request when they don't. With no header, it uses the cookie, so classic keeps working.
- Editing or deleting one record also checks that the record belongs to that budget. Several functions in [`supabase-queries.ts`](../src/lib/supabase-queries.ts) look only at the record's ID.
- The person's role is checked on that same budget. Being an editor in one never allows a change in another.
- A test fails when anything the new interface uses calls `/api` without the shared helper.
- None of the `/new` pages load budget data on the server, so the header covers everything they show.

**Half-finished work.** Switching with an unsaved form or a half-finished import asks first, then lets it go ([`handoff.ts`](../src/lib/import/handoff.ts)). Imports already in the review queue are saved with their budget.

### Lookups that go by person

A few places find records by person instead of by budget. That's harmless with one budget and wrong with two:

| Where | What would go wrong | Fix |
| --- | --- | --- |
| [Merchant backfill](../src/app/api/merchant-groups/backfill/route.ts) | Rentals purchases get Personal's merchants | Limit to the current budget |
| [Deleting an import batch](../src/app/api/automatic-imports/queue/batch/%5BbatchId%5D/delete/route.ts) | A deleted purchase can come back if the other budget has the same one | Limit to the current budget |
| [Restoring a backup](../src/lib/backup-utils.ts) | Restored purchases can link to the other budget's import records | Limit to the current budget |
| `checkDuplicateHash` in [`supabase-queries.ts`](../src/lib/supabase-queries.ts) | Nothing uses it | Delete it |

Phase 1 repeats this search across all the code and adds a test with one person who owns two budgets.

### Premium

- A subscription belongs to a person and covers every budget they own. It doesn't cover budgets others share with them. Those use their own owner's plan.
- One function answers "does this budget have Premium?" for the app, the API, AI connections, bank connections, webhooks and the database functions.
- If Premium ends, every budget stays open and readable. Premium tools turn off in all of them, and no new budgets can be added. Nothing is locked or deleted.
- Each person gets one 60-day trial. A second budget doesn't start another.
- Deleting a budget never touches billing. Deleting your login cancels your plan in Stripe right away, with no refund. If Stripe can't cancel it, nothing is deleted.
- Moving existing subscriptions sets aside the extra one for anyone paying twice, for a person to sort out. Nothing is canceled automatically.

### Net worth

**One rule keeps it honest: every real account lives in exactly one budget.** Accounts are moved, never typed in a second time.

Home and the Net worth page open on **All my budgets**, with a line for each one and a filter.

| | Personal | Rentals | All my budgets |
| --- | ---: | ---: | ---: |
| Cash | $4,000 | $9,000 | $13,000 |
| Property | $300,000 | $250,000 | $550,000 |
| Cards | −$1,500 | $0 | −$1,500 |
| Loans | $0 | −$180,000 | −$180,000 |
| **Net worth** | **$302,500** | **$79,000** | **$381,500** |

- **What counts.** Budgets you own count unless you turn them off, which is useful for a test budget or a club's money. Budgets shared with you don't count unless you turn them on.
- **Privacy.** The total only includes budgets that person can open. Someone who shares Personal but not Rentals sees Personal's net worth, and nothing hints at a second budget.
- **History.** The combined line adds each budget's daily snapshots. If a budget has no snapshot for a day, its last known value carries forward. Before a budget existed, it counts as zero.
- **After a move.** Both budgets' snapshots for that day are rewritten together, so the combined line has no jump. Personal's own line steps down, with a note saying why. Older history isn't rewritten.
- **Duplicate warning.** If two budgets seem to hold the same account (same bank, name and last digits), the Net worth page and the add-account form say so. Plaid gives the same bank account a different ID in each connection, so its IDs can't be used for this.
- **Per-account switches stay as they are.** "Include in totals" still decides whether a cash account counts in both places.
- **Retirement forecast.** It reads the current budget only, so moving the rentals would quietly drop them from the forecast. It lives in classic but the new reports page links to it, so it adds up the budgets that person chose to count. Its switch is separate from the net worth one, and starts on for budgets you own and off for budgets shared with you.

**A bug to fix first.** The nightly job adds up card balances differently from the page. When a card has a credit, the saved snapshot doesn't match what the page shows. Both should use `computeNetWorthBreakdown` ([`net-worth.ts`](../src/lib/net-worth.ts)).

### Moving accounts to another budget

Pick what to move, see exactly what changes, then confirm. It's all or nothing: either everything moves or nothing does.

1. **Choose.** Pick accounts, cards, loans, property, envelopes, income and pending checks. Picking an account ticks the envelopes used mostly with it, and picking a property ticks its loan and income. You can change any of it.
2. **Check.** Both budgets before and after, side by side. Anything that crosses the line, such as rental purchases in an envelope that's staying, is listed with a choice.
3. **Confirm.** A backup of both budgets is saved first. Undo stays available until something that moved is changed.

| Available to save | Before | After |
| --- | ---: | ---: |
| Personal | $6,100 | $600 |
| Rentals | $0 | $5,500 |
| **Together** | **$6,100** | **$6,100** |

The move is refused if the "together" row or combined net worth changes by a cent.

**What goes with what:**

| Thing | Rule |
| --- | --- |
| Transactions | Follow their bank account or card |
| Transactions with no account | Follow the envelope, if every split is moving. If only some are, the person chooses |
| Envelope balance and monthly funding history | Move with the envelope |
| Envelope whose past purchases end up in the other budget | Those purchases use an envelope with the same name there, or a new archived one with $0. Old reports still have a name to show |
| Built-in envelopes, merchants, tags | Matched by name in the new budget, or created there |
| Goals | Follow the account, card, loan, property or envelope they track. An envelope on the other side that pays into the goal is unlinked, and the screen offers to move it too |
| A loan or income linked to a property on the other side | Unlinked, and the screen offers to move the other one too |
| Recurring charges | Move when all their payments move. Otherwise each budget finds its own |
| Import records and import history | Go with the transaction, so importing the same file again doesn't add it twice |
| Balance history, property estimates, daily check notes | Go with the account |
| Pending checks | They have no account. The person picks which ones move |
| Transfers between a moved and a staying account | One side ends up in each budget |
| An email import address | Moves when everything it brought in moved. Then it keeps working, and delivers to the new budget |
| Transactions waiting for review | Have to be reviewed or deleted first, if they're for an account that's moving |
| Budget tools | Turned on in the new budget when something that moved needs them, as far as the owner's plan covers them |
| Bank connections | Can't move. See below |

**A consequence worth knowing:** Personal's past reports will only show what stayed. For this problem that's the point, because last year's Personal spending then shows only personal spending.

**Bank connections have to be made again.** Each one is locked to its budget by its encryption. So:

- Bank connections turn on by themselves in every budget you own, once one of them has them.
- After a move, the old connection stops importing the accounts that left, and the screen lists which ones to reconnect. Balances stay put until then.
- A new connection sends about the last three months again. Those wait for review, and the ones that moved over are marked as possible duplicates.
- **If personal and rental accounts are at the same bank,** it needs two connections with the same bank login. Plaid says a second one [can break the first at some banks](https://plaid.com/docs/link/duplicate-items/), naming Chase, PNC, Navy Federal and Schwab. Wells Fargo isn't named. A separate Plaid page says [Chase connections made since April 2024 stay healthy](https://support.plaid.com/hc/en-us/articles/25835578989847-How-do-duplicate-Items-work-with-Chase) if both cover the same accounts. Test this with a real bank before promising it. The fallback is one connection that feeds accounts in both budgets, which needs more work. <!-- secret-scan: allow (public help page address) -->

### Money that moves between budgets

When the rentals pay you, record both sides:

- In Rentals: money out, in an envelope such as "Paid to me".
- In Personal: income.

Personal then only sees what you chose to pay yourself, which is the goal. Later, the two sides can be linked so combined reports don't count that money as income twice.

A rental repair on a personal card works the same way. Record it in Personal as "Owed by Rentals", then pay yourself back.

### API keys, AI apps and alerts

- **API keys** stay at one budget per key. The list shows each key's budget. Existing keys don't change.
- **AI apps** can be given several budgets, on the approval screen or later in Settings. When there's more than one, every tool call must name the budget, and every answer says which budget it came from. A missing name is an error and never a guess.
- The [daily check](./AI_DAILY_CHECK.md) covers the budgets the app can use. After a move, tick the new budget too, or the accounts that moved stop being checked. The move screen says so.
- **Alerts** open their own budget when tapped. For someone with more than one budget, they also say which one: in the bell, on the phone and in the email's subject.
- Notification choices are per person. The weekly message about subscriptions and bills is one email and one phone alert, with a section for each budget. Alerts about an envelope or a low balance come right away, one per budget.

### Creating, renaming and deleting

- **Creating** asks for a name and a color, then offers the guided setup or an empty budget. Two budgets you own can't share a name. If you already own one, it also offers to move accounts in from it.
- **Deleting** asks you to type the name, and shows what's inside. Deleting the default asks for a new default. It also shows how net worth changes.
- Deleting your only budget deletes your login too, and the screen says so. That one can't be brought back, and neither can any budget you deleted in the last 30 days, so the screen names each of those too. If your budgets changed since the screen opened, nothing is deleted and it asks again.
- Deleting stops the budget's API keys, AI connections, imports, bank connections and alerts right away. If the bank provider can't end a connection right then, the app tries again every hour.
- If you have no budgets left, because the last one was deleted or somebody stopped sharing theirs, you land on a page where you can start a new one or bring one back.
- A deleted budget can be brought back for 30 days on any plan, as long as you'd have no more than 5. On the free plan that can leave you with more than the one it covers, which is better than losing one. Keys, bank connections, email imports and the people you shared it with have to be set up again.

## Suggested setup for rentals

1. Create one budget called Rentals. Use one for all the properties, unless two of them truly have separate money.
2. Move the rental checking, savings and cards. Move each property's value and its mortgage too.
3. Give each property its own group of envelopes: repairs, taxes, insurance, utilities. Use a tag per property to report on one at a time.
4. Keep tenant deposits in their own envelope. That money isn't yours, so also record what you owe tenants as a loan if you don't want it in net worth.
5. Decide what you pay yourself each month, and record it in both budgets.
6. Reconnect the rental bank accounts, and give your AI app access to Rentals.
7. Check that combined net worth is the same as before.

## Odd cases

| Case | What happens |
| --- | --- |
| Two tabs, two budgets | Each keeps its own. Saves go to the budget on that tab's screen |
| Phone in Rentals, laptop in Personal | They don't affect each other |
| A tab is open when its budget is deleted, or access is removed | The next request is refused, and the tab offers your other budgets |
| Switching during an import or with an unsaved form | It asks first, because the file or the form is let go |
| An alert for the budget you're not in | The link opens the right budget in that tab |
| A link to a budget you can't open | A plain "You don't have access" page that doesn't say the name |
| Your accountant needs Rentals only | Share Rentals. They can't see that Personal exists |
| Your spouse has Personal only | They see Personal's net worth. The combined total is yours alone |
| Your spouse has both | They turn on "Count in my net worth" for each |
| You leave a budget someone shared with you | It drops out of your list and your total. Your own budgets don't change |
| Someone you share with deletes their login | What they added stays in your budget. History stops saying who made their changes |
| One receipt with personal and rental items | Record the whole purchase in the budget whose card paid. Pay back the difference |
| A refund arrives after the account moved | It lands in the budget that has the account now |
| A transfer in progress between budgets | The combined total can be off for a day or so. That happens inside one budget today |
| The same file imported into both budgets | Each budget only knows its own imports. The upload screen warns when the file's account belongs to your other budget, or moved to one you can't open |
| Restoring a Personal backup from before a move | It would bring the rental accounts back and count them twice. The restore screen says so and offers to leave them out |
| Restoring a Rentals backup while in Personal | The file's budget is compared with the current one. A mismatch needs a clear confirmation |
| Moving while an import or bank update is running | The move waits for it, or asks you to try again. Both budgets are locked while it runs |
| Something changes between the check and the confirm | Nothing moves, and the new numbers are shown |
| Someone you share with loses or gains sight of an account because it moved | The check screen names them |
| Undo after something that moved was edited, or got a new transaction | Not possible. The screen says why, and the same accounts can be moved back the usual way |
| Undo after one of the two budgets was deleted | Not possible until it's brought back |
| Undo after the old budget was restored from a backup in between | Works. Old purchases go back to their envelope, unless two share its name. Then they stay in the archived one. A goal that the move unlinked stays unlinked |
| Undo after someone changed or deleted an old purchase that stayed behind | Works. It goes back to its envelope, with any money it gave back. If someone took the archived envelope out of the archive, that one stays |
| The connection drops during a move | It either finished or never happened. Pressing the button again can't run it twice |
| Moving to a budget you don't own | Not allowed. You have to own both |
| Handing a whole budget to someone else | Not possible today, and not part of this plan |
| Moving every account out of a budget | Allowed. The empty budget stays until you delete it |
| Premium ends with three budgets | All three still open. Premium tools turn off in each |
| Someone with Premium shares a budget with you | Theirs has Premium. Yours don't get it |
| Deleting your login | One screen lists every budget you own, and what happens to people you share with |
| Search and quick commands | Current budget only. The results say which one |
| Daily AI limits | Shared by all your budgets, as they are today |
| A second person who never makes a second budget | Nothing changes except the new wording |

## The order to build it

Each phase can ship on its own. Net worth comes before moving, because otherwise Personal's net worth would seem to drop the moment the rentals leave.

| Phase | Waits for | Can run alongside |
| --- | --- | --- |
| 1. Make it safe | Nothing | Its parts mostly touch different files, so several can run at once |
| 2. Create and switch | 1 | 3 |
| 3. Net worth | 1 | 2 |
| 4. Move accounts | 2 and 3 | 5 |
| 5. AI apps and help | 2 | 4 |

### Phase 1: Make it safe

Nobody sees much change. Everything here is worth doing even with one budget.

What's left:

- Connect a real bank twice with one sign-in, once per budget. In Plaid's test mode this works: each budget gets only its own account's balance and transactions, and deleting one budget leaves the other connected. Test mode doesn't show whether a real bank ends the first connection, and the answer decides how phase 4 handles bank connections.
- Check the live database: one subscription per person, no one with extra budgets, and the limits the migrations describe.

**Done when:** one person with two budgets passes the isolation tests on every address, and a tab showing Personal can't change Rentals.

### Phase 2: Create and switch

Live.

| Part | Where it is |
| --- | --- |
| Switcher, New budget, Manage budgets | [`components/new-look/budgets`](../src/components/new-look/budgets) |
| Creating, copying settings, the limit, bringing back | `create_budget` and `restore_budget` in [migration 193](../migrations/193_create_and_switch_budgets.sql), called from [`budgets.ts`](../src/lib/budgets.ts) |
| Which budget opens | [`account-context.ts`](../src/lib/account-context.ts) |
| Locking the page while another budget opens | [`open-budget.ts`](../src/lib/open-budget.ts) and [`page-cover.ts`](../src/lib/page-cover.ts) |
| `?budget=` links | [`tab-budget.ts`](../src/lib/tab-budget.ts) |
| Alerts that name their budget | [`notifications/budget.ts`](../src/lib/notifications/budget.ts) |

**Done when:** someone can create Rentals, work in both budgets side by side, and always tell which one they're in, on a phone and a laptop.

### Phase 3: Net worth across budgets

Live.

| Part | Where it is |
| --- | --- |
| The total, a line per budget, and the history | [`net-worth-data.ts`](../src/lib/net-worth-data.ts) and [`net-worth.ts`](../src/lib/net-worth.ts) |
| "What counts" switches | [`what-counts.tsx`](../src/components/new-look/budgets/what-counts.tsx) and `budget_counting` in [migration 195](../migrations/195_what_counts_across_budgets.sql) |
| The note when two budgets hold what looks like the same account | [`same-account.ts`](../src/lib/same-account.ts) |

**Rules**

- No saved choice means the default: owned budgets count and shared ones don't. That way a new budget counts from its first day, and nobody's shared budget slips into someone else's total.
- If the open budget has the Retirement Planning tool, the total covers every counted budget, whichever tools those have on.
- A budget that can't be read is an error. A total that's quietly missing a budget would look like lost money.
- Two records look the same when they're the same kind and either came from the same bank with the same last digits, or have the same name and that name says more than "Checking" or "Savings". Two at the same bank with different digits are never the same. "These are different" hides the note for that person.
- AI apps and API keys get the net worth of one budget at a time.
- Classic's own net worth pages stay on the open budget.

**Done when:** the combined total equals the sum of the budgets for every day in the history.

### Phase 4: Move accounts

Live. It's tested with made-up data only.

**Who it's for.** Someone who just made a second budget and wants the accounts that belong in it, with their history. They do it once, maybe twice, on a laptop, and they're nervous about it because it's years of real records.

**In 5 seconds they should see:** what goes, what stays, and that the two budgets together don't change.

| Where | What it shows first | What's left out, and why |
| --- | --- | --- |
| Choose | From and To, then the accounts with their balances. Suggested envelopes are ticked and say why | Transactions. They follow their account, so there's nothing to pick |
| Check | Available to save and net worth, before and after, for each budget and together. Then choices for anything that crosses the line, what moves, and what to do afterward | A list of every purchase. It shows how many, and the backups hold the rest |
| Every page, while a move runs | A notice that it's still going, and how it ended | |
| A finished move | That it worked, what's still to do, such as a bank to reconnect, and Undo | What's done by now |
| Manage budgets | "Move accounts", and past moves | It only shows with two or more budgets you own |
| New budget | "Move accounts in" as a way to start | |
| Net worth, one budget's own line | A note on the day of a move, saying why the line steps | Only the owner of both budgets sees it, because it names the other one |
| Restore a backup | A warning when the backup has accounts that now live in another budget, with a choice to leave them out | |
| Upload a file | A note when the file's account is in another budget you own | |

**From other apps.** We found no built-in way to move an account and its history between two plans in YNAB. In QuickBooks, people [export from one company and import into the other](https://quickbooks.intuit.com/learn-support/en-us/other-questions/moving-transactions-from-one-company-to-another/00/1324685), and reconciled records don't come along. So there's no familiar pattern to copy. We borrow the one people know from moving files: pick, see what will happen, then undo if it's wrong.

**Rules**

- A record that moves keeps its own ID. Only its budget changes, so its history, links and attachments stay with it.
- The preview runs the real move and then throws it away, so the two can't disagree. The confirm only goes through if it would do what the preview showed.
- Balances are never recalculated. An account, card, loan, property or envelope arrives with the number it had.
- Every change is written to a log with its old value. Undo reads that log backward.
- A move goes on when the person leaves the page or loses the connection. The app keeps asking about that one move until it knows how it ended, and asking twice never moves anything twice.
- What somebody added who can't open the other budget becomes the owner's there, because the app shows and sends some things only to the person who added them.
- A move that would leave anything in one budget pointing at something in the other is refused.
- A move only shows to the person who owns both budgets.
- Backups made for a move don't count toward the backup limit.
- Restoring a backup is all or nothing too. What's still there is changed back and keeps its ID, so undo and an address for emailed statements still work afterward.
- The restore window says when bank connections start over, and when a deleted address for emailed statements will come back as a new one.
- Only the owner can save, restore or delete the backups kept in the app, because one can bring back what has moved. Anyone who can edit the budget can export a file and import one.

**Done when:** a move on a copy of real data leaves combined Available to save and net worth the same to the cent, undo puts everything back, and importing an old file again adds nothing.

### Phase 5: AI apps and help

Built. What's left is putting it live with migration 200.

| Part | Where it is |
| --- | --- |
| One AI connection for several budgets ([how it works](./AI_AGENTS.md#an-app-with-several-budgets)) | [`agents/budgets.ts`](../src/lib/agents/budgets.ts) and [migration 200](../migrations/200_agent_budgets.sql) |
| One weekly message for all budgets ([rules](./SUBSCRIPTIONS.md#more-than-one-budget)) | [`recurring-charges/run.ts`](../src/lib/recurring-charges/run.ts) |
| "Do I need a second budget?", "Set up a budget for rentals" and "Move accounts" | [`help/budgets`](../src/app/(dashboard)/help/budgets) |

### Later

- Linked transfers between budgets.
- Spending and income reports across budgets.
- Showing one budget's total inside another.

Nothing in phases 1 to 5 blocks these.

## Database changes

New numbers start at 201.

| Change | Phase |
| --- | --- |
| Subscriptions keyed by person, with one function that says whether a budget has Premium | 1 |
| Deleted budgets fail every access check, including for their owner | 1 |
| Color on `budget_accounts`, and a unique name per owner among budgets that aren't deleted | 2 |
| Default budget on `user_profiles` | 2 |
| "Count in my net worth" and "Count in my retirement forecast", per person and budget, and the pairs someone said are different accounts | 3 |
| A log of moves, with what's needed to undo each one | 4 |
| Functions that preview, make and undo a move, each in a single step | 4 |
| A list of budgets for each AI connection | 5 |

Every migration needs an encrypted backup first ([backup and rollback](./BACKUP_AND_ROLLBACK.md)) and a clear yes before it touches the live database. The Premium change keeps the old lookup working until the new code is live.

## Tests

- **Isolation:** one person, two budgets, every address. Reads never mix, and writes never cross. Extends [`budget-isolation.test.ts`](../src/lib/__tests__/budget-isolation.test.ts).
- **Tabs:** two tabs on different budgets, both saving, then one reloading.
- **Money:** Available to save and combined net worth match before and after a move, across generated budgets with splits, transfers, refunds and credits.
- **Failure:** a move stopped at every step leaves both budgets untouched.
- **Premium:** active, trial, past due and canceled, with one and several budgets.
- **Sharing:** owner, editor and viewer in different mixes across two budgets.
- **Screens:** phone and laptop, light and dark, loading, empty and error states, following [the loading standard](./NEW_LOOK_LOADING.md).

## Rolling it out

- Release to everyone at once, phase by phase. There's no pilot group.
- Any phase that could send someone a new email says so before it ships.
- Classic keeps working on whichever budget is current. It doesn't get creating, moving, defaults or combined net worth.
- Practice the first real move on a restored copy, and compare every total before doing it live.
- [Usage tracking](./USAGE_TRACKING.md) already records which budget each action was in, so it shows whether people get lost switching.

## Risks, biggest first

1. **A save lands in the wrong budget.** Covered by phase 1, and nothing else ships until it's done.
2. **A move loses or doubles something.** Covered by the single step, the to-the-cent check, the backup and undo.
3. **Two connections to the same bank interfere.** Unknown until it's tested with a real bank.
4. **Premium lookups miss a spot,** and someone loses a tool they pay for. One function replaces all of them, with tests.
