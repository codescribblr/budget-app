# The main menu in the new interface

The menu is how people find a page they don't open every day, so it has to stay easy to scan as pages are added. One long list stops working at about ten items. Short groups with plain names let someone skip straight to the right four.

## Groups

Each group answers one question.

| Group | The question | Pages |
| --- | --- | --- |
| (no heading) | How am I doing? | Home |
| Everyday | What did I spend, and what's left? | Envelopes, Transactions, Import & review, Subscriptions |
| What you have and owe | What's it all worth right now? | Accounts, Loans, Investments & assets |
| Planning | Where should my money go next? | Income, Allocate paycheck, Goals & buffer, Retirement |
| Insights | What does it all add up to? | Reports, Net worth, Tags, Assistant |

- **Allocate paycheck sits after Income**, not in Everyday. It's a payday job, and income is what it hands out. Without premium tools it also keeps Planning from being a group of one.
- **Notifications isn't in the menu.** The bell is on every page at every size, shows the unread count, and links to the full inbox. Search still finds the inbox.
- **Settings, the tour, help and feedback** stay together at the bottom.
- Groups don't fold. Hiding pages behind a click makes them harder to find, and the whole menu fits without it.

## Rules

- The list is `navigationGroups` in `src/components/new-look/navigation.ts`. To add a page, add one line to its group. The menu, search, the page name in the top bar and the loading placeholder all read it. A page that doesn't belong in the menu goes in `morePages` in `search/catalog.ts`.
- `needs` names the budget tools a page belongs to. It's listed when any of them is on. A group with nothing to list isn't shown.
- Until we know which tools are on, pages with `needs` show a placeholder, so the links under them don't jump.
- `covers` names pages that belong to a menu item but live at another address. Credit cards and pending checks belong to Accounts.
- The longest matching address is highlighted, so Net worth wins over Reports on `/new/reports/net-worth`. Detail pages highlight the page they came from. With a tool turned off, its page still has the right name in the top bar.
- Give every item its own icon. Two alike side by side are hard to tell apart.

## Fitting the screen

Rows are compact with a mouse and at least 44 pixels tall on a phone. On a short laptop screen they tighten a little more. The whole menu scrolls as one piece when it still doesn't fit, so nothing is out of reach.
