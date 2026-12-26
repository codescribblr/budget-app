import { freeHighlights, premiumHighlights, premiumSignup } from "@/lib/plan-highlights";
import Image from "next/image";
import Link from "next/link";
import { PublicLayout, Footer } from "@/components/marketing/public-layout";
import { ArrowDownCircle, ArrowRight, Check, Crown, MailOpen, Plus } from "lucide-react";
import { APP_NAME, APP_DOMAIN, APP_URL, SUPPORT_EMAIL } from "@/lib/branding";
import { searchPage } from "@/lib/public-metadata";
import { SiteNav, PaycheckExample } from "@/components/marketing/home-interactions";
import styles from "@/components/marketing/home.module.css";

export const metadata = searchPage("/", {
  title: `Free envelope budgeting app | ${APP_NAME}`,
  description: `Split your paycheck into digital envelopes with ${APP_NAME}. See what’s left to spend, set money aside for bills and share one budget with your partner for free.`,
});

// Tells search engines the site's name and logo. SoftwareApplication is left out
// because Google reports it as an error without genuine ratings or reviews.
const siteIdentity = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${APP_URL}/#website`,
      url: `${APP_URL}/`,
      name: APP_NAME,
      alternateName: APP_DOMAIN,
      publisher: { "@id": `${APP_URL}/#organization` },
    },
    {
      "@type": "Organization",
      "@id": `${APP_URL}/#organization`,
      url: `${APP_URL}/`,
      name: APP_NAME,
      logo: `${APP_URL}/brand/jarback-512.png`,
      email: SUPPORT_EMAIL,
    },
  ],
};

const features = [
  ["Plan each paycheck", "Set aside money for rent and bills as soon as you get paid."],
  ["Know what’s left", "See how much you have for groceries as you shop."],
  ["Save for the good stuff", "Watch your travel fund grow with every paycheck."],
];

const plans = [
  {
    name: "Free",
    price: "$0",
    terms: "No trial or credit card required.",
    includes: freeHighlights,
    href: "/signup",
    action: "Start for free",
  },
  {
    name: "Premium",
    price: "$100",
    terms: "60 days free, then billed annually.",
    includes: ["Everything in Free", ...premiumHighlights],
    href: premiumSignup,
    action: "Try Premium free for 60 days",
    premium: true,
  },
];

const questions = [
  ["What’s a digital envelope?", "Think of a cash envelope labeled “Groceries.” You put money in on payday and take some out each time you shop. A digital envelope works the same way, while your money stays in your bank account."],
  ["Why the name Jarback?", "Picture a kitchen shelf with a jar for rent, another for groceries and one for a trip. You can see what’s spoken for and choose what to do with the rest. That’s the idea behind Jarback. A few simple jars give you that choice back."],
  ["Do I have to connect my bank?", "No. On Free, enter purchases yourself or upload a CSV, Excel, PDF, QuickBooks or Quicken file from your bank. With Premium, you can forward bank emails with transaction files or connect a supported bank where available. You review the entries before they go into your budget."],
  ["Can I budget with my partner?", "Yes. Invite your partner to view or edit the same budget. Sharing is included in the free plan."],
  ["What if I spend more than I planned?", "Move money from another envelope to cover the difference. You’ll see the new balances in both envelopes so you know what’s available for the rest of the month."],
  ["What happens after the Premium trial?", "A Premium subscription renews at $100 per year after the 60-day trial unless you cancel before it ends. You can use the free plan without starting a trial."],
];

function SignupLink() {
  return (
    <Link className={`nl-primary ${styles.button}`} href="/signup">
      Get started free <ArrowRight size={19} aria-hidden="true" />
    </Link>
  );
}

