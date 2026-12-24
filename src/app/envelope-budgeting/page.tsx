import Link from "next/link";
import { ArticlePage, type ArticleSection } from "@/components/marketing/article-page";
import styles from "@/components/marketing/article.module.css";
import { APP_NAME } from "@/lib/branding";
import { searchPage } from "@/lib/public-metadata";

export const metadata = searchPage("/envelope-budgeting", {
  title: `Envelope budgeting for beginners: how to start | ${APP_NAME}`,
  description: "Learn how envelope budgeting works and set up your first envelopes with a $2,000 paycheck example. Covers cash, credit cards, uneven income and overspending.",
});

const dollars = (amount: number) => `$${amount.toLocaleString("en-US")}`;

// The same paycheck as the homepage example.
const example = [
  ["Rent", 1200, 1200, 1200],
  ["Groceries", 400, 314, 264],
  ["Everyday spending", 250, 250, 250],
  ["Cabin trip", 150, 150, 200],
] as const;
const total = (column: 1 | 2 | 3) => dollars(example.reduce((sum, row) => sum + row[column], 0));

const sections: ArticleSection[] = [
  {
    id: "how-it-works",
    title: "How envelope budgeting works",
    content: (
      <>
        <p>The idea comes from cash. On payday you put money into paper envelopes marked Rent, Groceries and Gas, then pay for each thing from its own envelope. When one runs low, you spend less on it or take money from another.</p>
        <p>Digital envelopes work the same way. Your money stays in your bank account while an app or spreadsheet keeps track of how much belongs to each envelope.</p>
        <p>This tells you something your bank balance can’t. A balance of $1,914 looks like plenty until you remember that $1,200 of it is for rent.</p>
      </>
    ),
  },
  {
    id: "first-envelopes",
    title: "Set up your first envelopes",
    content: (
      <>
        <ol>
          <li><strong>Add up the money you have now.</strong> Count your checking account and your cash. Leave out any paycheck that hasn’t arrived.</li>
          <li><strong>Cover the bills due before your next payday.</strong> Rent, utilities, your phone and minimum debt payments come first.</li>
          <li><strong>Set money aside for everyday spending.</strong> Use last month’s bank statement to see what you usually spend on groceries and gas.</li>
          <li><strong>Save a little for bills that don’t come every month.</strong> For a $600 car insurance bill due in six months, put away $100 a month.</li>
          <li><strong>Decide what the rest is for.</strong> Give it an envelope too, whether that’s an emergency fund, extra debt payments or a trip.</li>
        </ol>
        <p>Ten envelopes or fewer is plenty to begin with. If you want more detail later, you can split Groceries from household supplies.</p>
      </>
    ),
  },
  {
    id: "example",
    title: "Example: a $2,000 paycheck",
    content: (
      <>
        <p>Here’s one paycheck at three points: on payday, after an $86 grocery run, and after moving $50 from Groceries to the cabin trip.</p>
        <table className={`${styles.table} ${styles.amounts}`}>
          <caption className="sr-only">Envelope balances for a $2,000 paycheck</caption>
          <thead>
            <tr><th scope="col">Envelope</th><th scope="col">Payday</th><th scope="col">After shopping</th><th scope="col">After the move</th></tr>
          </thead>
          <tbody>
            {example.map(([name, ...amounts]) => (
              <tr key={name}><th scope="row">{name}</th>{amounts.map((amount, i) => <td key={i}>{dollars(amount)}</td>)}</tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th scope="row">Total</th><td>{total(1)}</td><td>{total(2)}</td><td>{total(3)}</td></tr>
          </tfoot>
        </table>
        <p>The total only drops when you spend. Moving money between envelopes changes your plan and leaves your bank balance alone.</p>
      </>
    ),
  },
  {
    id: "overspending",
    title: "What to do when you overspend",
    content: (
      <>
        <p>Say you set aside $400 for groceries and spent $430. Move $30 from an envelope that can spare it, such as Everyday spending, and carry on. You’ve covered the difference, and you can see what it cost you elsewhere.</p>
        <p>If the same envelope runs short every month, raise its amount and lower another one. Most first budgets need a few of these changes.</p>
      </>
    ),
  },
  {
    id: "cards-and-income",
    title: "Credit cards and uneven income",
    content: (
      <>
        <h3>If you pay with a credit card</h3>
        <p>Take the purchase out of its envelope on the day you buy, even though the bill comes later. Keep that money for the card payment. If you’re also paying down an older balance, give that payment its own envelope.</p>
        <h3>If your income changes every month</h3>
        <p>Budget only the money that has arrived. Fill the envelopes for the bills due soonest, then work down your list. In a good month, put some aside for a slower one.</p>
      </>
    ),
  },
  {
    id: "cash-or-app",
    title: "Cash, spreadsheet or app?",
    content: (
      <>
        <ul>
          <li><strong>Cash</strong> makes it hard to overspend because you can see it running out. It doesn’t work for online bills, and money you lose is gone.</li>
          <li><strong>A spreadsheet</strong> is free and you can set it up however you like. You type in every purchase and keep the formulas working.</li>
          <li><strong>An app</strong> does the math and lets two people check the same envelope. You still need to add or review your purchases.</li>
        </ul>
        <p>You can also mix them. Keep cash for dining out, for example, and track the rest in an app.</p>
      </>
    ),
  },
  {
    id: "other-budgets",
    title: "How it compares with other budgets",
    content: (
      <>
        <p><strong>Zero-based budgeting</strong> gives every dollar of income a purpose until none is left over. Envelope budgeting can start the same way, then shows what’s left for each purpose as you spend.</p>
        <p><strong>The 50/30/20 rule</strong> splits take-home pay into 50% for needs, 30% for wants and 20% for savings and debt. It’s quicker to set up, but it won’t tell you whether you can afford dinner out tonight. You can use it to choose your amounts and envelopes to stick to them.</p>
      </>
    ),
  },
  {
    id: "start",
    title: `Try it in ${APP_NAME}`,
    content: (
      <>
        <p>{APP_NAME} is our envelope budgeting app. The free plan includes unlimited envelopes, bank account and card tracking, and a budget you can share with your partner. Enter purchases yourself or upload a CSV or supported PDF statement. <Link href="/features">See everything on Free and Premium</Link>.</p>
        <p>Still comparing apps? See how {APP_NAME} compares with <Link href="/jarback-vs-ynab">YNAB</Link>, <Link href="/jarback-vs-everydollar">EveryDollar</Link>, <Link href="/jarback-vs-goodbudget">Goodbudget</Link> and <Link href="/jarback-vs-rocket-money">Rocket Money</Link>.</p>
      </>
    ),
  },
];

export default function EnvelopeBudgetingPage() {
  return (
    <ArticlePage
      title={<>Envelope budgeting <em>for beginners</em></>}
      lead="Envelope budgeting means dividing the money you have into labeled amounts before you spend it. When you shop, you check the envelope instead of your bank balance."
      artwork="envelope"
      sections={sections}
    />
  );
}
