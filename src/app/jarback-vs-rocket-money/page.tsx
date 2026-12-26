import Link from "next/link";
import { ComparisonPage } from "@/components/marketing/comparison-page";
import { APP_NAME } from "@/lib/branding";
import { searchPage } from "@/lib/public-metadata";

export const metadata = searchPage("/jarback-vs-rocket-money", {
  title: `${APP_NAME} vs. Rocket Money: which budget app fits you?`,
  description: `Compare ${APP_NAME} and Rocket Money on budgeting, subscriptions, bank connections, sharing and price, and see what each free plan includes.`,
});

export default function JarbackVsRocketMoneyPage() {
  return (
    <ComparisonPage
      competitor="Rocket Money"
      checked="December 24, 2026"
      lead={`These apps do different jobs. Rocket Money links to your accounts to track your spending and find subscriptions. ${APP_NAME} has you set money aside in envelopes before you spend it.`}
      chooseJarback={[
        "To decide what your money is for before you spend it",
        "A full budget on the free plan",
        "To budget without linking your bank",
      ]}
      chooseCompetitor={[
        "Your spending tracked automatically",
        "Help finding and canceling subscriptions",
        "Your credit score in the same app",
        "An iPhone or Android app",
      ]}
      rows={[
        ["Free plan", "Envelopes, shared budgets, statement uploads and spending reports", "Linked accounts, spending by category, subscriptions and credit score"],
        ["Budgets", "Included on Free", "Premium"],
        ["Paid price", "$100 a year", "Premium is usually $7 to $14 a month, and you choose the amount. Premium+ is $15 a month plus tax"],
        ["Paid plan trial", "60 days", "7 days, on Premium"],
        ["Sharing", "Included on Free. Everyone has their own login", "Premium, with one partner who has their own login"],
        ["Bank connections", "Limited pilot. Most budgets can’t connect a bank yet", "Included on Free"],
        ["Entering purchases yourself", "Included on Free", "Premium"],
        ["Subscriptions", "Premium finds recurring payments. You cancel them yourself", "Free finds them. Premium can cancel many of them for you"],
        ["Bill negotiation", "No", "Premium+"],
        ["Phone apps", "No. Use your phone’s browser or add it to your home screen", "iPhone and Android"],
        ["Use on a computer", "Included on Free", "Premium"],
        ["Net worth", "Premium", "Premium"],
      ]}
      sections={[
        {
          id: "tracking-or-planning",
          title: "Tracking or planning?",
          content: (
            <>
              <p>Rocket Money starts with what you’ve already spent. Link your accounts and it sorts your purchases into categories and lists your subscriptions. With Premium, you can set budgets for those categories.</p>
              <p>{APP_NAME} starts with the money you have. On payday you divide it into envelopes, such as $400 for groceries. After an $86 grocery run, the envelope shows $314, so you know what’s left before your next trip. You add your purchases yourself or upload a statement.</p>
            </>
          ),
        },
        {
          id: "price",
          title: "What you’ll pay",
          content: (
            <>
              <p>Rocket Money Premium doesn’t have one set price. At $7 a month you’d pay $84 a year, which is less than {APP_NAME} Premium. At $14 a month you’d pay $168. Premium+ adds bill negotiation and an AI assistant, and comes to $180 a year before tax.</p>
              <p>If a budget is all you need, {APP_NAME} includes one for free. Rocket Money’s free plan shows your spending but doesn’t include budgets. <Link href="/features">Compare {APP_NAME} Free and Premium</Link>.</p>
            </>
          ),
        },
        {
          id: "subscriptions",
          title: "Finding and canceling subscriptions",
          content: (
            <p>If this is your main goal, choose Rocket Money. Its free plan finds your subscriptions, and Premium can cancel many of them for you. {APP_NAME} Premium looks for recurring payments in the transactions you’ve added and reminds you about upcoming ones, but it can’t cancel them.</p>
          ),
        },
        {
          id: "both",
          title: "Can you use both?",
          content: (
            <p>Yes. You could keep Rocket Money Free to watch your subscriptions and plan your spending in {APP_NAME} Free. The two don’t connect to each other, so you’d still add your purchases to {APP_NAME}.</p>
          ),
        },
        {
          id: "switching",
          title: "Moving from Rocket Money",
          content: (
            <>
              <ol>
                <li>If you have Premium, export your transactions as a CSV.</li>
                <li>Create your {APP_NAME} account, choose “I already have a budget,” and add the file. We’ll suggest envelopes from what you really spent. Without Premium, you can answer a few questions instead.</li>
                <li>Review the envelopes, then enter today’s account balances.</li>
                <li>Divide the money you have between your envelopes, starting with the bills due soonest.</li>
              </ol>
              <p>New to envelopes? Start with <Link href="/envelope-budgeting">envelope budgeting for beginners</Link>.</p>
            </>
          ),
        },
      ]}
      sources={[
        ["Rocket Money plans and features", "https://www.rocketmoney.com/learn/personal-finance/how-much-does-rocket-money-cost"],
        ["Rocket Money prices and trial", "https://help.rocketmoney.com/en/articles/2217739-how-much-does-rocket-money-cost"],
        ["Sharing a Rocket Money account", "https://help.rocketmoney.com/en/articles/4562634-account-sharing-in-rocket-money"],
        ["Adding transactions manually", "https://help.rocketmoney.com/en/articles/4402227-adding-transactions-manually"],
      ]}
    />
  );
}
