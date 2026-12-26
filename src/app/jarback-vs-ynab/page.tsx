import Link from "next/link";
import { ComparisonPage } from "@/components/marketing/comparison-page";
import { APP_NAME } from "@/lib/branding";
import { searchPage } from "@/lib/public-metadata";

export const metadata = searchPage("/jarback-vs-ynab", {
  title: `${APP_NAME} vs. YNAB: price and features compared`,
  description: `Compare ${APP_NAME} and YNAB on price, free plans, sharing, bank imports and phone apps, and see which one suits the way you budget.`,
});

export default function JarbackVsYnabPage() {
  return (
    <ComparisonPage
      competitor="YNAB"
      checked="December 24, 2026"
      lead={`Both apps have you plan your money before you spend it. ${APP_NAME} has a free plan with no time limit. YNAB is paid after its trial, but it has phone apps and brings in purchases from your bank.`}
      chooseJarback={[
        "A budget you can keep using for free",
        "To enter purchases yourself or upload bank statements",
        "To choose whether each person can view or edit your budget",
      ]}
      chooseCompetitor={[
        "Purchases to arrive from your bank automatically",
        "An iPhone, Android or Apple Watch app",
        "Savings targets, loan tools and net worth in one subscription",
      ]}
      rows={[
        ["Free plan", "Yes, with no time limit", "No. College students can get a free 365-day trial"],
        ["Paid price", "$100 a year", "$109 a year or $14.99 a month, plus tax where it applies"],
        ["Paid plan trial", "60 days", "34 days"],
        ["Sharing", "Included on Free. Everyone has their own login", "Up to six people on one subscription. Everyone has their own login"],
        ["Bank connections", "Limited pilot. Most budgets can’t connect a bank yet", "Included for some banks in the US, Canada, the UK and the EU"],
        ["File uploads", "CSV, Excel, PDF, QBO, QFX, OFX, QIF and IIF, on Free", "CSV, QFX, OFX and QIF"],
        ["Phone apps", "No. Use your phone’s browser or add it to your home screen", "iPhone, iPad, Android and Apple Watch"],
        ["Savings goals and loans", "Premium", "Included"],
        ["Net worth", "Premium", "Included"],
      ]}
      sections={[
        {
          id: "price",
          title: "What you’ll pay",
          content: (
            <>
              <p>YNAB costs $109 if you pay for a year, or about $180 a year if you pay monthly. {APP_NAME} Premium costs $100 a year and doesn’t have a monthly option.</p>
              <p>The two paid plans are only $9 apart, so price matters most if {APP_NAME} Free does what you need. It includes unlimited envelopes, bank account and card tracking, statement uploads, spending reports and shared budgets. <Link href="/features">Compare Free and Premium</Link>.</p>
            </>
          ),
        },
        {
          id: "purchases",
          title: "Getting purchases into your budget",
          content: (
            <>
              <p>YNAB connects to supported banks and imports your transactions for you. If that’s the feature you care about most, choose YNAB.</p>
              <p>{APP_NAME} is testing direct bank connections with a small group. For now, plan on one of these:</p>
              <ul>
                <li>Enter purchases as you make them.</li>
                <li>Upload a file from your bank, such as a CSV or PDF statement.</li>
                <li>With Premium, forward bank emails that have transaction files attached.</li>
              </ul>
              <p>You review uploaded and forwarded transactions before they go into your budget.</p>
            </>
          ),
        },
        {
          id: "sharing",
          title: "Sharing with a partner",
          content: (
            <p>In {APP_NAME}, sharing is free, and you decide whether someone can edit the budget or only view it. In YNAB, one person pays and can invite five others. Anyone you share a plan with can edit it, and the person who pays can see every plan in the group.</p>
          ),
        },
        {
          id: "switching",
          title: "Moving from YNAB",
          content: (
            <>
              <p>You can bring your YNAB plan and its history with you.</p>
              <ol>
                <li><a href="https://support.ynab.com/en_us/how-to-export-plan-data-Sy_CouWA9">Export your plan</a> from YNAB’s web app. It downloads as a ZIP file.</li>
                <li>Create your {APP_NAME} account and choose “I already have a budget.” Add the ZIP file as it is.</li>
                <li>Review the envelopes we suggest. We compare what you planned with what you really spent, and you can change anything before it’s created.</li>
                <li>Check today’s account balances. We’ll put your money back in the envelopes it was in.</li>
                <li>Use both for a couple of weeks before you cancel anything.</li>
              </ol>
              <p>YNAB’s file leaves out targets, scheduled transactions and category notes, so you’ll set those up again.</p>
              <p>New to this way of budgeting? Start with <Link href="/envelope-budgeting">envelope budgeting for beginners</Link>.</p>
            </>
          ),
        },
      ]}
      sources={[
        ["YNAB pricing", "https://www.ynab.com/pricing"],
        ["YNAB features", "https://www.ynab.com/features"],
        ["YNAB sharing and permissions", "https://support.ynab.com/en_us/ynab-together-B1nS78Cki"],
        ["YNAB file imports", "https://support.ynab.com/en_us/file-based-import-a-guide-Bkj4Sszyo"],
      ]}
    />
  );
}
