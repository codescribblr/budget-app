"use client";
import { usePathname } from "next/navigation";
import { Fragment, type ReactNode } from "react";
import { HomeSkeleton, SkeletonLine } from "./home-skeleton";
import {
  SkeletonRegion,
  SkeletonRows,
  SkeletonFields,
  SkeletonSummary,
  SkeletonToolbar,
  SkeletonChart,
  SkeletonTable,
  GoalCardsSkeleton,
} from "./skeleton-sections";
import { InboxRowsSkeleton, MessageSkeleton } from "./notifications/skeleton";
import { ChooseSkeleton, MovedSkeleton } from "./budgets/move/skeleton";
import { HelpSkeleton } from "./help/skeleton";
import { readView, reportTabs } from "./reports/navigation";
import { EnvelopeSkeleton, PlanSkeleton, SpendingSkeleton, TrendsSkeleton } from "./reports/skeletons";
import { settingsSections } from "./settings/catalog";
import {
  SubscriptionAlertsSkeleton,
  SubscriptionDetailSkeleton,
  SubscriptionMessageSkeleton,
  SubscriptionsSkeleton,
} from "./subscriptions/skeleton";
import { Back } from "./tags/parts";
import { CompareTagsSkeleton, TagDetailSkeleton, TagRulesSkeleton, TagsSkeleton } from "./tags/skeleton";

export type SkeletonView =
  | "notifications"
  | "notification-detail"
  | "envelopes"
  | "envelope-detail"
  | "envelope-setup"
  | "envelope-organize"
  | "accounts"
  | "cash-detail"
  | "card-detail"
  | "pending-checks"
  | "account-setup"
  | "duplicates"
  | "transactions"
  | "subscriptions"
  | "subscription-detail"
  | "subscription-alerts"
  | "subscription-message"
  | "tags"
  | "tag-detail"
  | "tag-comparison"
  | "tag-rules"
  | "imports"
  | "import-review"
  | "import-mapping"
  | "import-history"
  | "income"
  | "payday"
  | "goals"
  | "loans"
  | "investments"
  | "holding-detail"
  | "assistant"
  | "assistant-report"
  | "reports"
  | "past-report"
  | "trends-report"
  | "plan-report"
  | "envelope-report"
  | "net-worth"
  | "retirement"
  | "move-accounts"
  | "account-move"
  | "help"
  | "help-article"
  | "help-contact"
  | "settings";
