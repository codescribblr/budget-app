import Link from "next/link";
import { ComparisonPage } from "@/components/marketing/comparison-page";
import { APP_NAME } from "@/lib/branding";
import { searchPage } from "@/lib/public-metadata";

export const metadata = searchPage("/jarback-vs-everydollar", {
  title: `${APP_NAME} vs. EveryDollar: free plans and prices compared`,
  description: `Compare ${APP_NAME} with EveryDollar, Dave Ramsey’s budgeting app, on free plans, price, bank connections, sharing and what happens to leftover money.`,
});

export default function JarbackVsEveryDollarPage() {
  return (
    <ComparisonPage
      competitor="EveryDollar"
      checked="December 24, 2026"
      lead={`Both apps have you decide where your money goes before you spend it, and both have a free plan with no time limit. EveryDollar is built around Dave Ramsey’s Baby Steps. ${APP_NAME} uses envelopes, so money you don’t spend stays where you put it.`}
      chooseJarback={[
        "Leftover money to stay in its envelope next month",
        "To upload bank statements for free",
        "To choose whether each person can view or edit your budget",
      ]}
      chooseCompetitor={[
        "To follow Dave Ramsey’s Baby Steps",
        "Purchases to arrive from your bank automatically",
        "An iPhone or Android app",
        "A cheaper yearly plan, or one you can pay for monthly",
      ]}
      rows={[
        ["Free plan", "Yes, with no time limit", "Yes, with no time limit"],
        ["Budget size on Free", "Unlimited envelopes", "Unlimited budget categories"],
        ["Paid price", "$100 a year", "$79.99 a year or $17.99 a month"],
        ["Paid plan trial", "60 days", "14 days, for new users"],
        ["Money left at month end", "Stays in its envelope", "Carries over in funds, but not in regular budget lines"],
        ["Planning by paycheck", "Split each paycheck on Free. Suggested splits are Premium", "Premium"],
        ["Sharing", "Included on Free. Everyone has their own login", "Couples share one budget, each with their own login"],
        ["Bank connections", "Limited pilot. Most budgets can’t connect a bank yet", "Premium"],
        ["File uploads", "CSV, Excel, PDF, QBO, QFX, OFX, QIF and IIF, on Free", "None listed"],
        ["Phone apps", "No. Use your phone’s browser or add it to your home screen", "iPhone and Android"],
        ["Debt payoff tracking", "Premium", "Premium, with coaching"],
      ]}
      sections={[
        {
          id: "price",
          title: "What you’ll pay",
          content: (
            <>
              <p>EveryDollar Premium costs about $20 a year less if you pay for the whole year. Paid monthly, it comes to about $216 a year. {APP_NAME} Premium costs $100 a year and doesn’t have a monthly option.</p>
              <p>You can enter purchases yourself on either free plan. {APP_NAME} Free also takes files from your bank, including CSV and PDF statements, so you don’t have to type in every one. <Link href="/features">Compare Free and Premium</Link>.</p>
            </>
          ),
        },
        {
          id: "month-end",
          title: "What happens to leftover money",
          content: (
            <>
              <p>In EveryDollar, you make a new plan each month and give every dollar of income a job. If you have $40 left for groceries, Ramsey’s advice is to put it toward your current goal instead of rolling it over. To save up for something like car insurance, you set up a fund, and that balance does carry over.</p>
              <p>In {APP_NAME}, the $40 stays in Groceries until you spend it or move it. Every envelope works this way, so you can start next month with whatever is left.</p>
            </>
          ),
        },
        {
          id: "baby-steps",
          title: "If you follow the Baby Steps",
          content: (
            <p>Choose EveryDollar. It’s made by Dave Ramsey’s company for that plan, and Premium adds a debt payoff tracker and coaching. You can pay off your smallest debt first in {APP_NAME} too, but it won’t guide you through the steps.</p>
          ),
        },
        {
          id: "sharing",
          title: "Sharing with a partner",
          content: (
            <p>Both apps let you and your partner work in one budget with separate logins. EveryDollar’s household feature is made for couples. {APP_NAME} lets you invite anyone, such as a roommate or a parent, and choose whether they can edit the budget or only view it.</p>
          ),
        },
        {
          id: "switching",
          title: "Moving from EveryDollar",
          content: (
            <>
              <ol>
                <li>With EveryDollar’s paid plan, open a month on their website and download its budget and its transactions as CSV files. Three to six months works best.</li>
                <li>Create your {APP_NAME} account and choose “I already have a budget.” Add all the files together. Without the paid plan, you can paste a list of your budget lines instead.</li>
                <li>Review the envelopes we suggest, and change anything you like before they’re created.</li>
                <li>Enter today’s account balances, then divide that money between your envelopes.</li>
                <li>Use both for a couple of weeks before you cancel anything.</li>
              </ol>
              <p>New to envelopes? Start with <Link href="/envelope-budgeting">envelope budgeting for beginners</Link>.</p>
            </>
          ),
        },
      ]}
      sources={[
        ["EveryDollar features and prices", "https://www.ramseysolutions.com/money/everydollar"],
        ["Sharing EveryDollar with your spouse", "https://www.ramseysolutions.com/budgeting/how-to-create-a-monthly-budget"],
        ["Ramsey’s advice on leftover money", "https://www.ramseysolutions.com/budgeting/budgeting-apps-comparison"],
        ["Unspent money in EveryDollar", "https://everydollar.help.ramseysolutions.com/hc/en-us/articles/360038398771-How-to-Handle-Unspent-Money-in-Your-Budget"],
      ]}
    />
  );
}
