"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, House, Menu, Mountain, ShoppingBasket, Wallet, X } from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { APP_NAME } from "@/lib/branding";
import { money } from "@/lib/new-look";
import styles from "./home.module.css";

export function SiteNav() {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  return (
    <header className={styles.header}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={event => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          toggle.current?.focus();
        }
      }}>
      <div className={styles.container}>
        <a href="/#top" aria-label={`${APP_NAME} home`} onClick={() => setOpen(false)}>
          <BrandLogo decorative className="h-[33px] sm:h-10" />
        </a>
        <button aria-controls="main-nav" aria-expanded={open} ref={toggle}
          className={styles.toggle} aria-label={open ? "Close menu" : "Open menu"}
          type="button" onClick={() => setOpen(!open)}>
          {open ? <X /> : <Menu />}
        </button>
        <nav id="main-nav" aria-label="Main" data-open={open} onClick={() => setOpen(false)}>
          <Link href="/features">Features</Link>
          <a href="/#difference">How it works</a>
          <a href="/#pricing">Pricing</a>
          <a href="/#faq">FAQ</a>
        </nav>
        <div className={styles.account}>
          <Link href="/login">Log in</Link>
          <Link href="/signup" className={`nl-primary ${styles.button}`}>
            Get started free <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </header>
  );
}

const steps = [
  {
    name: "Payday",
    title: "Give each dollar a place.",
    text: "Set aside $1,200 for rent, $400 for groceries, and $250 for everyday spending. That leaves $150 for a cabin getaway.",
    groceries: 400,
    trip: 150,
  },
  {
    name: "Grocery run",
    title: "Check what’s left to spend.",
    text: "You spend $86 at the store. Log it in Groceries and you’ll see $314 left for your next few trips. Your rent money stays put.",
    groceries: 314,
    trip: 150,
  },
  {
    name: "Change of plans",
    title: "Adjust as you go.",
    text: "You decide to put another $50 toward the trip. Move it from Groceries to Cabin getaway and you still have $264 for food.",
    groceries: 264,
    trip: 200,
  },
];

export function PaycheckExample() {
  const [step, setStep] = useState(0);
  const current = steps[step];
  const envelopes = [
    { name: "Rent", icon: House, amount: 1200, target: 1200 },
    { name: "Groceries", icon: ShoppingBasket, amount: current.groceries, target: 400 },
    { name: "Everyday spending", icon: Wallet, amount: 250, target: 250 },
    { name: "Cabin getaway", icon: Mountain, amount: current.trip, target: 200 },
  ];
  const total = envelopes.reduce((sum, item) => sum + item.amount, 0);

  return (
    <section className={`${styles.container} ${styles.example}`} id="difference" aria-labelledby="example-heading">
      <div>
        <p className={styles.kicker}>How it works</p>
        <h2 className={styles.heading} id="example-heading">Follow a <em>$2,000 paycheck.</em></h2>
        <fieldset className={styles.steps}>
          <legend className="sr-only">Choose a step in the sample budget</legend>
          {steps.map(({ name }, index) => (
            <label key={name}>
              <input type="radio" className="sr-only" name="example-step" checked={step === index}
                onChange={() => setStep(index)} />
              {name}
            </label>
          ))}
        </fieldset>
        <div className={styles.story} aria-live="polite" aria-atomic="true">
          <h3>{current.title}</h3>
          <p>{current.text}</p>
        </div>
      </div>
      <div className={styles.preview}>
        <div className={`nl-panel ${styles.budget}`}>
          <div className={styles.summary}>
            <h3>Your envelopes</h3><span>Sample budget</span>
          </div>
          <p>Money left</p>
          <strong>{money(total)}</strong>
          <ul>
            {envelopes.map(({ icon: Icon, name, amount, target }) => (
              <li key={name}>
                <Icon size={19} aria-hidden="true" />
                <div>
                  <span>{name} <b>{money(amount)}</b></span>
                  <div className="nl-envelope-meter" aria-hidden="true">
                    <span style={{ width: `${amount / target * 100}%` }} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
