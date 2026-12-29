# AI agents

People ask an AI app they already use (ChatGPT, Claude, Gemini, Grok) about their budget, and it answers from live data. If the owner allows it, it can also make changes for them. Jarback runs one MCP server at `/mcp`, with its own sign-in. An app that can't sign in gets a key instead. Each connection can only read, which is the default, or can also update balances and upload transactions, or can make any change.

## Who uses it and why

The budget's owner, a few times a week, mostly from a phone or a chat window that isn't Jarback. They come to:

1. Ask a question: "How much did we spend eating out last month?"
2. Hand over a chore: "Move these to the right envelopes", "Upload this statement".
3. Connect an agent, once per agent, and choose which budgets it may use and what it may do.
4. Have an agent check their banks every day, update balances and upload what is new, with nobody watching. [AI_DAILY_CHECK.md](AI_DAILY_CHECK.md) shows each call.
5. Find out what an agent changed, when, and what it was before. Rare, but urgent when it happens.
6. Check what is connected, limit it, or cut it off.

## Pages

| Page | Shows first | Left out, and why |
|---|---|---|
| `/oauth/authorize` | Which app is asking, which site it returns to, which budgets it would use, and what it can do: only read, also update balances and upload, or make any change | A checkbox for each kind of change. One choice of three is quick to understand, and every change can be looked up later |
| Settings → AI agents | The address to copy, then steps for each agent, then what is connected to this budget, each with a list to choose what it can do and, for somebody with more than one budget, which budgets it can use. Where an app may need a key, a button that makes one and shows every value to enter, labeled the way that app labels it | Choosing permissions or an expiry date for a key. It starts read-only and lasts a year. API access still has every option |
| Settings → AI activity | The newest changes: what was done, to what, by which app, and when. Opening one shows each value before and after, who allowed the app, and what it sent | Questions that changed nothing. Tries that changed nothing are behind a switch |

In 5 seconds a first-time user must understand, on the approval page: **what this app can do** to this budget, and that it **can't delete anything or move real money**. In Settings: **copy this address into your AI app**, or **press one button and copy what it shows**. In AI activity: **this went from that to this**.

