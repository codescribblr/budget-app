# Transaction cleanup in the new interface

Three jobs people come back to do: put a purchase in the right envelope, fix a handful of records at once, and get rid of copies. This note says how each works and why.

## Put a purchase in the right envelope

Changing the envelope is the everyday job, so it happens in the list. Pressing an envelope opens a searchable list with the money left in each one. When the merchant is known, the envelopes used for it in the last year come first, with how often ("7 of the last 9 here"). That is a count of this budget's own records, not a merchant rule, and nothing is assigned automatically.

- A choice saves at once and offers **Undo**. "No envelope" is one of the choices.
- A split opens its details instead, because one choice would throw the split away.
- **Account** can be chosen in the list only when it is missing. A wrong account nearly always affects a whole import, which is a job for the group editor.
- **Date** is not editable in the list. It is rarely wrong, and it is one press away in the editor.

Column headings sort the whole result, not just the page. **Merchant A–Z** uses the same name the list shows, so the server works that name out for every match, sorts, then reads one page.

## Fix several at once

One button, **Edit N transactions**, replaces Correct details, Change envelope and Add tags. Shift-click selects a range.

- Envelope and tags come first. Account, date, direction and balance treatment are under **Account, date and more**.
- The effect on envelopes is shown before saving.
- A change to envelopes or tags saves from that screen. Anything under Account, date and more goes through the before-and-after review, because those corrections are harder to spot afterwards.
- The button stays in view while somebody picks rows further down the list.
- Everything saves together or not at all, through `correct_transactions`. It checks each record's version and keeps a receipt, so a retry can't apply twice.
- Parts of a split that have their own tags stay separate when they move to one envelope, so each tag keeps its amount. Clearing the envelope moves those tags to the whole transaction.

## Find copies

The finder groups every copy of a purchase together, so three copies take one decision. Rules are in `src/lib/duplicate-groups.ts`.

Two entries are only compared when the amount and direction are exactly the same and they are at most five days apart.

**Likely**: the evidence says it is one transaction.

- Both carry the same bank reference.
- Same merchant, and one was still pending while the other is from after it went through.
- Same merchant, and the bank says the later one was approved on the earlier one's date.
- Same or similar name on the same day, where one was typed in and the other was imported. A day apart counts too when the typed one is first, because a bank's date is never before the purchase.
- Same name and day, from separate imports.

**Possible**: it could be one, or two that look alike.

- Same or similar name within a day, in two different accounts.
- Same name on the same day, both typed in.
- Same name a day apart, or across a weekend, from separate imports.
- One typed in and the other imported two to five days later, when nothing closer fits either one.
- The exact same amount within a day under different names, where one was typed in and the other imported. Whole-dollar amounts don't count, because they repeat too often.

**Same amount only**: closed until somebody opens it. Nothing but the amount matches, a day apart at most.

**Never suggested**

- Different bank references of the same kind, or two rows of the same import. The bank listed both, so both happened.
- Money that moves between accounts: opposite directions, or different accounts where either entry is in a system envelope or reads like a transfer or card payment.
- Anything already kept as separate, or imported on purpose as a separate purchase.

Everyone in a group has to match everyone else, so a run of similar purchases over several days can't chain into one group.

### Deciding

- **Merge** keeps one entry and fills in what it is missing from the others: account, envelope, merchant and tags. A typed entry often has the envelope while the import has the account. The result is shown before saving.
- In a group of three or more, any entry can be marked separate.
- **Keep** remembers the decision for every pair in the group.
- Likely groups lead with Merge. Possible groups lead with Keep, which works without opening them, and ask again before merging.
- A decision that doesn't save says why inside that group, which stays open. If the answer got lost, **Check again** finds out what happened with the same operation, so nothing is saved twice.
- Any entry's full record can be opened and edited from the finder.

`resolve_duplicate_group` does it in one step: it checks every version, removes the copies through `save_transaction_command` so each envelope gets its money back exactly once, then saves the kept entry. Import links, queue history, subscription matches and tags move to the kept entry, so a copy can't be imported again. Recorded bank and card balances never change.

`resolve_duplicate_pair` and `merge_duplicate_pair` stay in the database so the previous release can still be restored.

## Merchants you always review

"Always ask me for [merchant]" in import review had no way back once the batch was gone. Settings → Merchant names now lists those choices with a switch for each. It lists only those choices. It is not a directory of merchants or category rules.

## Database

One migration. It adds `resolve_duplicate_group` and extends `correct_transactions` with envelope and tags. No tables or existing records change, and older open pages keep working with the extended command.
