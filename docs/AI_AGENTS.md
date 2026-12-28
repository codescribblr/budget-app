# AI agents

People ask an AI app they already use (ChatGPT, Claude, Gemini, Grok) about their budget, and it answers from live data. If the owner allows it, it can also make changes for them. Jarback runs one MCP server at `/mcp`, with its own sign-in. An app that can't sign in gets a key instead. Each connection is either read-only, which is the default, or can make changes too.

## Who uses it and why

The budget's owner, a few times a week, mostly from a phone or a chat window that isn't Jarback. They come to:

1. Ask a question: "How much did we spend eating out last month?"
2. Hand over a chore: "Move these to the right envelopes", "Upload this statement".
3. Connect an agent, once per agent, and choose whether it may make changes.
4. Find out what an agent changed, when, and what it was before. Rare, but urgent when it happens.
5. Check what is connected, limit it, or cut it off.

## Pages

| Page | Shows first | Left out, and why |
|---|---|---|
| `/oauth/authorize` | Which app is asking, which site it returns to, which budget it would use, and whether it can only read or also make changes | A checkbox for each kind of change. One choice is quick to understand, and every change can be looked up later |
| Settings → AI agents | The address to copy, then steps for each agent, then what is connected, each with a "Can make changes" switch. Where an app may need a key, a button that makes one and shows every value to enter, labeled the way that app labels it | Choosing permissions or an expiry date for a key. It starts read-only and lasts a year. API access still has every option |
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
- What a connection may do is the `permissions` on its row: the `read_only_assistant` or `read_write_assistant` preset. It is read again on every request, so the switch in Settings works at once. Most AI apps load the list of tools when a chat starts, so new ones need a new chat.
- Every request checks that the person who approved it still owns the budget and that the budget still has Premium.
- Settings names the site the owner was sent back to on approval, kept in `api_keys.agent_host`. It is empty for a key. An app picks its own name and can register several addresses, so nothing else it sends says who it is.
- A connection can have 8 calls open at once. Across all connections 4 reads run at a time and the rest wait, because one question about all of history loads every transaction.
- A daily job runs `clean_agent_records()`. It removes expired tokens, and apps nobody approved within 90 days or beyond the newest 20,000.
- Staging answers none of these addresses.

## The record of changes

The owner has to be able to see who changed what, when, and what it was before. So the database keeps the record itself (migration 179), in the same step as the change.

- `agent_actions` has a row for each thing an app was asked to do: which app and site, who approved it, what it sent, and how it went. `agent_changes` has a row for each record that changed, with its values before and after.
- `recordAction` starts an action. While it runs, `createServiceRoleClient` sends the action's id with every request to the database. A trigger on each table sees that id and writes to `agent_changes`. If an action can't be recorded it doesn't start, and if a change can't be recorded it isn't saved.
- The same trigger refuses a change to any budget but the one the connection was approved for.
- Nothing can edit or delete either table, not even the server's own key. They go only when the whole budget does. Names are copied in, so they stay readable after an app is disconnected or an envelope is renamed.
- An action that stopped partway stays "started", and Settings shows it as "Didn't finish" with whatever it did change.
- `change_budget_for_agent` runs the same guarded commands the app uses, as the owner who approved the agent. It takes the version of each record the server looked at and refuses if one has changed since.
- `history.ts` turns the record into plain words for Settings and for the `get_change_history` tool. Agents are told that a private note changed, not what it says.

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
