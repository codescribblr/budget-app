"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, X } from "lucide-react";
import type { AuthorizationParams } from "@/lib/agents/oauth";
import type { AgentAccess } from "@/lib/external-api/scopes";
import { AccountTitle } from "./account-layout";
import { Action } from "./auth-controls";
import styles from "./account.module.css";

type Budget = { id: number; name: string; available: boolean };

const ACCESS: { value: AgentAccess; label: string; can: string | null; cannot: string }[] = [
  { value: "read", label: "Only read", can: null, cannot: "It can’t change your budget or move money." },
  {
    value: "upload",
    label: "Read, update balances and upload",
    can: "It can update balances and upload transactions, which wait until you review them. You can see every change in Settings.",
    cannot: "It can’t put transactions in envelopes, delete anything or move money.",
  },
  {
    value: "change",
    label: "Read and make changes",
    can: "It can change transactions, envelopes, balances, income and goals, move money between envelopes, and upload statements. You can see every change in Settings.",
    cannot: "It can’t delete anything or move real money.",
  },
];

const isThisComputer = (host: string) => ["localhost", "127.0.0.1", "[::1]"].includes(host);

export function AgentProblem({ message }: { message: string }) {
  return (
    <>
      <AccountTitle accent="connect">This app can’t</AccountTitle>
      <p className={styles.lead}>{message} Go back to the app and start again. Nothing was shared.</p>
      <Link href="/dashboard" className={styles.action}>Open my budget</Link>
    </>
  );
}

export function AgentApproval({ appName, returnHost, params, budgets }: {
  appName: string;
  /** Where the browser goes next. Unlike the name, an app can't make this up. */
  returnHost: string;
  params: AuthorizationParams;
  budgets: Budget[];
}) {
  const available = budgets.filter((budget) => budget.available);
  const [picked, setPicked] = useState(available.slice(0, 1).map(({ id }) => id));
  const [access, setAccess] = useState<AgentAccess>("read");
  const [pending, setPending] = useState<"allow" | "deny" | null>(null);
  const [error, setError] = useState("");

  const chosen = ACCESS.find((option) => option.value === access)!;

  // Coming back with the browser's Back button restores this page as it was left.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => { if (event.persisted) setPending(null); };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  async function answer(allow: boolean) {
    if (pending) return;
    setPending(allow ? "allow" : "deny");
    setError("");
    try {
      const response = await fetch("/api/agents/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ params, allow, budgetIds: picked, access }),
      });
      const data = await response.json();
      if (response.ok) {
        // Leave by script. Google's sign-in hops twice, which a form post can block.
        window.location.assign(data.url);
        return;
      }
      setError(data.error || "We couldn’t connect this app. Try again.");
    } catch {
      setError("We couldn’t reach Jarback. Check your connection and try again.");
    }
    setPending(null);
  }

  return (
    <>
      <AccountTitle accent="budget?">Share your</AccountTitle>
      <p className={styles.lead}>
        <strong>{appName}</strong> wants to use {available.length > 1 ? "your budgets" : "your budget"}. You’ll go back to{" "}
        <strong>{isThisComputer(returnHost) ? "an app on this computer" : returnHost}</strong> when you’re done.
      </p>
      <form className={`${styles.stack} ${styles.choices}`} onSubmit={(event) => { event.preventDefault(); void answer(true); }}>
        {error && <div role="alert" className={styles.error}>{error}</div>}
        {available.length ? (
          <fieldset className={styles.budgets} disabled={!!pending}>
            <legend>{budgets.length > 1 ? "Which budgets? Choose at least one." : "Your budget"}</legend>
            {budgets.map((budget) => (
              <label key={budget.id}>
                <input type={budgets.length > 1 ? "checkbox" : "radio"} name="budget" value={budget.id} checked={picked.includes(budget.id)}
                  disabled={!budget.available} onChange={() => setPicked((ids) => budgets.length < 2 ? ids : ids.includes(budget.id) ? ids.filter((id) => id !== budget.id) : [...ids, budget.id])} />
                <span>{budget.name}</span>
                {!budget.available && <small>Needs Premium</small>}
              </label>
            ))}
            {picked.length > 1 && <p className={styles.note}>It has to say which one it means every time, so your budgets don’t get mixed up.</p>}
          </fieldset>
        ) : (
          <div className={styles.panel}>
            <h2>{budgets.length ? "This needs Premium" : "You don’t own a budget yet"}</h2>
            <p>{budgets.length
              ? "Connecting an AI agent is part of Premium. Upgrade, then start again from the app."
              : "Only a budget’s owner can connect an AI agent. Ask the owner to do it from their login."}</p>
          </div>
        )}
        {available.length > 0 && (
          <fieldset className={styles.budgets} disabled={!!pending}>
            <legend>{picked.length > 1 ? "What can it do in each of them?" : "What can it do?"}</legend>
            {ACCESS.map((option) => (
              <label key={option.value}>
                <input type="radio" name="access" value={option.value} checked={option.value === access} onChange={() => setAccess(option.value)} />
                <span>{option.label}</span>
              </label>
            ))}
          </fieldset>
        )}
        <ul className={styles.access}>
          <li><Check size={17} aria-hidden />It can see balances, envelopes, transactions, income, bills, goals and net worth.</li>
          {chosen.can && <li><Check size={17} aria-hidden />{chosen.can}</li>}
          <li className={styles.cannot}><X size={17} aria-hidden />{chosen.cannot}</li>
        </ul>
        <p className={`${styles.aside} ${styles.plain}`}>
          Only allow this if you just started connecting it yourself. What it reads is sent to the company that runs it.
          You can change this or disconnect it any time in Settings.
        </p>
        {available.length > 0
          ? <Action busy={pending === "allow"} pending="Connecting…" disabled={!!pending || !picked.length}>Allow</Action>
          : budgets.length > 0 && <Link href="/settings/subscription" className={styles.action}>See Premium</Link>}
        <Action type="button" outline busy={pending === "deny"} pending="Going back…" disabled={!!pending}
          onClick={() => void answer(false)}>Don’t allow</Action>
      </form>
    </>
  );
}
