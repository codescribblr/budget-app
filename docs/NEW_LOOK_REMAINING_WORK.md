# New interface: remaining work

Updated November 3, 2026. Working backlog for `codex/guided-budget-interface`.

This tracks useful workflows still missing or incomplete in `/new`, rather than a requirement to copy every classic page. Findings come from the interface and source audit at `9e7ec0b`, amended by the product owner's November 2 merchant clarification. Status describes this backlog, not production readiness.

## Product decisions

- Keep the focused pages. Put less frequent management actions in contextual menus or settings.
- Global merchant identity is managed centrally by admins. Users should not maintain local merchant groups or a merchant-to-category rules directory.
- Categorization is personal to the active budget. Recognizing a merchant does not establish what was bought. Replace item 1 from the original audit with trustworthy suggestions and efficient import review. Include both budget-history categorization and the existing AI categorization tool in the first release; AI is a core capability, not deferred research.
- Recurring bills are now [Subscriptions & bills](SUBSCRIPTIONS.md). Income scenario planning remains **intentionally omitted**.
- Reuse production data and APIs where appropriate. Any shared infrastructure changes must keep classic compatible while both interfaces remain available.
- Every new view follows [loading standards](NEW_LOOK_LOADING.md) and [freshness/safe-editing contracts](NEW_LOOK_SYNC_PLAN.md).

## Prioritized backlog

### N01 — Trustworthy categorization during imports

**Status: deployed in `bfcc399` — history and AI import review implemented and validated; measured automatic assignment remains pending.**

Help users spend their review time on uncertain transactions. Use global merchant identity, the active budget's confirmed history, and the existing AI categorizer; automatically assign only sufficiently reliable results from either source. Give AI useful personal context, keep a prominent batch/selected-row action, and make source disagreements reviewable. Offer quick alternatives and splits for mixed-use merchants. No port of the classic Category Rules page.

Detailed design, current-code findings, examples, implementation stages, and acceptance criteria: [Categorization and import review](NEW_LOOK_CATEGORIZATION_PLAN.md).

### N02 — Pending checks and deposits

**Status: deployed in `2a94252` on November 3, 2026.**

Their combined amount already affects Available to save, but `/new` lacks the individual records and add/edit/remove workflow. Show what is outstanding and explain its effect. Design clearing/removal around the actual accounting model before implementation; the current help text and form are not fully aligned. Avoid counting a cleared/imported payment twice.

Implemented at `/new/pending-checks`, reached from Accounts and the home Available to save card. Separate payment/deposit totals, direction labels, filtering, add/edit, and explicit clearing/removal show the effect before saving. Clearing means updating the recorded bank balance first, then removing the temporary adjustment; imports do not clear it automatically. Deposits increase available funds immediately, so the form explains that they are for money already received. This preserves the existing accounting model; these records have no account/envelope link and never change those balances.

Existing revision-checked database writes are now wired into the pending edit/delete routes. Drafts survive live updates, changes are reviewed before saving, and untouched fields retain newer values. Classic payloads remain supported. An uncertain create blocks another submission until the user closes the form and checks the list. No migration is required.

### N03 — Cash account and credit card details

**Status: deployed in `2a94252` on November 3, 2026.**

Balance entry and setup are covered. Add account-specific balance history/audit review, relevant card utilization and optional statement information, and a considered removal workflow. Keep available credit as the daily card input. Statement balances must remain separate from the live debt calculation.

Account names now open `/new/accounts/[id]` or `/new/credit-cards/[id]`. Details show the current recorded balance or calculated card debt, budget inclusion/effect, a quick guarded balance edit, paginated balance-change history, and account-filtered recent transactions. Cards show available credit, limit/utilization, and an optional statement reference. Card history charts available credit as recorded rather than recalculating past debt using today’s limit.

Edit details reuses the safe setup editor. Less frequent removal explains lost history and account links while preserving transactions/envelopes, recommends exclusion for closed accounts, and requires the exact name plus the original record revision. Responsive layouts, both themes, independent load/error states, and bank/card/pending skeletons are included.

