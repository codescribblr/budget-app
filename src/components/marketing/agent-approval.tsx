"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, X } from "lucide-react";
import type { AuthorizationParams } from "@/lib/agents/oauth";
import { AccountTitle } from "./account-layout";
import { Action } from "./auth-controls";
import styles from "./account.module.css";

type Budget = { id: number; name: string; available: boolean };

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
  const [budgetId, setBudgetId] = useState(available[0]?.id);
  const [canWrite, setCanWrite] = useState(false);
  const [pending, setPending] = useState<"allow" | "deny" | null>(null);
  const [error, setError] = useState("");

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
        body: JSON.stringify({ params, allow, budgetId, canWrite }),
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
        <strong>{appName}</strong> wants to use your budget. You’ll go back to{" "}
        <strong>{isThisComputer(returnHost) ? "an app on this computer" : returnHost}</strong> when you’re done.
      </p>
      <form className={`${styles.stack} ${styles.choices}`} onSubmit={(event) => { event.preventDefault(); void answer(true); }}>
        {error && <div role="alert" className={styles.error}>{error}</div>}
        {available.length ? (
          <fieldset className={styles.budgets} disabled={!!pending}>
            <legend>{budgets.length > 1 ? "Which budget?" : "Your budget"}</legend>
            {budgets.map((budget) => (
              <label key={budget.id}>
                <input type="radio" name="budget" value={budget.id} checked={budget.id === budgetId}
                  disabled={!budget.available} onChange={() => setBudgetId(budget.id)} />
                <span>{budget.name}</span>
                {!budget.available && <small>Needs Premium</small>}
              </label>
            ))}
          </fieldset>
        ) : (
          <div className={styles.panel}>
            <h2>{budgets.length ? "This needs Premium" : "You don’t own a budget yet"}</h2>
            <p>{budgets.length
              ? "Connecting an AI agent is part of Premium. Upgrade, then start again from the app."
              : "Only a budget’s owner can connect an AI agent. Ask the owner to do it from their account."}</p>
          </div>
        )}
        {available.length > 0 && (
          <fieldset className={styles.budgets} disabled={!!pending}>
            <legend>What can it do?</legend>
            <label>
              <input type="radio" name="access" checked={!canWrite} onChange={() => setCanWrite(false)} />
              <span>Only read</span>
            </label>
            <label>
              <input type="radio" name="access" checked={canWrite} onChange={() => setCanWrite(true)} />
              <span>Read and make changes</span>
            </label>
          </fieldset>
        )}
        <ul className={styles.access}>
          <li><Check size={17} aria-hidden />It can see balances, envelopes, transactions, income, bills, goals and net worth.</li>
          {canWrite && <li><Check size={17} aria-hidden />It can change transactions, envelopes, balances, income and goals, move money between envelopes, and upload statements. You can see every change in Settings.</li>}
          <li className={styles.cannot}><X size={17} aria-hidden />{canWrite ? "It can’t delete anything or move real money." : "It can’t change your budget or move money."}</li>
        </ul>
        <p className={`${styles.aside} ${styles.plain}`}>
          Only allow this if you just started connecting it yourself. What it reads is sent to the company that runs it.
          You can change this or disconnect it any time in Settings.
        </p>
        {available.length > 0
          ? <Action busy={pending === "allow"} pending="Connecting…" disabled={!!pending}>Allow</Action>
          : budgets.length > 0 && <Link href="/settings/subscription" className={styles.action}>See Premium</Link>}
        <Action type="button" outline busy={pending === "deny"} pending="Going back…" disabled={!!pending}
          onClick={() => void answer(false)}>Don’t allow</Action>
      </form>
    </>
  );
}
