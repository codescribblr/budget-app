# Tags in the new interface

N06 in [the remaining work](NEW_LOOK_REMAINING_WORK.md). Pages: `/new/tags`, `/new/tags/[id]`, `/new/tags/compare` and `/new/tags/rules`.

## What people come to do

An envelope says what kind of spending something was. A tag says what it was for. One trip spreads over Travel, Dining, Gas and Groceries, and no envelope can add it up.

1. **What did that trip, project or event really cost?** This is the main job. It happens once, after the fact, often on a phone.
2. **Did we catch all of it?** A tag is only as good as its tagging, so a cost with purchases missing is a wrong answer that looks right.
3. **How does it compare with the last one?** A few times a year, when planning the next trip.
4. **Tidy up.** Two tags for one thing, a bad name, a tag nobody uses. Rare.
5. **Stop tagging by hand.** Set a rule once. Later, work out why a tag keeps showing up, and stop it.

In five seconds, somebody new should understand: this tag, these dates, this much money.

A plain tag filter, which is what most budgeting apps offer, answers the first question only if nothing was missed. We keep tags that simple and add the two things a filter can't do: check whether anything is missing, and compare honestly.

## Pages

**Tags.** Each row leads with the cost, next to the dates and the number of purchases. A thin bar shows how that compares with the most expensive tag, and a few words say which envelopes paid most of it. Most recently used first. Above the list is the total for everything tagged, with each purchase counted once. Unused tags sit at the bottom. Dates can be narrowed for tags that never end, such as "kids" or "side business".

**One tag.** The cost, when it happened, which envelopes paid, and every purchase behind it. Choosing an envelope narrows the list of purchases. Two more sections:

- *Did we miss any?* When at least half of a tag's purchases fall in one stretch of 2 to 31 days, we list other spending from those days that doesn't have the tag, and add it in one step. A new tag with nothing on it offers the same by date, so "everything from July 11 to 18" is one job.
- *Automatic tagging.* The rules that add this tag.

On a phone, *Did we miss any?* comes right after the cost, because a cost with purchases missing is the one thing here that can mislead. The rules come last.

**Compare.** Two to four tags side by side, by envelope. With two, a sentence says how much more one cost and which envelope made most of the difference. When they share purchases, it says how much is shared and what they cost together.

**Automatic tagging.** Each rule is a sentence, with a switch to pause it and how many transactions from the past year it matches. Making or changing a rule shows the matches as you type, and can also tag those past transactions.

Rename, recolor, merge and delete are on each row and on the tag's own page. Merge and delete say what will change before anything does.

Left out:

- Rule priority. Every matching rule adds its tag, so the number in classic never did anything.
- CSV import and export of tags. They're still in classic, and none of these jobs needs them.
- A grand total that adds up the tags. It would be wrong as soon as one purchase has two.

## The money

All of it is in `src/lib/tag-costs.ts`, on top of `split-tags.ts`.

- A tag on a whole transaction counts all of it. A tag on one split counts that split.
- Cost is money out minus money back. A refund with the tag lowers the cost. A tag that brought in more than it spent says so.
- Together means any of the tags, with each part of a transaction counted once.
- The envelope amounts always add up to the cost. Money with no envelope is listed as that.
- Everything is added up in whole cents.

The pages load every tagged transaction once and work out each number from that. So the list, a tag's page and a comparison can't disagree, and changing the dates is instant.

## Rules

`src/lib/tag-rules.ts` matches the same way as `save_transaction_command_without_category_evidence` (migration 196). The preview depends on that, so change them together.

A rule adds its tag when somebody adds a transaction, or approves one on the new import review, without choosing any tag. Choosing a tag, even on one split, means the rules stay out of it. Rules don't touch transactions that are already there, which is why making one offers to tag past matches too. The older import screen and the API keep to the tags from their review (migration 185).

A rule is flagged when it can't work: its envelope was deleted, or its amount isn't a number.

## Saving

One address, `POST /api/new/tags`, takes one change and returns everything as it is now. Names and rules are checked against the version on screen, so an old page can't overwrite a newer change. Viewers can read all of it and change nothing.

A merge adds the remaining tag first, then moves the rules and the transactions waiting in an import, and deletes the old tag last. If it stops halfway, both tags are still there and merging again finishes it. Merging used to delete the old tag's rules.

An import refuses a transaction whose tag no longer exists, so merging and deleting also update transactions that are waiting to be imported. Classic uses the same code for both.

No migration is needed.
