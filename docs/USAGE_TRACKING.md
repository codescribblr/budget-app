# How people use Jarback

This records which pages and tools get used, so decisions about what to build, fix or remove rest on what people really do. It never records money, names or anything typed.

## The questions

| Question | Where the answer comes from |
| --- | --- |
| Which pages do people open, how often, and what first? | Recorded here |
| What do they do next, and where do they give up? | Recorded here, plus the setup and check-in progress the app already saves |
| Which envelopes does someone look at, and which do they buy from? | Looks are recorded here. Purchases are already in the budget. |
| Which tools get used, by how many people, and do they come back to them? | Recorded here, plus the app's existing log of AI use |
| Did a person, the bank or an AI agent do it? | A new "made by" label on each balance change |
| How often do people come back? Phone or desktop? New look or classic? | Recorded here |

Admins see the answers at `/admin/usage`.

## What we record

There are only three events. Each one holds the person, the budget, the time, the page, and whether it was a phone or a desktop.

| Event | When | What else it holds |
| --- | --- | --- |
| `page_opened` | Someone opens a page in the new look. For the classic look, just that it was opened. | Nothing |
| `envelope_opened` | Someone opens one envelope, on its own page or in the panel over a list. | The envelope's internal number |
| `feature_used` | Someone finishes using a tool, like moving money. | The tool's name |

Page and tool names come from a fixed list in [`names.ts`](../src/lib/usage/names.ts). To add one, add it there. A test fails if a new page doesn't have a name.

**Balance changes** now say who made them: `person`, `bank`, `agent` (an AI agent or another app, through our API) or `app` (Jarback itself). Older ones stay blank unless we know for sure.

**Already saved elsewhere, so not recorded twice:** where setup and check-ins stop, use of the assistant, and what connected agents ask for.

## What we leave out on purpose

- Amounts, balances, stores, descriptions, notes, and the names of envelopes or accounts.
- Search words and filters. We save the page's name, never its address.
- Messages to the assistant.
- Every click, mouse movement, and what's on the screen.
- Which phone or browser it is. Nothing is saved on the device, and there are no cookies for this.

**How that's enforced.** The table has no place to put any of it. The server refuses a whole request if it holds anything that isn't on the list. The database then refuses anything with a digit, space, capital letter or symbol. Tests try amounts, store names, emails and sentences in every spot.

## Where it's kept

In our own database, in `usage_events`. We compared that with an outside service.

| | Our own database | An outside service |
| --- | --- | --- |
| Who gets the data | Only us | Another company too |
| Joining it with the budget, like "looked at but never bought from" | Easy | We'd have to send them purchases |
| Turning it off, deleting an account | One delete | Has to be asked for and checked somewhere else |
| Charts | We build the few we need | Ready made, with many more |
| Extra code on each page | Very little | Their script |

**We picked our own database.** The one thing we give up is ready-made charts, and one page covers the questions above. An event takes about 250 bytes, so someone who records 100 a day adds about 9 MB a year.

## Who can see it

- **You** can read your own records. This is also how a page like home can use them for you.
- **Other people in your budget** can't. It's about a person, not a budget.
- **Admins** see totals, without names, emails or numbers that identify anyone. The one list with names is the admin's own envelopes.

With only a few people using Jarback, a total can still point to one person. The admin page says so when only one person is counted.

## How long it's kept

- **13 months**, so a month can be compared with the same month last year. A daily job deletes older records.
- **Someone deletes their account:** their records go with it, right away.
- **Someone deletes a budget or an envelope:** the records about it go in the next daily cleanup, for everyone who used it.
- **Backups people download or restore:** these records aren't in them, because a backup belongs to a budget and these belong to a person. Restoring makes new envelopes, so looks at the old ones are lost.
- **Our own encrypted copies of the whole database** do include them until those copies are removed. See [backups](BACKUP_AND_ROLLBACK.md).

## Telling people, and turning it off

It's on until someone turns it off, and there's one switch in Settings under Privacy, in both interfaces. Off means off for that person only. It stops recording, deletes what was saved, and leaves them out of every number on the admin page.

The same page lists what we record and what we don't. The privacy policy says it too.

The first time, everyone should also get one message in the app. An admin can send this from `/admin/notifications`:

> **We're keeping track of which pages get used**
>
> Jarback now notes which pages and tools you use, so we know what to fix and build next. It never includes amounts, names or anything you type. You can see what we record, or turn it off, in Settings under Privacy.
>
> Button: **See my choice**, to `/new/settings/privacy`

## Staying out of the way

The page finishes its own work first. Events wait about 4 seconds and go together, at low priority. If sending fails, they're dropped without a message or another try. We'd rather lose some than bother anyone. A page can hold at most 40 at once, and one person can save about 3,000 a day. Saving them never locks a budget or an envelope, so it can't hold up a money move.

This also means the numbers are close, not exact. Someone who loses their connection or blocks the request won't be counted.

## Good to know when reading the numbers

- A visit ends after 30 minutes without doing anything.
- "Phone" means a screen up to 700 pixels wide, the same as in the rest of the new look. A small window on a computer counts too.
- Both interfaces share the help and notification pages, so those count for neither one.
- Scrolling past an envelope in a list isn't a look. Only opening it counts.
- Several saves within 3 seconds of each other count as one use.
- Changing a filter or a tab isn't a new page.
- "Finished" for an import means it was saved for review in the same visit. For a review, it means something was approved.
- Records began when this shipped. There's nothing from before.

## For a page that wants to use this

- `usage_envelopes(person, budget, days)` gives one person's envelopes with how often they looked and how often the budget bought from each. Only the server can call it. The person's own rows in `usage_events` can also be read directly.
- When someone turned this off, there are no looks. A page has to work without them.
- "The bank was checked and nothing changed" was already saved, so nothing was added. It's the latest check for each connection, in `plaid_items.checked_at` and `automatic_import_setups.last_fetch_at`. There's no history of checks.

## Changing the defaults

| To change | Edit |
| --- | --- |
| On or off until someone picks | The `true` in `usage_is_on` |
| How long it's kept | The `13 months` in `clean_usage_events`, plus the wording in Settings and the privacy policy |

Both are in [migration 176](../migrations/176_usage_events.sql). After it ships, a change needs a new migration.