N02/N03 validation: 25 focused schema/route/guard tests, TypeScript, production build, and rollback-only test-database checks. Database checks cover adjustment effects, untouched envelopes, stale edits/deletes, account/card audit writes, statement isolation, and unauthorized removal. Browser checks cover mobile/desktop/light/dark, create/edit/clear, balance previews, populated/empty activity, and two-tab conflict review with retained draft and untouched latest values. Disposable pending items were removed after QA. No production data was changed.

#### N03 extension — Carried credit-card debt

Deployed in `2a94252`. `/new/loans?cards=carried` adds an optional card group and includes only explicitly reviewed carried balances in the payoff total. Card details provide the same review: not reviewed (null), no carried balance (zero), or a dated, manually recorded remaining balance from earlier billing cycles. No current-balance or statement-balance fallback is used; imports do not infer or update this amount. Users update it after payments or a statement review.

The full card liability still drives Available to save and net worth and is never counted twice. Existing statement-based goals are unchanged. Migration 152 was applied to test and production; the release workflow backed up production first.

### N04 — Bulk transaction corrections

**Status: deployed in `2f1e96d` on November 3, 2026.**

Transactions → Select transactions → Edit changes the envelope, tags, account/card (including no account), a shared date, money-in/out direction and historical status together. Envelope and tag changes save from the first screen; the rest go through a before-and-after review. See [transaction cleanup](NEW_LOOK_TRANSACTION_CLEANUP.md). Every field defaults to keeping the original details. The review shows each changed field before/after, affected envelope balances and available-to-save changes. Existing split amounts, envelope assignments, tags and recorded bank/card balances are preserved. Records that already match are skipped. Each correction field shows the current values with counts for mixed selections, and the selected transaction details are available inside the dialog. The final review includes both changed values and explicitly marked kept values, including records already matching the correction.

The new corrections endpoint requires the selected record versions and a persistent operation ID. Migration 153 applies the whole correction atomically through the existing guarded transaction command. Any stale/missing record stops the batch; users explicitly load the latest records and review again. An uncertain response can safely retry the identical command. This replaces the planned partial-failure flow with all-or-nothing saves. Classic bulk editing stays compatible. The list API now retains transaction revisions so all existing guarded selection actions also work.

Migration 153 is applied to test and production. The production release completed its database backup and migration before the Vercel deployment. Validation: 28 focused tests, TypeScript, an isolated production build, and rollback-only database checks for input/access/scope validation, before/after impact calculations, receipt replay, stale/missing records, split preservation, atomic rollback after a later-row failure, calendar-date validation, and unchanged recorded balances. Browser checks covered desktop/mobile at 390px, both themes, native date selection, account-only saves, and a two-tab stale selection followed by explicit latest-record review. Test transactions were restored to their original account; no amounts, envelope assignments or dates were changed during browser QA.

### N05 — Envelope and goal housekeeping

**Status: approved for production deployment (November 3, 2026).**

Envelope setup → Organize envelopes opens `/new/budget/organize`. Compact rows support selecting any active envelope (including funded and goal envelopes). Move a selection together to the top/bottom or before/after a searchable named destination, then review and save the order directly on the page. Search retains selections and never omits hidden envelopes from the saved order. The bounded destination picker works with long lists; the saved order is shared across devices and used by the envelopes page. Archive and restore separately review eligibility, balances, monthly targets, and combined plan impact before an all-or-nothing save. Funded/overdrawn envelopes point to money movement; goal links point to the goal. Restoring retains existing targets and history without funding anything.

Permanent removal is contextual to archived envelopes and requires the exact name. It is restricted to zero-balance envelopes with no transactions, funding/audit history, goal links, queued review assignments, or other foreign-key references. This intentionally replaces classic’s destructive cascading behavior. System categories have label/notes editing; accounting flags remain protected and the income buffer links to its dedicated controls.

Goals → Review progress → More goal tools now offers changing the tracked envelope, dedicated account, debt, or investment, and removing only the goal. Tracking changes show current and proposed sources together and explain how existing history counts. A new debt source starts a new baseline; envelope changes show the monthly funding-plan difference; dedicated-account changes show any Available to save reduction. Previous envelope targets remain in place, and previous account inclusion stays unchanged. Removal keeps money, underlying records, payment envelopes and history; an excluded savings account stays excluded. A different tracking *kind* still requires creating a goal with the intended workflow.

