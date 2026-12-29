# Checking the banks with an AI agent

How an agent compares a person's banks with Jarback, using only the tools at `/mcp`. The agent signs in to the banks and downloads statements. Jarback keeps track of what was checked, so the agent needs no notes of its own about progress, only about how to get around each bank's site.

The connection needs **Update balances and upload** in Settings → AI agents. That lets it do everything here and nothing more: it can't approve an upload, use an envelope or move money. All amounts and names below are made up.

**More than one budget.** When the connection can use several, do all of this for each one in turn, and add `"budget": "Rentals"` with its exact name to every call. Every answer starts with the budget it's about, and the account ids only work in that budget. With one budget, leave `budget` out.

## 1. See what to check

`get_accounts_to_check` with `{}`

```json
{
  "summary": "2 of 6 accounts need a check: Checking, Card. The person may need to sign in for: Card.",
  "today": "2026-12-28",
  "to_check": 2,
  "accounts": [
    {
      "kind": "bank_account", "id": 1001, "name": "Checking", "status": "check_both",
      "balance": { "status": "due", "why": "Last checked at the bank on 2026-12-27.", "amount": 1000, "as_of": "2026-12-27T12:50:00.000Z", "source": "bank_website", "last_checked": "2026-12-27T12:50:00.000Z" },
      "transactions": {
        "status": "due", "why": "Checked through 2026-12-26.",
        "unchecked_days": [{ "from": "2026-12-27", "to": "2026-12-27" }],
        "check_days": { "from": "2026-12-17", "to": "2026-12-27" },
        "last_checked": "2026-12-27T12:50:00.000Z",
        "last_result": { "from": "2026-12-16", "to": "2026-12-26", "added": 1, "already_in_jarback": 3, "pending_not_added": 0 }
      },
      "bank_feed": "not_connected"
    }
  ]
}
```

| `status` of an account | What to do |
|---|---|
| `check_both`, `check_balance`, `check_transactions` | Look at the bank |
| `current` | Nothing. A bank feed or an earlier check covers it |
| `skipped` | Nothing. The person asked for that |
| `not_needed` | Nothing. No bank shows it, such as cash or a car |

- The balance and the transactions each have their own `status` and `why`. `due` needs a look. So does `unknown`: the bank feed works, but can't say how old its data is.
- `check_days` is what to download. It starts 10 days early to catch purchases that posted late.
- `problems` says what went wrong with a bank feed or the last look. `sign_in_needed` may need the person.
- To change what counts as recent, send `balance_days` (0), `loan_and_asset_days` (7) or `feed_days` (2). Send `today` if the person isn't in US Eastern time.
- `get_accounts` has the rest: available credit, limits, and each bank feed in detail, with the last digits the bank shows.

Use `kind` and `id` in every other call. They stay the same after a rename.

## 2. Save balances

`update_balances`, first with `"dry_run": true`, then without it:

```json
{
  "balances": [
    { "kind": "bank_account", "id": 1001, "balance": 1240.18, "expected_balance": 1000, "observed_at": "2026-12-28T07:50:00-05:00", "source": "bank_website" },
    { "kind": "credit_card", "id": 1101, "balance": 412.07, "available_credit": 9387.93 },
    { "kind": "loan", "id": 1201, "balance": 72500 }
  ]
}
```

```json
{
  "summary": "Updated 3 balances.",
  "saved": true,
  "results": [
    { "kind": "bank_account", "id": 1001, "name": "Checking", "status": "updated", "previous": { "balance": 1000 }, "proposed": { "balance": 1240.18 }, "now": { "balance": 1240.18 }, "observed_at": "2026-12-28T07:50:00-05:00", "jarback_as_of": "2026-12-28T07:50:00-05:00" }
  ]
}
```

- Send balances that did not change too. That is how Jarback knows someone looked.
- For a card or loan, send what is owed. For a card, also send the available credit the bank shows.
- `stale` means Jarback has a newer balance. That one is skipped and the rest are saved.
- `invalid` or `conflict` on any of them means none were saved. `conflict` means the balance in Jarback isn't `expected_balance`. Read it again before you decide.

## 3. Upload transactions

