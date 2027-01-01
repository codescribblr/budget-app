# Jarback admin reports

Open **Admin → Reports** in the budget switcher. Reports and user details require a current admin login. The overview, CSV, and database reporting functions return aggregate data. The Users directory is separate and shows individual login details. Avoid sharing exports from small groups because totals can identify a person.

## Before the first ad

1. On Overview, turn on signup emails for the verified admin login that should receive them. Check that the setting survives a refresh and there is no mail configuration warning.
2. In Acquisition, build one link per channel or ad variant and save the code with your ad notes. See [Campaign visits](CAMPAIGN_VISITS.md) for accepted tags. Visit counts start with the new tracker. Existing accounts still appear in signups, setup and current plan totals.
3. Compare visits, opened signup forms, confirmed accounts and current Premium subscriptions. Check the sample counts first. A campaign with a single conversion can look unusually strong. Cost and actual collections belong in the ad platform and Stripe.

## Reading the reports

- **Scope.** The selected UTC days include today through the displayed time. The previous period is an equal duration ending at the start of this one. Current admins are excluded by default. Anonymous visits and feedback cannot be filtered reliably. Deleted users drop out of growth totals. The separate Usage details page uses local dates and offers a different audience selector.
- **Acquisition.** All signups count account creation, including invitations and unverified signups. A tracked visit counts once for 30 minutes. Attribution requires opening signup and verifying a new account in the same browser during the visit. The signup method comes from account metadata. Setup counts completed guided or legacy setup records. A user can skip setup. Outcomes reflect what is known now, so older groups have had more time to convert.
- **Engagement.** Page opens, returning to a page, taps, field use or a successful named tool request count toward activity. Each person counts once per period, even across devices or budgets. Multiple days means at least two UTC dates. The recorded screen width determines phone or desktop. A tool can make several requests. [Usage coverage](USAGE_TRACKING.md) depends on browser reports. Dates before recording are blank for daily activity. For each signup week, only signups since tracking began with 14 or 60 full days of follow-up qualify for the respective return rates. The windows start 7 or 30 days after signup and end just before day 14 or 60.
- **Subscriptions.** Premium means an active personal Premium subscription with a Stripe subscription ID. Trials, past-due plans, grants and shared access are separate. The monthly estimate uses the latest stored price per currency and annual price divided by 12. Plans without usable pricing are flagged. No invoices, refunds, discounts or taxes are reconciled. Changes begin at migration 209. A return to active status counts as an activation even after a temporary payment issue.
- **Reliability.** Write failures use recorded unsuccessful write requests over all recorded write attempts. Successful reads have no corresponding tracker event. Loads show counts only. Look at people affected, recency, phone share, and recent releases, then check the relevant feedback and server logs. Browser errors and rejected requests can have several causes.
- **Export.** CSV includes all report sections with UTC boundaries, admin scope, group, metric and numeric value. Daily counts can be added for signups. Adding daily active counts double-counts people who return. An unavailable section disables the full export. A failed refresh leaves the last successful timestamp visible.

## Signup email operations

Migration 206 queues one row per new authentication record after enrollment. Returning users do not trigger alerts. The recipient is tied to the enrolled login and must still be a verified, unblocked admin. A signed-in admin cannot replace a different recipient. There is no historical mail run. The email includes signup time and a link to the protected detail page.

The production Node worker checks every minute. Authentication callbacks and the scheduled job also check for due mail. Workers reserve rows before sending, reuse a provider idempotency key for retries, and stop after 23 hours of uncertainty. Overview counts accepted, pending, in-progress, and overdue messages across all dates and audiences. Acceptance confirms the provider took the message. Check the delivery log for inbox delivery, bounces or uncertain messages before any manual recovery.

Use the production app URL and Supabase project, scheduled jobs, cron authentication, service role, verified sender and outbound Resend credentials described in [deployment](CLOUD_PANEL_DEPLOYMENT.md). Staging and builds cannot send signup alerts.

## Checks

The runtime workflow runs the five isolated PostgreSQL scripts for signup mail, campaign visits, growth, reliability and the user directory. Run each against its own empty disposable database. The restore rehearsal also checks the new tables and the signup trigger. Never use real signups or real mail credentials for these checks.