Debt-goal setup now asks how users want to manage payment money. Included credit cards recommend tracking payoff without a separate envelope; an optional existing payment envelope is clearly identified as money set aside in addition to the card liability. Loans and excluded cards can also create a payment envelope. The review shows the selected envelope, balance, and monthly target, explains that linking moves no money, and gives next steps appropriate to the selected workflow. The same choices and explanations appear when editing a goal.

Migration 154 adds atomic, revision-checked commands and operation receipts for safe retries, including versions of the old and new tracking sources. Conflicts require explicit latest-detail review with retained choices. Classic endpoints remain compatible. Migration 154 is applied only to test. The organizer follows the shared skeleton standard and is included in the loading preview gallery.

Validation: 52 focused schema/route/goal/order tests, TypeScript, isolated production build, and rollback-only database checks covering whole-batch validation, saved order completeness, stale/missing revisions, deletion replay, financial/history preservation, each tracking-source kind, and unauthorized access. Browser checks cover desktop and 390px layouts, light/dark themes, selection and ordering with 50 envelopes, retained selections through search, stale-order recovery, included-card and loan payment-envelope choices, removal confirmation gating, and explicit stale-goal recovery with retained source choice and recalculated plan effects. Disposable local fixtures were removed after review. The release migration adds guarded commands without changing existing budget records. Deployment uses the main-branch workflow, with a database backup and migration before Vercel.

### N06 — Tag management and reports

**Status: built.** See [Tags in the new interface](NEW_LOOK_TAGS.md).

`/new/tags` leads with what a trip or project cost across every envelope, and lists other spending from the same days that may be missing. It compares tags without counting shared purchases twice, renames, recolors, merges and deletes them, and makes, pauses or fixes automatic rules with a preview of what they match.

Importing and exporting tags as a CSV file stays in classic.

### N07 — Longer-term spending analysis

**Status: built.** See `docs/NEW_LOOK_SPENDING_ANALYSIS.md`.

Reports answers four questions: whether this month is running ahead of usual, what's getting more or less expensive, how often spending goes over plan, and where one envelope's money goes. Each classic chart was kept, rethought or dropped on its own merits, and the design note says why.

Done when users can investigate meaningful changes across time and act from the report, with clear period and data-completeness labels.

### N08 — Global search and quick navigation

**Status: built.**

Search opens from the top bar on every size of screen, or with ⌘K (Ctrl+K on Windows). It finds pages, settings, help articles, quick actions, envelopes, accounts, cards, loans, assets, goals, subscriptions, tags, and transactions in the current budget, and can open another budget. People with view-only access aren't offered anything that adds. A tool that's turned off isn't listed, except that an owner is offered the way to turn it on.

Main menu pages come from `src/components/new-look/navigation.ts` ([how the menu is grouped](NEW_LOOK_NAVIGATION.md)) and settings from the settings page's own list, so both are found as soon as they're added. Anything else goes in `src/components/new-look/search/catalog.ts`. A test fails when a page in `/new` can't be found by search.

### N09 — Notification inbox and detail views

**Status: backlog.**

The bell and preferences are covered. Full inbox, unread/archive views, detail pages, and applicable notification destinations still leave `/new`. Keep administrative notifications directed to admin tools where appropriate.

### N10 — Retirement projections

**Status: built.**

`/new/retirement` answers when someone could retire, whether the money would last, and what would change that most. It works from the budgets that count and the plan saved in classic, and both pages read and write the same plan. [RETIREMENT.md](RETIREMENT.md) has the design, the rules with their sources, and the assumptions. Classic keeps its own calculation, so the two can give different answers for the same plan.

### N11 — Property valuation workflows

**Status: deployed in `2a94252` on November 3, 2026.**

Real-estate details now include address/property attributes, automatic valuation settings, RentCast request usage/limits, dated low/central/high estimates, comparable properties, value-selection previews, and manual values. Selecting a saved estimate uses no provider request. Refreshing explicitly fetches and updates the recorded value using the saved preference; monthly automatic updates retain existing behavior. Turning tracking off allows a manually maintained value. Integration settings remain at `/new/settings/integrations`.