`import_transactions`, once for each account. Send `file_text` from a download, or a list. Try it with `"dry_run": true` first:

```json
{
  "account_kind": "bank_account", "account_id": 1001,
  "transactions": [
    { "date": "2026-12-26", "description": "Made-up Grocer", "amount": 31.20, "type": "expense", "bank_id": "AB-1001" },
    { "date": "2026-12-27", "description": "Payroll", "amount": 900, "type": "income" },
    { "date": "2026-12-27", "description": "Made-up Coffee", "amount": 4.50, "type": "expense", "pending": true }
  ],
  "expected_count": 2, "expected_money_out": 31.20, "expected_money_in": 900,
  "covers_from": "2026-12-17", "covers_to": "2026-12-27",
  "source": "bank_website"
}
```

```json
{
  "summary": "1 transaction was added to the review queue for Checking. 1 already in Jarback was skipped. No balance or envelope changed.",
  "saved": true, "added": 1, "likely_duplicates": 0, "already_waiting": 1, "already_saved": 0, "left_out_before": 0,
  "received": 3, "posted": 2, "pending_not_added": 1, "money_out": 31.2, "money_in": 900,
  "checked_days": { "from": "2026-12-17", "to": "2026-12-27", "recorded": true },
  "transactions": [
    { "date": "2026-12-26", "description": "Made-up Grocer", "type": "expense", "amount": 31.2, "status": "already_waiting" },
    { "date": "2026-12-27", "description": "Payroll", "type": "income", "amount": 900, "status": "new" }
  ]
}
```

- Send every transaction from every day in `check_days`, even ones you sent before and two that look the same.
- `date` is the day of the purchase, or the only day the bank shows. If the bank says it is the posted date, send it as `posted_date`. Send both when the bank shows both.
- Use the same kind of file or list for an account every day. After a change, copies of recent ones can show up for review with a warning.
- Take the count and totals from the bank, not from your own list. If they differ from what Jarback reads, nothing is saved.
- `covers_from` and `covers_to` say you sent everything that posted on those days. Leave them out if you aren't sure, and the days stay due. They also stay due when `recorded` is false, and `why` says what to fix.
- `likely_duplicate` is added with a warning, for the person to decide. The others that are already here are skipped.
- Pending ones are counted and not added. Send them again once they post, even if that is after their day left `check_days`.
- When Jarback can't tell the columns, or which way a positive amount goes, it says what to send.
- A transaction the person left out stays out. Send `bring_back` only when they ask for it. One they deleted from the review queue can't be brought back this way.

## 4. Record everything else

`record_account_checks`:

```json
{
  "checks": [
    { "kind": "bank_account", "id": 1002, "result": "no_transactions", "covers_from": "2026-12-17", "covers_to": "2026-12-27" },
    { "kind": "credit_card", "id": 1101, "result": "could_not_check", "problem": "sign_in_needed", "note": "It asked for a code by text" }
  ]
}
```

- Use `no_transactions` only when the bank showed the account and nothing had posted. It is refused when Jarback already has some from the bank on those days.
- `could_not_check` takes `sign_in_needed`, `site_not_working`, `account_not_found`, `download_failed` or `other`. It never counts as a check.
- `skip` and `resume` are for when the person says an account doesn't need checking, or does again.
- Never put a password, a code or an account number in a note. Jarback removes long numbers, but don't count on it.

## 5. See what is left

Call `get_accounts_to_check` again and tell the person its `summary`. `get_waiting_imports` says how many transactions wait for review in each account.

## When something goes wrong

- **A call fails or times out.** Send the same call again. Balances, uploads and checks are all safe to repeat.
- **A call is refused.** Nothing in it was saved, and the message says what to fix. `saved` says the same.
- **Some accounts worked and others didn't.** Each call stands by itself. What was saved stays, and the rest is still due next time.
- **Days were missed.** They stay in `unchecked_days` until someone checks them, up to 90 days back.
- **An earlier run went wrong.** `get_change_history` with `"include_unchanged": true` lists refused calls and recorded checks.
- **Times.** Send `observed_at` with a time zone, for when the bank showed it, not when you sent it.
- **A tool is missing.** The owner changes what the connection may do in Settings → AI agents. Then start a new chat.
