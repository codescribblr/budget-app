# AI agents

People ask an AI app they already use (ChatGPT, Claude, Gemini, Grok) about their budget, and it answers from live data. Jarback runs one read-only MCP server at `/mcp`, with its own sign-in.

## Who uses it and why

The budget's owner, a few times a week, mostly from a phone or a chat window that isn't Jarback. They come to:

1. Ask a question: "How much did we spend eating out last month?"
2. Connect an agent, once per agent.
3. Check what is connected, or cut it off. Rare, but urgent when it happens.

## Pages

| Page | Shows first | Left out, and why |
|---|---|---|
| `/oauth/authorize` | Which app is asking, which site it returns to, and which budget it would read | Permission checkboxes. There is one permission, so a list would only slow people down |
| Settings → AI agents | The address to copy, then steps for each agent, then what is connected | The activity log and keys. Those stay in API access |

In 5 seconds a first-time user must understand, on the approval page: this app will be able to **read this budget**, and it **can't change anything**. In Settings: **copy this address into your AI app**.

GitHub and Google approval screens do the same job. From them: name the app, show the site it returns to (the app chooses its own name, but can't fake the site), make "don't allow" as easy as "allow", and keep one list of connected apps with a disconnect button.

## How it works

- `src/app/mcp` answers agents. `src/lib/agents/server.ts` holds the tools, `reads.ts` loads the data and `spending.ts` does the totals with the same math as the Reports page.
- `src/lib/agents/oauth.ts` holds the sign-in rules: apps register themselves, PKCE is required, and codes, tokens and app secrets are stored only as hashes.
- A connection is a row in `api_keys` with `agent_client_id` set, so it shares the API's rate limit, usage log and disconnect action. Its tokens open `/mcp` only, never `/api/v1`. Ordinary API keys also work at `/mcp` and see only the tools their permissions allow.
- An access token lasts an hour. A refresh token lasts 180 days from its last use. It is replaced on each use for apps without a secret; using a replaced one more than a minute later ends the connection. Apps that have a secret or return to Google keep one refresh token, because Google's account linking doesn't accept a new one. `offline_access` is listed as a sign-in scope because ChatGPT may not renew its access without it.
- Every request checks that the person who approved it still owns the budget and that the budget still has Premium.
- Settings names the site the owner was sent back to on approval, kept in `api_keys.agent_host`. An app picks its own name and can register several addresses, so nothing else it sends says who it is.
- A connection can have 8 calls open at once. Across all connections 4 reads run at a time and the rest wait, because one question about all of history loads every transaction.
- A daily job runs `clean_agent_records()`. It removes expired tokens, and apps nobody approved within 90 days or beyond the newest 20,000.
- Staging answers none of these addresses.

## Rules for changing it

- Tools stay read-only. Agents can act on their own and can be misled by text in a transaction, so a mistake must never change a budget.
- Return totals, not only rows. Agents add up long lists badly.
- Never return street addresses, VINs, account numbers or private notes.
- Queries run with the service role, which skips the database's own access rules, so every one must filter by the budget in `reader.budgetId`. So must every linked record it selects, as in `.eq('merchant_groups.account_id', budgetId)`. The same goes for `/api/v1`, which also checks each link it saves with `requireOwnLinks`. `src/lib/__tests__/budget-isolation.test.ts` checks every query both of them send.
- Every budget shares the global merchants and their patterns. An API key may read them but never change them, because a change relabels other budgets' transactions.