Migration 152 expands guarded property settings, reserves request quota atomically, and commits the estimate, recorded value, and audit entry together. A provider response cannot overwrite a newer edit. Selecting an estimate checks both the asset revision and the reviewed estimate ID. Classic requests remain compatible. Migration 152 and the property workflow were deployed in `2a94252`; the production backup and migration completed before the application release.

N03 extension/N11 validation: 33 focused tests, TypeScript, an isolated production build, and rollback-only database checks covering stale writes, permissions, audit entries, and unchanged spendable balances. Browser checks exercised saving property details, selecting a saved estimate, viewing comparables, and reviewing carried debt on a narrow phone layout. A clearly labeled sample property uses synthetic estimates/comparables; no live RentCast request was made. Mobile property settings and the summary were subsequently verified at 390px in both themes without horizontal overflow.

Property detail follow-up: removed the stale specialized-settings fallback. Existing property/RentCast and retirement/forecast controls remain in the new interface. Asset removal now lives under “Manage this asset,” previews the current net worth decrease, requires the exact name and original revision, preserves loans/income/transactions/envelopes, and blocks assets used by a goal. The non-actionable property goal card is replaced with property value, linked loans/equity when available, and net worth/loan links. Goal cards appear only for linked goals or an available goal-creation workflow. Vehicle VINs, loan payoff and loan removal are in the new interface too; see [loans, vehicles and property](NEW_LOOK_LOANS_AND_VEHICLES.md).

Follow-up validation: 18 focused tests, TypeScript, isolated production build, and rollback-only removal checks for stale revisions, goal dependencies, history cleanup, unchanged spendable money, and retained mortgage balances. Desktop and 390px layouts, light/dark property settings, and the removal confirmation were inspected. No preview asset was deleted.

### N12 — First-time setup and help

**Status: backlog; required before making the new interface the default.**

The shared first-login wizard still runs, but parts of setup and help use classic concepts/routes. Rework onboarding, budget/buffer setup guidance, and contextual help around the new workflow. New users should understand balances versus imported transactions versus envelope funding.

## Small routing fixes

- [x] Transaction duplicate cleanup opens `/new/transactions/duplicates`; the classic-to-new switch also maps to this route. See [transaction cleanup](NEW_LOOK_TRANSACTION_CLEANUP.md).
- [x] Payday’s empty state opens `/new/budget/manage?edit=new`.
- [x] Audited new-interface fallback links and shared workflows on November 3, 2026 (deployed in `2a94252`). Envelope activity now has one link to its new detail page; payday recovery points to new envelope activity; funding-priority text reflects new allocation support. Goal-envelope management points to new goals. Genuine classic-only tools are collapsed, labeled by action, and linked to the actual destination: goal deletion on the goal list, category ordering/system/deletion, tag/retirement reports, and remaining transaction bulk edits. The nonexistent classic amortization claim and redundant sidebar/settings/import guidance were removed. Keep rechecking these destinations as remaining features are built. Validation: 75 focused existing tests, TypeScript, and the production build pass; browser navigation confirms duplicate cleanup and envelope details remain in the new interface. Loading headings were updated to match the shortened copy.

## Deliberately outside the immediate backlog

- **Recurring bills:** see [Subscriptions & bills](SUBSCRIPTIONS.md).
- **Income scenarios:** omitted by product decision.
- **User-managed merchant grouping/category-rule directory:** not the intended product direction.
- **AI assistant:** classic-only; lower priority than completing core budget workflows. The AI categorization tool is separate from the chat assistant and is included in N01's first review release.
- **Legacy dashboard layout and every legacy chart/shortcut:** no requirement for exact parity. Preserve useful outcomes, not unnecessary controls.

## How to work through this list

Keep the N01–N12 identifiers stable. For each item, record the design decision, implementation scope, validation, and release commit here or in a linked feature plan. Use statuses: backlog → design → implementation → local review → deployed. Do not mark an item complete merely because a route exists. Reorder priorities as usage feedback changes them.

For N01, test the new review with representative imports and a configured AI provider, then deploy migration 151 before the interface. Collect explicit review outcomes before enabling automatic Ready promotion. See the detailed plan for completed work, validation, and remaining calibration.