GitHub and Google approval screens do the same job. From them: name the app, show the site it returns to (the app chooses its own name, but can't fake the site), make "don't allow" as easy as "allow", and keep one list of connected apps with a disconnect button. From the activity logs of Google Workspace and Stripe: one line for each action, with the details behind it.

## How it works

- `src/app/mcp` answers agents. `src/lib/agents/server.ts` holds the tools, `reads.ts` loads the data and `spending.ts` does the totals with the same math as the Reports page. The `change-*.ts` files check what an agent wants to change and turn it into steps.
- `src/lib/agents/oauth.ts` holds the sign-in rules: apps register themselves, PKCE is required, and codes, tokens and app secrets are stored only as hashes.
- A connection is a row in `api_keys` with `agent_client_id` set, so it shares the API's rate limit, usage log and disconnect action. Its tokens open `/mcp` only, never `/api/v1`. Ordinary API keys also work at `/mcp` and see only the tools their permissions allow.
- Some apps can't sign in, or hide it. Codex shows its Authenticate button only after the server is saved and the app restarts. For those, `src/lib/agents/keys.ts` makes a key that starts with `jbk_ak_`. That prefix is what marks its `api_keys` row as an agent's, and it opens `/mcp` only. It lasts a year.
- "Get a new key" puts a new secret and expiry date on the same row, so the agent keeps its access and its history, and the old key stops at once. An expired key stays in the list so it can be replaced. A key is shown once, because only its hash is kept.
- An access token lasts an hour. A refresh token lasts 180 days from its last use. It is replaced on each use for apps without a secret; using a replaced one more than a minute later ends the connection. Apps that have a secret or return to Google keep one refresh token, because Google's account linking doesn't accept a new one. `offline_access` is listed as a sign-in scope because ChatGPT may not renew its access without it.
- What a connection may do is the `permissions` on its row. `accessPermissions` in `src/lib/external-api/scopes.ts` lists them for each choice: read, upload and change. They are read again on every request, so a choice in Settings works at once. Most AI apps load the list of tools when a chat starts, so new ones need a new chat.
- Every request checks that the person who approved it still owns each budget and that they still have Premium. A budget that fails is left out, and with none left the connection is refused.
- A connection can cover several budgets. See [An app with several budgets](#an-app-with-several-budgets).
- Settings names the site the owner was sent back to on approval, kept in `api_keys.agent_host`. It is empty for a key. An app picks its own name and can register several addresses, so nothing else it sends says who it is.
- A connection can have 8 calls open at once. Across all connections 4 reads run at a time and the rest wait, because one question about all of history loads every transaction.
- A daily job runs `clean_agent_records()`. It removes expired tokens, and apps nobody approved within 90 days or beyond the newest 20,000.
- Staging answers none of these addresses.

## The record of changes

The owner has to be able to see who changed what, when, and what it was before. So the database keeps the record itself (migration 179), in the same step as the change.

- `agent_actions` has a row for each thing an app was asked to do: which app and site, who approved it, what it sent, and how it went. `agent_changes` has a row for each record that changed, with its values before and after.
- `recordAction` starts an action. While it runs, `createServiceRoleClient` sends the action's id with every request to the database. A trigger on each table sees that id and writes to `agent_changes`. If an action can't be recorded it doesn't start, and if a change can't be recorded it isn't saved.
- The same trigger refuses a change to any budget but the one that action named, and an action can only name a budget its connection covers.
- Nothing can edit or delete either table, not even the server's own key. They go only when the whole budget does. Names are copied in, so they stay readable after an app is disconnected or an envelope is renamed.
- An action that stopped partway stays "started", and Settings shows it as "Didn't finish" with whatever it did change.
- `change_budget_for_agent` runs the same guarded commands the app uses, as the owner who approved the agent. It takes the version of each record the server looked at and refuses if one has changed since.
- `account_checks` (migration 187) has a row each time an account was compared with the bank: what kind of check, how it went, when the bank showed it and what it showed. Nothing can edit or delete it either. An unchanged balance adds a check and nothing else, so "we looked and it was right" is different from "nobody looked".
- `history.ts` turns the record into plain words for Settings and for the `get_change_history` tool. Agents are told that a private note changed, not what it says.

## An app with several budgets

Somebody with Personal and Rentals wants one connection, because most AI apps make a second one awkward. The risk is a rental repair landing in Personal, so the app is never allowed to guess.

- **Choosing:** the approval page has a checkbox for each budget the person owns, with one ticked. Settings has the same list for what is already connected, so nobody has to connect again to add Rentals. One choice of what it can do covers all of them. Google's account picker for Drive and GitHub's repository list do the same job: tick what it can reach, and change it later in one place.
- **Asking:** with more than one, every tool needs `budget`, and its list of allowed values is the budgets' own names. A missing or old name is an error that lists the right ones. Every answer, and every error, says which budget it is about.
- **With one budget nothing is different:** no tool has the extra input. If an app still sends a name, because it lost a budget in the middle of a chat, the name has to match.
- **Only the owner's budgets:** one that is shared with somebody never shows up for them to pick.
- **Losing one:** deleting a budget takes it off every connection. A connection that covers others keeps those, and one with nothing left ends. Bringing the budget back doesn't give it to any app again.
- **Connecting the same app again** replaces its older connections to any of the same budgets.
- An ordinary API key covers one budget, because `/api/v1` has no way to name one.

`api_keys.budget_account_id` is a connection's first budget and `agent_extra_budgets` (migration 200) holds the others. `set_agent_budgets` is the only thing that writes them, and `agent_budgets` lists the ones that still count. `callTool` picks the budget, and everything after it works on that one alone.

## Balances

- `account-status.ts` works out, for each account, when its balance was last known to be right and whether a bank feed keeps it up to date. `get_accounts` and `update_balances` both use it, so they agree.
- What is owed on a card is saved by itself. It is not always the limit less the available credit, because a pending charge lowers the available credit before it is owed. When an agent sends only what is owed, the available credit moves by the same amount and that gap stays.
- A balance seen before the one Jarback has is skipped, and the others are still saved. If any other one is wrong, none are saved. Each one's result says what Jarback has now.
- A dry run is not recorded as an action, and the database refuses any change without one.
- What the bank feed can't say is null. Never guess that an account is healthy.

## Uploads

- `upload-transactions.ts` reads what an agent sends the same way the upload page would. `save_bank_upload` (migration 188) puts it in the review queue, in the same step as the record that those days were checked. Nothing in it can approve one.
- Each transaction has a fingerprint, `bank:` and a hash of the account, days, direction, amount, wording and the bank's id. Two identical purchases get different ones, and the same one in a later download gets the same one. A unique index holds that, even for uploads at the same moment.
- `upload-matching.ts` skips one only when nothing leaves a doubt that it is already in Jarback, whether that came from a bank feed, a file, a person or an earlier upload. Each one in Jarback accounts for one in the upload, however many ways it came in. Anything less certain is added with a warning, which review shows: a person can leave out a copy, but never sees one that was skipped.
- A Lively HSA file has a layout of its own (`src/lib/import/files/lively.ts`), for people's uploads too. A transaction is described by its name and its detail together, as in "Contribution - Made-up Employer", and one is pending when Lively puts "Pending" in its name.
- One a person left out or deleted stays out. An agent can bring it back only by asking for that.
- A file can show the day of a purchase, the day it posted, both, or one day that could be either. Two identical purchases can be made on one day and post on different ones, so only the same kind of day proves anything. An OFX, QFX or QBO file gives the posted day.
- A bank feed adds what it brings in without looking at uploads. When a feed stops, an agent uploads those days, and the feed comes back, both copies can wait. Review marks the second one after the first is saved.
- `expected_count` and the totals catch an agent that dropped or misread a row. The days covered are recorded only with a count, when every row could be read, and never past the day the agent looked.

## Checking the banks

- `account-checks.ts` holds `get_accounts_to_check` and `record_account_checks`. The list is worked out each time from `account_checks`, the bank feeds and the accounts, so there is no saved progress that can be wrong.
- A balance and a list of transactions go forward by themselves. Saving a balance never says anything about transactions, and a check that failed moves neither.
- `update_balances` and `import_transactions` record their own checks, in the same step as what they save. `record_account_checks` is for what they can't say: a look that failed, days with no transactions, and an account the person wants skipped.
- `checked_days` (migration 189) joins the days that were checked into ranges. What is missing between them is due, up to 90 days back. A first look is due 30 days back, and stays due until all of it is checked.
- A bank feed's balance is current only while it is the one Jarback has. A feed never replaces a balance someone saw at the bank later.
- A bank feed counts as complete up to the day before it last heard from the bank. When it stops, only the days since are due.
- "unknown" means the feed works but can't say how old its data is. It counts as due.
- `check_days` starts 10 days early, because a site can list a purchase under the day it was made and only once it posts. That is safe, because an upload skips what is already here.
- Days can't be recorded as having no transactions while Jarback has some from the bank on them. One a person typed in is only mentioned.
- Days are in US Eastern time, unless the agent sends `today`.
- A note loses any long number or code before it is saved, in the check and in the record of what the agent sent.

## Rules for changing it

- A tool that changes something names what it needs in `writes`. That is what hides it from a read-only connection, and what makes `callTool` record it.
- Every change goes through `recordAction` (`src/lib/agents/actions.ts`), and so does every change made with an API key. Changes to saved records also go through `saveChanges`, which makes all of them or none of them.
- `/api/v1` saves and deletes transactions with `save_transaction_for_key` (migration 183), and approves imports with `import_transactions` (migration 185). It funds an envelope and moves buffer money with `change_budget_for_agent`. All of them run the same command as the app, so they refuse what the app would, such as more than is available to save. Never write to the transactions or splits tables directly, because the money in the envelopes wouldn't move. Never read a balance and write the new one back either: a change made in between would be lost.
- A tool that writes to another table has to add that table to the list of triggers. See "The record of changes".
- Agents can act on their own and can be misled by text in a transaction, so no tool deletes anything. Moving or adding money has to name the balance the agent saw, so a repeat is refused.
- A change needs the exact name of an envelope, account or goal. Only reading may guess from part of a name.
- A refusal says what to do next, and that nothing was changed.
- Return totals, not only rows. Agents add up long lists badly.
- Never return street addresses, VINs, account numbers or private notes.
- Queries run with the service role, which skips the database's own access rules, so every one must filter by the budget in `reader.budgetId`. So must every linked record it selects, as in `.eq('merchant_groups.account_id', budgetId)`. The same goes for `/api/v1`, which also checks each link it saves with `requireOwnLinks`. `src/lib/__tests__/budget-isolation.test.ts` checks every query both of them send.
- Every budget shares the global merchants and their patterns. An API key may read them but never change them, because a change relabels other budgets' transactions.
