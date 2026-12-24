import Link from "next/link";
import { ArrowRight, ShoppingBasket } from "lucide-react";
import { Footer, PublicLayout } from "@/components/marketing/public-layout";
import { SiteNav } from "@/components/marketing/home-interactions";
import { FeatureList } from "@/components/marketing/feature-list";
import styles from "@/components/marketing/features.module.css";
import { APP_NAME } from "@/lib/branding";
import { searchPage } from "@/lib/public-metadata";

export const metadata = searchPage("/features", {
  title: `Envelope budgeting features, Free and Premium | ${APP_NAME}`,
  description: `Compare ${APP_NAME} Free and Premium, from unlimited envelopes, shared budgets and statement imports to paycheck suggestions, automatic email imports and net worth.`,
});

function GroceryExample() {
  return (
    <div className={styles.illustration}>
      <div className={styles.receipt}>
        <div className={styles.groceries} aria-hidden />
        <p><ShoppingBasket size={19} aria-hidden /> Groceries</p>
        <dl>
          <div><dt>Set aside on payday</dt><dd>$400</dd></div>
          <div><dt>First grocery run</dt><dd>−$86</dd></div>
          <div><dt>Left for groceries</dt><dd>$314</dd></div>
        </dl>
      </div>
    </div>
  );
}

export default function FeaturesPage() {
  return (
    <PublicLayout>
      <SiteNav />
      <main className={styles.guide}>
        <section className={styles.hero}>
          <div>
            <p className={styles.kicker}>{APP_NAME} features</p>
            <h1>What’s left <br />for <em>groceries?</em></h1>
            <p>Your bank balance says $1,914. How much of that can you spend at the store? With {APP_NAME}, you can check your grocery envelope and leave the rent money alone.</p>
            <a className={styles.textLink} href="/#difference">Follow the $2,000 paycheck <ArrowRight size={17} aria-hidden /></a>
          </div>
          <GroceryExample />
        </section>
        <FeatureList />
        <section className={styles.difference}>
          <div>
            <p className={styles.kicker}>Choosing a budgeting app</p>
            <h2>What makes <em>{APP_NAME} different?</em></h2>
          </div>
          <div>
            <h3>You can keep budgeting together for free.</h3>
            <p><a href="https://www.ynab.com/pricing">YNAB</a> offers a trial before a paid subscription. With {APP_NAME} Free, you and a partner can plan paychecks, share envelopes and review purchases together without a trial ending. <Link href="/jarback-vs-ynab">See {APP_NAME} vs. YNAB</Link>.</p>
            <h3>Your envelopes can match your life.</h3>
            <p><a href="https://goodbudget.com/refunds-cancellations-subscriptions/">Goodbudget’s free plan</a> includes 10 regular envelopes and 10 more, with separate allowances for debt. {APP_NAME} Free lets you create unlimited envelopes and track multiple bank accounts. <Link href="/jarback-vs-goodbudget">See {APP_NAME} vs. Goodbudget</Link>.</p>
            <h3>You decide how much to automate.</h3>
            <p>Upload a statement yourself on Free, or forward bank files by email on Premium. Either way, you can check for duplicates and split one grocery receipt between food and household supplies before adding it.</p>
            <h3>Comparing other apps?</h3>
            <p>See {APP_NAME} vs. <Link href="/jarback-vs-everydollar">EveryDollar</Link> or <Link href="/jarback-vs-rocket-money">Rocket Money</Link>.</p>
          </div>
        </section>
        <div className={styles.actions}>
          <Link className="nl-primary" href="/signup">Get started free <ArrowRight size={18} aria-hidden /></Link>
          <a className={styles.textLink} href="/#pricing">See pricing <ArrowRight size={17} aria-hidden /></a>
        </div>
      </main>
      <Footer />
    </PublicLayout>
  );
}
