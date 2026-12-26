import Link from "next/link";
import { ComparisonPage } from "@/components/marketing/comparison-page";
import { APP_NAME } from "@/lib/branding";
import { searchPage } from "@/lib/public-metadata";

export const metadata = searchPage("/jarback-vs-goodbudget", {
  title: `${APP_NAME} vs. Goodbudget: free plans compared`,
  description: `Compare ${APP_NAME} and Goodbudget on free envelopes, accounts, sharing, bank sync, phone apps and price, and see which envelope budgeting app suits you.`,
});

export default function JarbackVsGoodbudgetPage() {
  return (
    <ComparisonPage
      competitor="Goodbudget"
      checked="December 24, 2026"
      lead={`Both are envelope budgeting apps with a free plan you can use for as long as you like. ${APP_NAME} Free has fewer limits. Goodbudget has phone apps, and its paid plan costs less.`}
      chooseJarback={[
        "More than 20 envelopes, or more than one account, for free",
        "Separate logins, with a choice of view or edit access",
        "To upload PDF and Excel files as well as CSVs",
      ]}
      chooseCompetitor={[
        "An iPhone or Android app",
        "Automatic sync with a US bank",
        "Debt tracking on the free plan",
        "A cheaper paid plan, or one you can pay for monthly",
      ]}
      rows={[
        ["Envelopes on Free", "Unlimited", "10 regular and 10 more, plus unlimited debt payoff envelopes"],
        ["Accounts on Free", "Several bank accounts and cards", "1, plus debt accounts"],
        ["Devices on Free", "Any device with a browser", "2"],
        ["History on Free", "No set limit", "1 year"],
        ["Paid price", "$100 a year", "$80 a year or $10 a month"],
        ["Sharing", "Everyone has their own login", "Everyone uses the same household login"],
        ["Bank connections", "Limited pilot. Most budgets can’t connect a bank yet", "Premium, for US banks only"],
        ["File uploads", "CSV, Excel, PDF, QBO, QFX, OFX, QIF and IIF, on Free", "CSV, QFX and OFX"],
        ["Phone apps", "No. Use your phone’s browser or add it to your home screen", "iPhone and Android"],
        ["Debt tracking", "Premium", "Included on Free"],
      ]}
      sections={[
        {
          id: "free-plans",
          title: "What you get for free",
          content: (
            <>
              <p>Goodbudget Free gives you 20 envelopes and one account. That’s enough for a simple budget where most spending comes from one place.</p>
              <p>{APP_NAME} Free doesn’t limit envelopes, and you can track checking, savings, cash and credit cards together. It also includes statement uploads and spending reports. Debt payoff tracking is part of Premium, so Goodbudget Free is the better choice if that’s your main goal.</p>
            </>
          ),
        },
        {
          id: "paid-plans",
          title: "Which paid plan is worth it?",
          content: (
            <>
              <p>Goodbudget Premium costs $20 a year less. It removes the envelope and account limits, adds automatic sync for US banks, and raises the limits to five devices and seven years of history. If you mainly want bank sync, choose Goodbudget.</p>
              <p>{APP_NAME} Premium starts with a 60-day trial. It suggests how to split a paycheck when it won’t cover everything, and adds savings goals, recurring bills, AI category suggestions and net worth. You can also forward bank emails that have transaction files attached. <Link href="/features">Compare Free and Premium</Link>.</p>
            </>
          ),
        },
        {
          id: "sharing",
          title: "Sharing with a partner",
          content: (
            <p>With Goodbudget, your partner signs in with the same household email and password as you, and you can both make changes. With {APP_NAME}, you invite your partner to use their own login and choose whether they can edit the budget or only view it. Sharing is free in both apps.</p>
          ),
        },
        {
          id: "switching",
          title: "Moving from Goodbudget",
          content: (
            <>
              <ol>
                <li>Export your transactions as a CSV from Goodbudget’s website.</li>
                <li>Write down what’s left in each envelope. The export doesn’t include it.</li>
                <li>Create your {APP_NAME} account, choose “I already have a budget,” and add the file. We’ll suggest envelopes from what you really spent.</li>
                <li>Review them, then enter today’s account balances and divide that money between your envelopes.</li>
                <li>Use both for a couple of weeks before you decide.</li>
              </ol>
              <p>Want a refresher first? Read <Link href="/envelope-budgeting">envelope budgeting for beginners</Link>.</p>
            </>
          ),
        },
      ]}
      sources={[
        ["Goodbudget plans and prices", "https://goodbudget.com/signup"],
        ["Goodbudget free plan and billing", "https://goodbudget.com/refunds-cancellations-subscriptions/"],
        ["Sharing a Goodbudget household", "https://goodbudget.com/help/mobile-apps/share-budget-w-partner/"],
        ["Goodbudget file imports", "https://goodbudget.com/help/using-accounts/import/"],
      ]}
    />
  );
}