function Hero() {
  return (
    <section className={`${styles.container} ${styles.hero}`} aria-labelledby="home-title">
      <div>
        <p className={styles.kicker}><MailOpen size={18} aria-hidden="true" /> Envelope budgeting</p>
        <h1 id="home-title">
          Make room for<br />
          <em>what matters.<svg viewBox="0 0 335 17" preserveAspectRatio="none" aria-hidden="true">
            <path d="M2 13C62 2 209-6 331 9c5 1 4 3 0 3C200 4 94 12 5 16c-5 1-6-2-3-3Z" />
          </svg></em>
        </h1>
        <p className={styles.intro}>
          Take back control of your money, one paycheck at a time. With {APP_NAME}’s digital envelopes, you can see what’s left for dinner out after rent and savings are covered.
        </p>
        <div className={styles.actions}>
          <SignupLink />
          <a className={styles.demoLink} href="#difference">
            <ArrowDownCircle size={20} strokeWidth={1.8} aria-hidden="true" /> See how it works
          </a>
        </div>
      </div>
      <Image className={styles.jar} src="/marketing/cabin-jar.webp" priority
        alt="A gold coin drops into a savings jar holding a little cabin in the mountains."
        width={1254} height={1254} sizes="(max-width: 760px) 86vw, (max-width: 1300px) 42vw, 540px" />
    </section>
  );
}

function Features() {
  return (
    <section className={styles.features} id="features" aria-label="Budgeting features">
      <ul className={styles.container}>
        {features.map(([name, description]) => (
          <li key={name}>
            <span aria-hidden="true" />
            <div>
              <h2>{name}</h2>
              <p>{description}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Pricing() {
  return (
    <section className={styles.pricing} id="pricing" aria-labelledby="plans-heading">
      <div className={styles.container}>
        <p className={styles.kicker}>Pricing</p>
        <h2 className={styles.heading} id="plans-heading">A full budget, <em>even on Free.</em></h2>
        <p className={styles.planIntro}>Plan and share your budget for free. Choose Premium for automatic imports, help funding your priorities and a longer view of your finances.</p>
        <div className={styles.plans}>
          {plans.map(plan => (
            <article className={`nl-panel ${styles.plan}`} key={plan.name}>
              <h3>
                {plan.premium && <Crown size={21} aria-hidden="true" />}{plan.name}
              </h3>
              <div className={styles.price}>{plan.price} <span>/ {plan.premium ? "year" : "month"}</span></div>
              <p>{plan.terms}</p>
              <ul>
                {plan.includes.map(item => <li key={item}><Check size={17} aria-hidden="true" />{item}</li>)}
              </ul>
              <Link href={plan.href} className={`${plan.premium ? "nl-primary" : "nl-secondary"} ${styles.button}`}>
                {plan.action}<ArrowRight size={17} aria-hidden="true" />
              </Link>
            </article>
          ))}
        </div>
        <Link className={styles.compare} href="/features#compare">
          Compare all features <ArrowRight size={18} aria-hidden />
        </Link>
      </div>
    </section>
  );
}

function Questions() {
  return (
    <section className={`${styles.container} ${styles.questions}`} id="faq" aria-labelledby="faq-heading">
      <div>
        <p className={styles.kicker}>FAQ</p>
        <h2 className={styles.heading} id="faq-heading">A few common <em>questions.</em></h2>
        <Link className={styles.compare} href="/envelope-budgeting">
          New to envelopes? Read the beginner’s guide <ArrowRight size={18} aria-hidden />
        </Link>
      </div>
      <div>
        {questions.map(([question, answer]) => (
          <details key={question}>
            <summary>{question} <Plus aria-hidden="true" size={21} /></summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export default function HomePage() {
  return (
    <PublicLayout>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(siteIdentity) }} />
      <SiteNav />
      <main>
        <Hero />
        <Features />
        <PaycheckExample />
        <Pricing />
        <Questions />
        <section className={styles.closing} aria-labelledby="closing-heading">
          <h2 className={styles.heading} id="closing-heading">What are you <em>saving for?</em></h2>
          <SignupLink />
          <Image className="dark:hidden" src="/marketing/cabin-lake.webp" alt="" width={2172} height={724} sizes="(max-width: 760px) 730px, (max-width: 960px) 960px, 100vw" />
          <Image className="hidden dark:block" src="/marketing/cabin-night.webp" alt="" width={2172} height={724} sizes="(max-width: 760px) 730px, (max-width: 960px) 960px, 100vw" />
        </section>
      </main>
      <Footer />
    </PublicLayout>
  );
}
