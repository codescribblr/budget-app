# Loans, vehicles and property in the new interface

## Who this is for

Someone who opens a loan or asset page once a month, or when something big happens: a loan is finished, a car is bought, a house gets a new value. Three jobs brought them back to classic until now.

1. **I'm finished with this loan.** They want it to stop looking like a bill without losing the record, or they want a mistake gone.
2. **Where do I stand with this car?** What it's worth, what is owed on it, and the VIN when insurance or a shop asks for it.
3. **Is this property or investment doing what I expected?** The facts on file, the income it brings in and the growth they assumed.

In five seconds the page should answer "what do I have, and what do I owe on it?"

## Finishing with a loan

Paying off a loan and deleting one look similar, but they aren't the same job, so the loan page offers both by name.

- **I paid it off** sets the balance to $0 and keeps everything else. The loan stays on the list as *Paid off*, its payment history stays, a payoff goal reaches 100%, and the car or house is shown as owned outright. Before saving, the dialog shows what changes: amount owed, net worth, goal, linked asset, and the monthly payment that is now free. It doesn't record a payment or move money, and it says so.
- **Remove it permanently** is for a loan that shouldn't be there. It shows what goes away (the loan, its balance history, its effect on net worth and on the linked asset's equity) and asks for the exact name, the same as removing an asset.

**A goal blocks removal.** In the database, deleting a loan also deletes any goal that follows it, without a word. Assets already refuse in that case. Loans now refuse too, in the guarded save itself, so a goal added in another window a second earlier is still safe. This needs migration 211. Classic's delete gets the same answer.

Both dialogs stop if the record changed somewhere else, and both buttons are off for people with view-only access.

## Vehicles

The VIN is a field on the add and edit forms when the type is Vehicle.

- Spaces and dashes are dropped and letters are capitalized, so a pasted VIN works.
- 17 characters is the modern format. It can't contain I, O or Q. Older cars have shorter numbers, which are accepted with a note.
- Modern VINs carry a check digit. If it doesn't add up we say "check for a typo" but still save, because some imported vehicles don't use it.
- The model year is read from the VIN itself. Nothing is sent to an outside service.

The vehicle's page leads with what it's worth next to what's owed, including when more is owed than it's worth, then the loan's payment, rate and payoff date, then the VIN with a copy button.

## Every asset

- **Expected yearly change** is shown on the page with what it means in dollars a year from now.
- **Income from this asset** lists the income streams linked to it. They were only visible in classic.

## Property facts

The estimate now shows everything RentCast returned for the address: type, beds, baths, square feet, lot size, year built, county and last sale. When beds, baths or square feet differ from what the person entered, both are shown, because that difference moves the estimate.

## What other products do

Monarch and YNAB both separate the two jobs. Each has a "close account" choice that keeps the history and steers people to it, and keeps delete for accounts that shouldn't exist. We take the split and the plain naming. We add the part they leave to the person: what the choice does to net worth, goals and the linked asset.

## Left out on purpose

- No VIN lookup service, and no automatic car value. Both would send data to an outside company.
- No payoff schedule or interest calculator. That belongs with debt goals.
- Retirement settings on assets are unchanged.
- The public API can still delete a loan together with its goal. That is a separate change to a published contract.
