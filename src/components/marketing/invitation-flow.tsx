"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { AccountSkeleton, AccountTitle } from "./account-layout";
import { Action } from "./auth-controls";
import styles from "./account.module.css";

type Invitation = {
  account: { id: number; name: string; ownerEmail?: string | null };
  role: string;
  userHasOwnAccount?: boolean;
  hasOtherAccounts?: boolean;
  alreadyMember?: boolean;
};

type Choice = Invitation & { token: string };

async function openBudget(accountId: number) {
  const response = await fetch("/api/budget-accounts/switch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accountId }),
  });
  if (!response.ok) throw new Error("Could not open budget");
  // Reload permissions and account data after switching.
  window.location.assign("/dashboard");
}

function BudgetDetails({ invitation: { account, role } }: { invitation: Invitation }) {
  return (
    <>
      <h2>{account.name}</h2>
      {account.ownerEmail && <p>Owned by {account.ownerEmail}</p>}
      <p>{role === "viewer" ? "You can view this budget." : "You can view and edit this budget."}</p>
    </>
  );
}

function unavailableMessage(status: number, error?: string) {
  if (status === 403) return error || "Log in with the email address that received this invitation.";
  if (status === 404 || error?.toLowerCase().includes("expired")) {
    return "This link has expired or has already been used. If you still need access, ask the budget owner for a new invitation.";
  }
  return "We couldn’t check your invitations. Check your connection and try again.";
}

export function InvitationFlow({ token }: { token?: string }) {
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const [invitation, setInvitation] = useState<Invitation>();
  const [choices, setChoices] = useState<Choice[]>();
  const [budgetName, setBudgetName] = useState("My Budget");
  const [error, setError] = useState("");
  const [pending, setPending] = useState<"create" | "accept" | "open" | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [budgetToOpen, setBudgetToOpen] = useState<number>();
  const path = token ? `/api/invitations/${encodeURIComponent(token)}` : "/api/invitations/my-invitations";

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const { data: { user } } = await createClient().auth.getUser();
      if (signal.aborted) return;
      if (!user && !token) {
        router.replace("/login?redirectTo=/invitations/choose");
        return;
      }
      const response = await fetch(user ? path : `${path}/check`, { signal });
      const data = await response.json();
      if (signal.aborted) return;
      if (!response.ok) {
        setError(unavailableMessage(response.status, data.error));
        return;
      }
      if (!user && token) {
        const next = `redirectTo=/invite/${encodeURIComponent(token)}`;
        router.replace(data.userExists ? `/login?${next}` : `/signup?${next}&email=${encodeURIComponent(data.email)}`);
      } else if (!token) {
        if (!data.invitations?.length) {
          router.replace("/dashboard");
          return;
        }
        setBudgetName(user?.email?.split("@")[0] || "My Budget");
        setChoices(data.invitations);
      } else if (data.alreadyMember) {
        setBudgetToOpen(data.account.id);
        setPending("open");
        try {
          await openBudget(data.account.id);
        } catch {
          setPending(null);
          setError("You’re already a member, but we couldn’t open this budget. Try again.");
        }
      } else {
        setInvitation(data);
      }
    }
    load().catch(() => {
      if (!signal.aborted) setError(unavailableMessage(500));
    });
    return () => controller.abort();
  }, [attempt, path, router, token]);

  useEffect(() => {
    if (accepted) {
      const timer = window.setTimeout(() => window.location.assign("/dashboard"), 2000);
      return () => window.clearTimeout(timer);
    }
  }, [accepted]);

  async function accept() {
    if (pending) return;
    setPending("accept");
    setError("");
    try {
      const response = await fetch(`${path}/accept`, { method: "POST" });
      if (response.ok) {
        setAccepted(true);
        return;
      }
      const data = await response.json();
      setError(data.error || "We couldn’t accept this invitation. Please try again.");
    } catch {
      setError("We couldn’t accept this invitation. Please try again.");
    }
    setPending(null);
  }

  async function createOrOpen() {
    if (pending) return;
    setError("");
    let id = budgetToOpen;
    try {
      if (id === undefined) {
        setPending("create");
        const response = await fetch("/api/budget-accounts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: budgetName }),
        });
        const data = await response.json();
        if (!response.ok) {
          setError(data.error || "We couldn’t create your budget. Please try again.");
          setPending(null);
          return;
        }
        // Retry only the switch if the budget was already created.
        id = data.account.id as number;
        setBudgetToOpen(id);
      }
      setPending("open");
      await openBudget(id);
    } catch {
      setError(id === undefined ? "We couldn’t create your budget. Please try again." : "We couldn’t open your budget. Please try again.");
      setPending(null);
    }
  }

  if (budgetToOpen !== undefined) {
    return (
      <>
        <AccountTitle accent="ready.">Your budget is</AccountTitle>
        <p className={styles.lead} role="status">{error || "Opening your budget…"}</p>
        <Action type="button" busy={!!pending} pending="Opening…" onClick={createOrOpen}>Open budget</Action>
      </>
    );
  }

  if (!invitation && !choices) {
    if (!error) return <AccountSkeleton invitation />;
    return (
      <>
        <AccountTitle accent="unavailable.">Invitation</AccountTitle>
        <p role="alert" className={styles.lead}>{error}</p>
        <div className={styles.stack}>
          <Link className={styles.action} href="/dashboard">Go to my budget <ArrowRight size={18} aria-hidden /></Link>
          <button className={`${styles.action} ${styles.outline}`} onClick={() => { setError(""); setAttempt(attempt + 1); }}>Try again</button>
          <Link className={styles.aside} href="/login">Back to login</Link>
        </div>
      </>
    );
  }

  if (accepted) {
    return (
      <>
        <AccountTitle accent="in!">You’re</AccountTitle>
        <p className={styles.lead} role="status">You’ve joined <strong>{invitation?.account.name}</strong>. Opening your budget…</p>
        <Link className={styles.action} href="/dashboard">Go to my budget</Link>
      </>
    );
  }

  return (
    <>
      {choices ? <AccountTitle accent="budget.">Choose a</AccountTitle> : <AccountTitle accent="invited.">You’re</AccountTitle>}
      <p className={styles.lead}>{choices ? "Join a shared budget or start your own." : "Review the budget and your access before you join."}</p>
      <div className={choices ? `${styles.stack} ${styles.choices}` : styles.stack}>
        {choices?.map(option => (
          <section key={option.token} className={styles.panel}>
            <BudgetDetails invitation={option} />
            <Link className={styles.action} href={`/invite/${encodeURIComponent(option.token)}`} aria-label={`Review invitation to ${option.account.name}`}>Review invitation <ArrowRight size={18} aria-hidden /></Link>
          </section>
        ))}
        {invitation && (
          <section className={styles.panel}>
            <BudgetDetails invitation={invitation} />
            <Action type="button" busy={pending === "accept"} pending="Accepting…" disabled={!!pending} onClick={accept}>Accept invitation</Action>
          </section>
        )}
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {invitation?.userHasOwnAccount || invitation?.hasOtherAccounts ? (
          <Link className={`${styles.action} ${styles.outline}`} href="/account-selection">Choose another budget</Link>
        ) : (
          <Action outline type="button" busy={pending === "create"} pending="Creating budget…" disabled={!!pending} onClick={createOrOpen}>Create my own budget</Action>
        )}
        <p className={styles.aside}>You can also accept an invitation later from the account switcher.</p>
      </div>
    </>
  );
}
