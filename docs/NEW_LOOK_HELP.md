# Help in the new interface

Part of N12 in [the remaining work list](NEW_LOOK_REMAINING_WORK.md).

## Who uses it, and when

Somebody opens help when a number looks wrong or they don't know what to do next. They're usually in the middle of something, often on a phone, and they don't know what we call things. They rarely come to read about a feature.

The jobs, most common first:

1. **Something looks wrong.** “My balance doesn't match the bank.” “Why is Available to save negative?”
2. **Something just happened.** “I got paid.” “I overspent.” “I got a refund.”
3. **I want to set something up.** Importing, sharing, goals, a second budget.
4. **I don't get how this works.** Balances, transactions and envelope funding are three separate things here, and mixing them up causes most of the questions above.
5. **Nothing here helps. I want a person.**

## In the first five seconds

The help page asks “What do you need help with?” above a search box. Under it is what we can already see needs attention in this budget, then problems written the way a person would say them.

Other products: YNAB and Monarch both lead with search and name articles by task. Their help lives on another site that can't see your budget. Ours can, so it starts with your own numbers.

## Pages

| Page | Shows first | Then |
| --- | --- | --- |
| `/new/help` | Search | What needs attention now (the same checks as Home), articles about the page you came from, every article in four groups, a way to reach a person |
| `/new/help/[article]` | The short answer | Your own numbers where they explain it, steps that link to the right page, what to do if that didn't fix it, related articles, “Did this help?” |
| `/new/help/contact` | A message box | Where the message goes and how we'd answer |

Left out on purpose:

- **Feature tours and a page per screen.** The steps link to the screen instead of describing it.
- **The setup and income buffer wizards.** `/new/setup` and the buffer tools in Goals replace them.
- **Printing, breadcrumbs and a table of contents.** An article fits on a screen or two.
- **Links to public GitHub pages.** People shouldn't need a GitHub login, or to describe their money in public, to ask a question.

## How it's built

- `src/lib/help/articles/` holds every article as plain text with `**labels**` and `[links](/new/...)`. Both searches, the page and the Assistant read the same list, so there's one place to change.
- `src/lib/help/search.ts` is forgiving: it skips filler words, knows everyday words for our terms, and still answers when only some of the words fit. Exact matches rank first.
- `src/lib/help/moved.ts` says where each classic help page went. Anyone using the new interface who opens an old `/help/...` link lands on the matching new article. Classic keeps its own help until it's retired; delete `src/app/(dashboard)/help` and `src/lib/help-pages.ts` then, and keep the redirects.
- Messages go through `/api/interface-feedback`, which saves them and alerts the admins.

## Writing an article

- Title it the way a person would say the problem. Answer in the first sentence.
- Use the exact words on the screen, and check them in the running app.
- Link each step to the page it happens on. `src/lib/help/help.test.ts` fails if a link leads nowhere.
- Add the words people would type in `words`, and the pages it's about in `pages`.
- If a tool is being changed, keep the article short and say what it's for, not where each button is.