const reportHeading: [string, string, string] = [
  "Reports · understand your budget",
  "See what deserves your attention",
  "Follow the money, notice what changed, and make a plan that fits real life.",
];
const headings: Record<SkeletonView, [string, string, string]> = {
  notifications: ["All budgets", "Notifications", "Review alerts and reminders from all your budgets."],
  "notification-detail": ["", "Notification", ""],
  assistant: ["Your budget", "Budget assistant", ""],
  "assistant-report": ["Private report", "Saved report", ""],
  envelopes: ["", "Envelopes", ""],
  "envelope-organize": [
    "Envelopes · organize",
    "Organize envelopes",
    "Put everyday envelopes first. Select a few to move together or archive the ones you no longer use.",
  ],
  "envelope-detail": ["Your envelope", "Envelope details", ""],
  "envelope-setup": [
    "Envelopes · setup",
    "Give each envelope a clear purpose",
    "Choose what you’re setting money aside for, shape the funding plan, and retire envelopes you no longer use.",
  ],
  accounts: [
    "Accounts · keep balances current",
    "One balance pass. All your accounts.",
    "Check your bank balances, then copy the available credit shown for each card. We’ll calculate what’s owed. Import transactions separately to update spending in your envelopes.",
  ],
  "cash-detail": [
    "Your account",
    "Account details",
    "Know what’s here, keep the balance current, and review its history.",
  ],
  "card-detail": [
    "Your credit card",
    "Credit card details",
    "Keep what you owe clear, review changes, and find the purchases behind them.",
  ],
  "pending-checks": [
    "Accounts · between balances",
    "Pending checks & deposits",
    "Keep track of money that isn’t reflected in your recorded bank balances yet.",
  ],
  "account-setup": [
    "Accounts · setup",
    "Choose what belongs in your budget",
    "Add your bank accounts and cards, keep their details current, and decide which balances count toward available to save.",
  ],
  duplicates: ["Transactions", "Find duplicates", "See what may be in your budget more than once, and keep one of each."],
  transactions: [
    "Your spending history",
    "Transactions",
    "Find a purchase, see where it belongs, and make the details right.",
  ],
  subscriptions: [
    "Found for you",
    "Subscriptions & bills",
    "We find these in your transactions, so there’s nothing to set up or keep up with.",
  ],
  "subscription-detail": ["Subscriptions & bills", "Details", ""],
  "subscription-alerts": [
    "Just for you",
    "Alerts",
    "Everyone in this budget picks their own. You’ll get one message a day at most, however many things there are.",
  ],
  "subscription-message": ["Just for you", "Choose what you hear about", ""],
  tags: ["What it was for", "Tags", "See what a trip, project or event really cost, no matter which envelopes paid for it."],
  "tag-detail": ["Tag", "Details", ""],
  "tag-comparison": ["Tags", "Compare tags", "Put two to four next to each other, like this year’s trip and last year’s."],
  "tag-rules": ["Tags", "Automatic tagging", "When you add or import a transaction without picking a tag, these rules pick for you."],
  imports: [
    "Import & review",
    "Import transactions",
    "Review each batch before adding transactions to your budget.",
  ],
  "import-review": ["Import & review", "Review transactions", ""],
  "import-mapping": ["Import & review", "Map CSV Columns", ""],
  "import-history": ["Import & review", "Bring over your history", "Add past transactions from another budgeting app, with their categories. They show up in your reports and never change what’s in an envelope."],
  income: [
    "Income planning",
    "Know what you can plan with",
    "Bring your income sources together into a monthly estimate. Use it to set funding targets you can sustain.",
  ],
  payday: [
    "When you get paid",
    "Give this paycheck a job",
    "Allocate money already reflected in your account balances. Your monthly plan guides the choices; you decide what gets funded now.",
  ],
  goals: [
    "Goals & buffer",
    "Make room for what’s next",
    "Build breathing room and make steady progress toward the things that matter to you.",
  ],
  loans: [
    "Accounts · loans",
    "A clear view of what you owe",
    "Keep debt balances current, see your progress, and connect payments to your budget.",
  ],
  investments: [
    "Accounts · investments & assets",
    "Give your future a place to grow",
    "Track investments and other assets separately from the cash you use for everyday budgeting.",
  ],
  "holding-detail": ["Your accounts", "Account details", ""],
  retirement: [
    "Looking ahead",
    "Retirement",
    "When you could stop working, whether your money would last, and what would change that.",
  ],
  reports: reportHeading,
  "past-report": reportHeading,
  "trends-report": reportHeading,
  "plan-report": reportHeading,
  "envelope-report": reportHeading,
  "net-worth": [
    "Reports · the bigger picture",
    "Your net worth",
    "Step back from the monthly budget. See what you’ve built and what you still owe.",
  ],
  "move-accounts": ["Settings · your login", "Move accounts", "Pick what belongs in another budget. It moves with its whole history, so nothing gets counted twice."],
  "account-move": ["Settings · your login", "A move", ""],
  help: ["", "Help", ""],
  "help-article": ["", "Help", ""],
  "help-contact": ["", "Send us a message", ""],
  settings: [
    "Your workspace",
    "A budget that fits you",
    "Manage your budget tools, connections, and login.",
  ],
};
export function skeletonViewForPath(path: string): SkeletonView {
  const [pathname, query] = path.split("?");
  const [, , area, detail, deeper] = pathname.split("/");
  if (detail === "duplicates" && (area === "transactions" || area === "settings")) return "duplicates";
  if (path.startsWith("/new/settings/account/move")) return path.split("/")[5] ? "account-move" : "move-accounts";
  if (area === "notifications") return detail ? "notification-detail" : "notifications";
  if (area === "help") return detail === "contact" ? "help-contact" : detail ? "help-article" : "help";
  if (area === "assistant") return detail === "reports" ? "assistant-report" : "assistant";
  if (area === "plan") return "envelopes";
  if (area === "budget")
    return detail === "organize"
      ? "envelope-organize"
      : detail === "manage"
        ? "envelope-setup"
        : detail
          ? "envelope-detail"
          : "envelopes";
  if (area === "accounts")
    return detail === "manage"
      ? "account-setup"
      : detail
        ? "cash-detail"
        : "accounts";
  if (area === "credit-cards") return "card-detail";
  if (area === "subscriptions")
    return detail === "alerts"
      ? deeper
        ? "subscription-message"
        : "subscription-alerts"
      : detail
        ? "subscription-detail"
        : "subscriptions";
  if (area === "tags") return detail === "compare" ? "tag-comparison" : detail === "rules" ? "tag-rules" : detail ? "tag-detail" : "tags";
  if (area === "imports")
    return detail === "map-columns"
      ? "import-mapping"
      : detail === "history"
      ? "import-history"
      : detail
        ? "import-review"
        : "imports";
  if (area === "reports")
    return detail === "net-worth" ? "net-worth" : reportSkeleton(new URLSearchParams(query));
  if (area === "loans" || area === "investments")
    return detail ? "holding-detail" : area;
  return area && area in headings ? (area as SkeletonView) : "envelopes";
}
function reportSkeleton(query: URLSearchParams): SkeletonView {
  const view = readView(query.get("view"));
  return view === "spending" ? "reports" : `${view}-report`;
}
function Panel({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="nl-panel nl-skeleton-panel">
      {title && <h2>{title}</h2>}
      {children}
    </section>
  );
}
function Hero({ label, split = false }: { label: string; split?: boolean }) {
  return (
    <section
      className={`nl-panel nl-skeleton-hero ${split ? "nl-skeleton-split" : ""}`}
    >
      <div className="nl-skeleton-copy">
        <p className="nl-eyebrow">{label}</p>
        <SkeletonLine width={210} height={42} />
        <SkeletonLine width="min(380px, 90%)" />
        <SkeletonLine width={130} height={32} />
      </div>
      {split && <SkeletonFields count={2} />}
    </section>
  );
}
function SettingsContent({ section = "" }: { section?: string }) {
  if (section === "subscription")
    return (
      <>
        <Hero label="Your plan" />
        <div className="nl-skeleton-split">
          <Panel title="Free">
            <SkeletonRows count={3} />
          </Panel>
          <Panel title="Premium">
            <SkeletonRows count={4} />
          </Panel>
        </div>
      </>
    );
  if (["notifications", "features", "dashboard"].includes(section))
    return (
      <Panel>
        <SkeletonToolbar />
        <SkeletonRows kind="toggles" count={5} label="Loading preferences" />
      </Panel>
    );
  if (["profile", "account", "password", "integrations"].includes(section))
    return (
      <Panel>
        <SkeletonFields count={section === "profile" ? 1 : 2} />
      </Panel>
    );
  if (!section)
    return (
      <>
        <SkeletonToolbar />
        <div className="nl-skeleton-split">
          {[0, 1, 2, 3].map((n) => (
            <Panel key={n}>
              <SkeletonRows count={2} />
            </Panel>
          ))}
        </div>
      </>
    );
  return (
    <Panel>
      <SkeletonToolbar />
      <SkeletonRows
        count={section === "import-templates" ? 3 : 4}
        label="Loading settings records"
      />
    </Panel>
  );
}
function ViewContent({
  view,
  settingsSection,
}: {
  view: SkeletonView;
  settingsSection?: string;
}) {
  switch (view) {
    case "notifications":
      return <><SkeletonToolbar /><div className="nl-list"><InboxRowsSkeleton /></div></>;
    case "notification-detail":
      return <div className="nl-inbox nl-open-message"><SkeletonLine width={160} height={20} /><MessageSkeleton /></div>;
    case "assistant":
      return <div className="ba-space"><aside className="ba-shelf"><h2>Your workspace</h2><SkeletonRows count={4} label="Loading your workspace"/></aside><div className="ba-stream"><SkeletonRows count={3} label="Loading assistant"/></div></div>;
    case "assistant-report":
      return <><SkeletonToolbar/><SkeletonSummary labels={["Money in","Money out","Net flow"]}/><SkeletonChart title="Report chart"/></>;
    case "envelopes":
      return (
        <div className="nl-planner">
          <div className="summary">
            {["Monthly budget", "Projected income", "Left to budget"].map(label =>
              <div key={label} className="stat"><div>{label}</div><SkeletonLine width="75%" height={24} /></div>
            )}
            <div className="ratio"><SkeletonLine height={8}/></div>
          </div>
          <div className="workspace">
            <div className="panel list">
              <div className="tools"><SkeletonLine width="50%" height={32}/><SkeletonLine width="35%" height={32}/></div>
              <div className="grid grid-head"><span>Envelope</span><span>Monthly budget</span><span>Avg.</span><span>Available</span><span>Suggestion</span></div>
              {Array.from({length:8},(_,i)=>
                <div key={i} className="grid row">
                  <span className="title-cell"><SkeletonLine width="74%" height={20}/></span>
                  <span className="currency"><SkeletonLine height={18}/></span>
                  <span className="spent"><SkeletonLine width="80%"/></span>
                  <span className="available"><SkeletonLine width="90%"/></span>
                  <span className="suggestion"><SkeletonLine width="80%"/></span>
                </div>)}
            </div>
            <div className="panel plan-placeholder">
              <SkeletonLine width="70%" height={24}/>
              <SkeletonToolbar/>
              <SkeletonLine height={84}/>
              <SkeletonChart title="Spending history"/>
            </div>
          </div>
        </div>
      );
    case "accounts":
      return (
        <>
          <SkeletonSummary
            labels={["Recorded cash", "Credit cards owed", "Available to save"]}
          />
          <section className="nl-balance-section">
            <h2>Bank & cash accounts</h2>
            <SkeletonTable
              icons
              columns={[
                "Account",
                "Included in totals",
                "Recorded balance",
                "Balance now",
              ]}
              count={3}
            />
          </section>
          <section className="nl-balance-section">
            <h2>Credit cards</h2>
            <SkeletonTable
              icons
              columns={[
                "Card",
                "Credit limit",
                "Calculated owed",
                "Available credit now",
              ]}
              count={2}
            />
          </section>
        </>
      );
    case "cash-detail":
    case "card-detail":
      return (
        <div className="nl-cash-detail-grid">
          <div className="nl-cash-main">
            <section className="nl-panel nl-cash-hero">
              <div className="nl-cash-hero-top">
                <SkeletonLine width={48} height={48} />
                <SkeletonLine width={132} height={24} />
              </div>
              <p className="nl-eyebrow">
                {view === "card-detail"
                  ? "Calculated amount owed"
                  : "Recorded balance"}
              </p>
              <div className="nl-cash-amount">
                <SkeletonLine width={220} height={58} />
              </div>
              <SkeletonLine width="90%" height={18} />
              <div style={{ marginTop: 18 }}>
                <SkeletonLine
                  width={view === "card-detail" ? 220 : 170}
                  height={40}
                />
              </div>
              {view === "card-detail" && (
                <div className="nl-cash-credit">
                  {["Available credit", "Credit limit"].map((label) => (
                    <div key={label}>
                      <span>{label}</span>
                      <SkeletonLine width={120} height={24} />
                    </div>
                  ))}
                  <div className="nl-credit-track">
                    <SkeletonLine width="100%" height={7} />
                  </div>
                  <p>
                    <SkeletonLine width="60%" height={16} />
                  </p>
                </div>
              )}
            </section>
            <Panel title="Your alerts">
              <div className="flex items-center justify-between">
                <SkeletonLine width="44%" /><SkeletonLine width={32} height={18} />
              </div>
              <SkeletonLine width="78%" />
            </Panel>
            <Panel title="Account activity">
              <SkeletonToolbar />
              <SkeletonChart />
              <SkeletonRows kind="activity" count={4} />
            </Panel>
          </div>
          <aside className="nl-cash-aside">
            <Panel title="In your budget">
              <SkeletonRows count={2} />
            </Panel>
            {view === "card-detail" && (
              <Panel title="Last statement">
                <SkeletonLine width={120} height={26} />
                <SkeletonLine width="80%" />
              </Panel>
            )}
            {view === "card-detail" && (
              <Panel title="Carried balance to repay">
                <SkeletonRows count={2} />
              </Panel>
            )}
            <Panel title="Keep this account current">
              <SkeletonRows count={3} />
            </Panel>
          </aside>
        </div>
      );
    case "pending-checks":
      return (
        <>
          <div className="nl-pending-intro nl-panel">
            How pending money affects your budget
          </div>
          <SkeletonSummary
            labels={[
              "Payments not yet in balances",
              "Deposits not yet in balances",
              "Available to save",
            ]}
          />
          <SkeletonToolbar />
          <SkeletonRows kind="activity" count={4} />
        </>
      );
    case "envelope-organize":
      return (
        <>
          <SkeletonToolbar />
          <SkeletonToolbar />
          <div className="nl-order-loading">
            <SkeletonRows
              kind="activity"
              count={7}
              label="Loading envelope organization"
            />
          </div>
        </>
      );
    case "account-setup":
    case "envelope-setup":
      return (
        <>
          <SkeletonToolbar />
          <Panel>
            <SkeletonRows kind={view === "account-setup" ? "accounts" : "list"} count={5} />
          </Panel>
        </>
      );
    case "duplicates":
      return (
        <section className="nl-panel nl-dupe-panel">
          <h2>Likely duplicates</h2>
          <SkeletonRows kind="transactions" count={3} label="Scanning for duplicate transactions" />
        </section>
      );
    case "transactions":
      return (
        <>
          <SkeletonToolbar />
          <SkeletonSummary labels={["Spent", "Income", "Transactions"]} />
          <Panel>
            <SkeletonToolbar />
            <SkeletonRows kind="transactions" count={6} />
          </Panel>
        </>
      );
    case "subscriptions":
      return <SubscriptionsSkeleton />;
    case "subscription-detail":
      return <SubscriptionDetailSkeleton />;
    case "subscription-alerts":
      return <SubscriptionAlertsSkeleton />;
    case "subscription-message":
      return <SubscriptionMessageSkeleton />;
    case "tags":
      return <TagsSkeleton />;
    case "tag-detail":
      return <TagDetailSkeleton />;
    case "tag-comparison":
      return <CompareTagsSkeleton />;
    case "tag-rules":
      return <TagRulesSkeleton />;
    case "imports":
      return (
        <>
          <div className="nl-tabs nl-import-tabs">
            <span>Upload</span>
            <span>Queued imports</span>
          </div>
          <SkeletonRows count={3} label="Loading queued imports" />
        </>
      );
    case "import-review":
      return (
        <>
          <div className="nl-category-intro">
            <div>
              <h2>A place for every purchase</h2>
              <p>
                Check the envelopes below. Suggestions are included, and you can
                confirm them together when importing.
              </p>
            </div>
          </div>
          <div className="nl-import-duplicate-status"><SkeletonLine width="10em" /></div>
          <SkeletonToolbar />
          <SkeletonRows kind="transactions" count={6} />
          <SkeletonLine width="100%" height={72} />
        </>
      );
    case "import-history":
      return (
        <div className="nl-history">
          <Panel title="Choose your files"><SkeletonFields count={1} /><SkeletonRows count={3} /></Panel>
          <Panel title="Earlier imports"><SkeletonRows count={1} /></Panel>
        </div>
      );
    case "import-mapping":
      return (
        <>
          <Panel title="File details">
            <SkeletonFields count={2} />
          </Panel>
          <Panel title="Match your columns">
            <SkeletonRows kind="balances" count={5} />
          </Panel>
        </>
      );
    case "income":
      return (
        <>
          <Hero label="Estimated monthly net income" split />
          <div className="nl-two-column">
            <Panel title="Income sources">
              <SkeletonRows count={3} />
            </Panel>
            <Panel title="Your monthly plan">
              <SkeletonRows count={3} />
            </Panel>
          </div>
        </>
      );
    case "payday":
      return (
        <>
          <div className="nl-two-column">
            <Panel title="1. Choose how much to allocate">
              <div className="nl-monthly-funding-summary">
                <div className="nl-monthly-funding-total">
                  <span>Still to fund this month</span>
                  <SkeletonLine width={110} height={28} />
                </div>
                <SkeletonLine width="85%" />
                <SkeletonLine width="70%" />
              </div>
              <SkeletonFields count={1} />
              <SkeletonLine width="85%" />
            </Panel>
            <Panel title="Your funding picture">
              <SkeletonRows count={3} />
            </Panel>
          </div>
          <div className="nl-section-title" style={{ marginTop: 28 }}>
            <h2>2. Choose what to fund</h2>
          </div>
          <SkeletonTable
            columns={[
              "Envelope",
              "Monthly plan",
              "Already funded",
              "Remaining to fund",
              "Fund now",
            ]}
          />
        </>
      );
    case "goals":
      return (
        <div className="nl-two-column">
          <div>
            <SkeletonToolbar />
            <GoalCardsSkeleton />
          </div>
          <Panel title="Income buffer">
            <SkeletonFields count={2} />
          </Panel>
        </div>
      );
    case "loans":
    case "investments":
      return (
        <>
          <Hero
            label={view === "loans" ? "Recorded debt" : "Recorded value"}
            split
          />
          <SkeletonToolbar />
          <Panel>
            <SkeletonRows kind="accounts" count={4} />
          </Panel>
        </>
      );
    case "holding-detail":
    case "envelope-detail":
      return (
        <>
          <Hero
            label={
              view === "envelope-detail" ? "Money left" : "Recorded balance"
            }
            split
          />
          <div className="nl-two-column">
            <Panel title="Activity">
              <SkeletonRows kind="activity" count={5} />
            </Panel>
            <Panel
              title={
                view === "envelope-detail"
                  ? "Your funding plan"
                  : "Account details"
              }
            >
              <SkeletonRows count={3} />
            </Panel>
          </div>
        </>
      );
    case "reports":
      return <SpendingSkeleton />;
    case "past-report":
      return <SpendingSkeleton pace={false} />;
    case "trends-report":
      return <TrendsSkeleton />;
    case "plan-report":
      return <PlanSkeleton />;
    case "envelope-report":
      return <EnvelopeSkeleton />;
    case "retirement":
      return (
        <div className="nl-retirement">
          <section className="nl-retire-answer">
            <div className="nl-retire-range">
              <p className="nl-eyebrow">You could retire</p>
              <SkeletonLine width="70%" height={42} />
              <SkeletonLine width="95%" />
            </div>
            <div className="nl-retire-standing">
              <p className="nl-eyebrow">Your plan</p>
              <SkeletonLine width={130} height={26} />
              <SkeletonLine width="90%" />
              <SkeletonLine width="60%" />
            </div>
          </section>
          <section className="nl-panel nl-skeleton-copy">
            <h2>What you’d have to live on</h2>
            {["What you’d own", "What a month would cost", "What would pay for it"].map((label) => (
              <Fragment key={label}>
                <h3>{label}</h3>
                {[0, 1, 2].map((row) => <SkeletonLine key={row} height={24} />)}
              </Fragment>
            ))}
          </section>
          <section className="nl-panel nl-retire-controls">
            <h2>Try a change</h2>
            {["Retire at", "Living costs a month then", "Save each month until then", "Start Social Security at"].map((label) => (
              <div className="nl-retire-control" key={label}>
                <div className="nl-retire-control-top"><span>{label}</span><SkeletonLine width={64} height={24} /></div>
                <SkeletonLine height={8} />
                <SkeletonLine width="75%" height={10} />
              </div>
            ))}
          </section>
          <section className="nl-panel nl-retire-years">
            <h2>Year by year</h2>
            {["Where the money for each month comes from", "What you’d own"].map((label) => (
              <Fragment key={label}>
                <h3>{label}</h3>
                <div className="nl-retire-plot"><SkeletonLine width="100%" height="100%" /></div>
              </Fragment>
            ))}
          </section>
          <section className="nl-panel nl-skeleton-copy">
            <h2>What happens along the way</h2>
            {[0, 1, 2, 3].map((row) => <SkeletonLine key={row} height={34} />)}
          </section>
          <section className="nl-retire-levers">
            <h2>What would change your answer most</h2>
            <div>
              {["Things you can do", "Things you can’t control"].map((label) => (
                <section className="nl-panel nl-skeleton-copy" key={label}>
                  <h3>{label}</h3>
                  {[0, 1, 2].map((row) => <SkeletonLine key={row} height={38} />)}
                </section>
              ))}
            </div>
          </section>
        </div>
      );
    case "net-worth":
      return (
        <>
          <Hero label="Your net worth" split />
          <SkeletonChart title="Your progress over time" />
          <div className="nl-skeleton-split">
            <Panel title="What you own">
              <SkeletonRows count={3} />
            </Panel>
            <Panel title="What you owe">
              <SkeletonRows count={3} />
            </Panel>
          </div>
        </>
      );
    case "move-accounts":
      return <ChooseSkeleton />;
    case "account-move":
      return <MovedSkeleton />;
    case "settings":
      return <SettingsContent section={settingsSection} />;
  }
}
/** Full route fallback or just the data region beneath a page's real heading. */
export function PageSkeleton({
  heading: withHeading = true,
  variant,
  view,
  path,
}: {
  heading?: boolean;
  variant?: "list" | "report" | "settings" | "detail";
  view?: SkeletonView;
  path?: string;
}) {
  const pathname = usePathname();
  const route = path ?? pathname;
  if (route === "/new" && !view && withHeading) return <HomeSkeleton />;
  const kind =
    view ?? (variant === "settings" ? "settings" : skeletonViewForPath(route));
  // The settings frame leaves the heading to these two, and a finished move draws its own.
  const heading = kind === "move-accounts" || (withHeading && kind !== "account-move" && kind !== "notification-detail");
  const sectionId = kind === "settings" ? route.split("/")[3] : undefined;
  const section = settingsSections.find((item) => item.id === sectionId);
  const [eyebrow, title, description] = headings[kind];
  if (kind === "help" || kind === "help-article" || kind === "help-contact")
    return <SkeletonRegion label="Loading help"><HelpSkeleton view={kind} /></SkeletonRegion>;
  const cashDetail = kind === "cash-detail" || kind === "card-detail";
  const dynamicTitle =
    kind === "envelope-detail" ||
    kind === "holding-detail" ||
    kind === "subscription-detail" ||
    kind === "tag-detail" ||
    cashDetail;
  return (
    <SkeletonRegion
      label={`Loading ${section?.title ?? kind.replaceAll("-", " ")}`}
      className={`nl-page-skeleton nl-page-skeleton-${kind}`}
    >
      {heading && (cashDetail || kind === "pending-checks") && (
        <SkeletonToolbar />
      )}
      {heading && kind.startsWith("tag-") && <Back />}
      {heading && cashDetail && (
        <div className="nl-cash-back">
          <SkeletonLine width={120} height={18} />
        </div>
      )}
      {heading && (
        <div className="nl-page-heading">
          <div>
            <p className="nl-eyebrow">
              {section ? `Settings · ${section.scope}` : eyebrow}
            </p>
            {dynamicTitle ? (
              <h1>
                <SkeletonLine width="min(360px, 80vw)" height={40} />
              </h1>
            ) : (
              <h1>{section?.title ?? title}</h1>
            )}
            {(section?.detail || description) && (
              <p>{section?.detail ?? description}</p>
            )}
          </div>
          {kind !== "move-accounts" && <SkeletonLine width={134} height={40} />}
        </div>
      )}
      {heading && (kind === "reports" || kind === "net-worth" || kind.endsWith("-report")) && kind !== "assistant-report" && (
        <div className="nl-account-nav nl-report-tabs">
          {reportTabs.map(({ view: tab, label }) => <span key={tab} aria-current={tab === (kind === "reports" ? "spending" : kind.replace("-report", "")) ? "page" : undefined}>{label}</span>)}
        </div>
      )}
      {heading && kind === "settings" && section ? (
        <div className="nl-skeleton-settings-layout">
          <aside className="nl-skeleton-copy">
            {settingsSections.map((item) => (
              <SkeletonLine key={item.id} width="80%" height={18} />
            ))}
          </aside>
          <div className="nl-skeleton-page-content">
            <ViewContent view={kind} settingsSection={sectionId} />
          </div>
        </div>
      ) : (
        <div className="nl-skeleton-page-content">
          <ViewContent view={kind} settingsSection={sectionId} />
        </div>
      )}
    </SkeletonRegion>
  );
}
/** Shared classic/new screens opt into section placeholders without changing classic. */
export function ContentLoading({
  children,
  kind = "list",
  label = "Loading details",
}: {
  children: ReactNode;
  kind?: "list" | "activity" | "fields" | "chart" | "page";
  label?: string;
}) {
  const modern = usePathname().startsWith("/new");
  if (!modern) return children;
  if (kind === "page") return <PageSkeleton heading={false} />;
  return kind === "fields" ? (
    <SkeletonFields label={label} />
  ) : kind === "chart" ? (
    <SkeletonRegion label={label}>
      <SkeletonChart title="" />
    </SkeletonRegion>
  ) : (
    <SkeletonRows kind={kind} count={3} label={label} />
  );
}
