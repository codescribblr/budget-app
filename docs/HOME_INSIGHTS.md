# What stands out, goals on Home, and removing chats

This covers the two cards on [Home](HOME.md) that point at something to decide, and how a chat is removed from the Assistant.

## Who it's for

Someone who opens Jarback a few times a week, mostly on a phone. Home already tells them what's available, what's left in each envelope, and the one next chore. What it can't tell them from balances alone:

1. Am I going faster than I normally do?
2. Did something I pay for change?
3. Does my budget still match how I live?
4. Will I make my goal?

**In 5 seconds they should know** what's different, by how much, and where to tap.

**How other apps do it.** Monarch and Copilot compare this month with the same point in earlier months, which is easier to act on than a monthly total. We do too. We left out their charts, because longer trends belong in Reports.

## What stands out

Up to three short observations, each with one link to the place where it can be acted on. The rules are in [`home-insights.ts`](../src/lib/home-insights.ts).

**No AI is used.** Every figure is arithmetic on the person's own transactions, and the sentences are fixed. That means a number can't be made up, nothing counts against an AI allowance, and nobody has to press Refresh.

| It says | When | The link |
| --- | --- | --- |
| **Dining out is running high** | From the 8th on. An envelope bought from often is at least $50 and 30% above its usual amount for this day of the month. One with only a few bills has to pass its usual whole month by that much, because a bill can just come early. | Its purchases this month |
| **Netflix went up $2.00** | A subscription or bill changed price, was much higher than usual, or is new. These are the same rules as [Subscriptions & bills](SUBSCRIPTIONS.md), but only for a merchant that reads as one, or that someone confirmed. A pricier dinner at a regular place isn’t a price increase. | That charge |
| **You spent about $540 more in December** | Through the 10th. Last month was at least $100 and 10% above or below the two months before it. | Last month's report |
| **Groceries keeps going over its budget** | It went over in each of the last three months, by at least $20 and 10% on average. | Its budget, ready to edit |
| **Clothing has built up $340** | It holds at least $100 and three months of its budget, and has used half its budget or less lately. | Move money |

They're listed in that order, with one changed charge at most before the budget ones. Any others, and brand-new charges, come after. An envelope only gets one.

**"Usual" is the middle of the last three full months,** after refunds. A month counts as full when its purchases run from the first week into the last. Without three full months there's nothing fair to compare with, so only subscription changes can show.

**It doesn't repeat the rest of Home.** An envelope below zero is already in the status and the envelope list, so "running high" skips it. Goals, yearly costs and reserves are skipped because their spending is meant to come in lumps.

**It won't say someone spent less when it can't be sure.** "You spent less" and "has built up" stay quiet while transactions are waiting for review.

**Hide** puts one away until next month, or for good when it's about one charge. That's remembered in the browser, per budget. It replaces the thumbs up and down, which saved an answer but changed nothing.

### Who sees what

| | |
| --- | --- |
| Everyone, with or without Premium or AI | Spending and budget observations |
| Premium with Subscriptions & bills on | Subscription and bill changes too |
| View only | The same observations. Links open the envelope to read, not to edit. |
| Nothing stands out, or not enough history | No card at all |

AI comes in one step later: the Assistant offers the top observation as a starter question.

## Goals

Shown with Premium and Goals turned on, when there's at least one goal in progress. It's the last card, because goals aren't what people open their budget to check. The rules are in [`home-goals.ts`](../src/lib/home-goals.ts).

Up to three goals that need a look, in this order:

1. **Past its date**, with what's left to go.
2. **Falling behind:** the planned monthly amount won't reach the target by its date. It says what the goal needs each month next to what's planned.
3. **Due within 60 days**, even when it's on track.

If none do, it shows the one due next, so there's always a bit of progress to see. The rest are counted in one line. Paused and reached goals aren't listed. Opening one goes straight to that goal.

There's no overall progress bar. Adding a debt payoff to a vacation fund gives a percentage that doesn't mean anything.

## Removing a chat

**It's called Remove, not Delete.** The chat leaves the list and can't be opened again, but Jarback keeps a stored copy (`is_archived`). The confirmation says so. It's gone for real when the budget or the login is deleted.

**Saved reports and their review schedules stay.** Someone saved those on purpose, and a report reads live numbers, not the chat. The confirmation counts them. A report whose chat was removed offers **Ask about this report** instead of a dead link, which starts a new chat about it.

Chats are private to each person, so someone with view-only access can remove their own.

## Starter questions

The Assistant offers three, picked from the person's budget in [`starter-questions.ts`](../src/lib/ai/starter-questions.ts):

1. The top observation, if there is one: "Why is Dining out running high?"
2. What their budget points to: covering an envelope that's over, planning a payoff for a carried card balance, or funding a new month.
3. Setting up a weekly review, until they have one.

The general ones fill in the rest. Tapping one only writes the question, so it can be changed before it uses a message. This replaces classic's suggestions, which load the whole budget on the server and describe classic's pages.
