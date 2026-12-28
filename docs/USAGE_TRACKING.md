# How people use Jarback

The app records what people do in it, on its own, so decisions about what to build, fix or remove rest on real use. It never records money, the names people give things, or anything typed.

## The idea

**Record everything the same way, and decide later what it means.** One small watcher sits in the signed-in layout and notes every page, tap, field, panel, save and failure. Nothing in a page or a button has to call it. A new feature is recorded the day it ships, and a removed one simply stops showing up.

The reports are separate. They read those records, and they can go stale when the app changes. Fixing or replacing a report never changes what's recorded.

## What we record

| Event | When | What else it can hold |
| --- | --- | --- |
| `page_opened` | A page opens | Screen size, dark mode, whether the app is installed |
| `page_left` | They leave it or hide the app | Seconds on screen, how far down they scrolled |
| `page_returned` | They come back to it | |
| `item_opened` | Something opens over a list, like one envelope | Its internal number |
| `tapped` | Any button, link, tab or menu item, or a spot that does nothing | Our words on it, what it was inside, where a link goes |
| `field_used` | The first change to a field | The field's label, never what's in it |
| `panel_opened`, `panel_closed` | A dialog or side panel | Its title |
| `saved` | A save works | What it was sent to, like `POST /api/goals`, and how long it took |
| `failed` | A save or a load doesn't work | The same, and the error number |
| `problem` | The page breaks | What sort of error, never its message |

Every row also has the person, the budget, the time, the page, phone or desktop, the browser tab, and **the release they were using**. The release lets old rows be read against how the app was then.

**Balance changes** also say who made them: `person`, `bank`, `agent` (an AI agent or another app, through our API) or `app` (Jarback itself). Older ones stay blank unless we know for sure.

## How it stays private

A button can say "Move money", which is ours, or "Edit Groceries", which is partly theirs. So only words our own code wrote are kept.

1. **At every build**, [`generate-app-words.mjs`](../scripts/generate-app-words.mjs) reads the app's code and lists its pages, the addresses it sends to, and the words on its buttons and headings.
2. **The page** looks up what was tapped in that list. "Edit Groceries" becomes "Edit …". Anything that isn't on the list is left out, and the tap still counts. What's in a field is never read.
3. **The server** checks against the same list again.
4. **The database** refuses money signs, long numbers, decimals and email addresses. It also leaves out one of our words when the person uses it as a name, like "Savings".

Addresses are saved the way our code names them, like `/new/budget/[id]`, with the internal number beside them. Searches and filters are dropped.

Tests try amounts, store names, emails and sentences in every spot.

## Where it's kept, and for how long

- **Where:** in our own database, in `usage_events`.
- **How long:** indefinitely. Nothing deletes old rows.
- **Someone deletes their account:** their rows go with it, right away.
- **Someone deletes a budget or an envelope:** the rows stay, with only an internal number that points to nothing.
- **Backups people download or restore:** these rows aren't in them, because a backup belongs to a budget and these belong to a person.
- **Size:** about 270 bytes a row. Someone who makes 500 a day adds about 50 MB a year.

There's no switch to turn it off. The privacy policy says we do this.

## Who can see it

- **Admins** see totals at `/admin/usage`, without names, emails or numbers that identify anyone. The one list with names is the admin's own envelopes.
- **You** can read your own rows. This is also how a page like home can use them for you.
- **Other people in your budget** can't. It's about a person, not a budget.

With only a few people using Jarback, a total can still point to one person.

## LogRocket

LogRocket replays one visit, which is the best way to see what led to a problem someone reports. Our own records answer questions across everyone and over time. [LogRocket's settings](../src/lib/logrocket-options.ts) hide the text on the screen and in fields, and keep the contents of requests out.

## When the app changes

| Change | What to do |
| --- | --- |
| A new page, button, panel or save | Nothing |
| Something is renamed or removed | Nothing. Old rows keep the old words. |
| A nicer name in the reports | Add it to [`names.ts`](../src/lib/usage/names.ts). Without one, the report makes a readable name from the address. |
| A new "started but didn't finish" | Add its start and end to `flows` in the same file. It works on old rows too. |
| A new detail, like a count | Add a number or a yes-or-no to `details` in [`events.ts`](../src/lib/usage/events.ts). The database takes it as is. |
| Old words in a report after a rename | Match both, or split by `version` |

One habit helps: put a label on icon-only buttons (`aria-label`). Without one, the tap is saved with no words. Screen readers need it too.

## Asking your own questions

The admin page answers the common ones. Anything else can be asked of the rows directly.

What someone did in one visit, in order:

```sql
SELECT created_at, event, page, label, place, target, details
FROM usage_events WHERE tab = '…' ORDER BY created_at, id;
```

When each button was last tapped, oldest first (one that isn't here was never tapped):

```sql
SELECT label, page, count(*), max(created_at) FROM usage_events
WHERE event = 'tapped' GROUP BY 1, 2 ORDER BY 4;
```

Spots people tap that don't do anything:

```sql
SELECT page, place, count(*) FROM usage_events
WHERE event = 'tapped' AND kind = 'nothing' GROUP BY 1, 2 ORDER BY 3 DESC;
```

Slow saves:

```sql
SELECT target, count(*), percentile_cont(0.9) WITHIN GROUP (ORDER BY (details->>'took')::int) AS slow_ms
FROM usage_events WHERE event = 'saved' GROUP BY 1 ORDER BY 3 DESC;
```

## Staying out of the way

Events wait about 10 seconds and go together, at low priority, and once more when the page closes. If sending fails, it tries once more a minute later, then lets go. Nobody sees a message. A page holds at most 400 at once, and one person can save about 20,000 a day. Saving them never locks a budget or an envelope, so it can't hold up a money move.

The numbers are close, not exact. Someone who loses their connection or blocks the request won't be counted.

## Good to know when reading the numbers

- A visit ends after 30 minutes without doing anything.
- "Phone" means a screen up to 700 pixels wide, so a small window on a computer counts too.
- Both interfaces share the help and notification pages, so those count for neither one.
- Several saves within 3 seconds of each other count as one use.
- Changing a filter or a tab isn't a new page.
- Setup and check-in progress, use of the assistant, and what connected agents ask for were already saved elsewhere. The report reads them from there.
- Records began when this shipped. There's nothing from before.

## For a page that wants to use this

- `usage_envelopes(person, budget, days)` gives one person's envelopes with how often they looked and how often the budget bought from each. Only the server can call it.
- The person's own rows in `usage_events` can also be read directly.
- New people have no rows, so a page has to work without them.
