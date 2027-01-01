"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { AdminUserDetail } from "@/app/api/admin/users/[id]/route";

const dates = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
const times = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
const day = (iso?: string | null) => iso ? <time dateTime={iso}>{dates.format(new Date(iso))}</time> : "—";

export function AdminUserDetailView({ userId }: { userId: string }) {
  const params = useSearchParams();
  const back = new URLSearchParams();
  for (const key of ["page", "filter", "admins"]) {
    const value = params.get(key);
    if (value) back.set(key, value);
  }
  const [user, setUser] = useState<AdminUserDetail>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setUser(undefined);
    setError("");
    async function load() {
      try {
        const response = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
          signal: controller.signal, cache: "no-store",
        });
        if (response.status === 404) {
          if (!controller.signal.aborted) setError("User not found.");
          return;
        }
        if (!response.ok) throw new Error("Unable to load user");
        const detail = await response.json();
        if (!controller.signal.aborted) setUser(detail);
      } catch {
        if (!controller.signal.aborted) setError("We couldn’t load this user.");
      }
    }
    void load();
    return () => controller.abort();
  }, [userId, retry]);

  return (
    <>
      <div>
        <Link className="nl-secondary" href={back.size ? `/admin/users?${back}` : "/admin/users"}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to users
        </Link>
      </div>
      {error ? (
        <section className="nl-panel ar-panel" role="alert">
          <p>{error}</p>
          <button className="nl-secondary" onClick={() => { setError(""); setRetry(n => n + 1); }}>Try again</button>
        </section>
      ) : user?.id === userId ? <Details user={user} /> : (
        <div className="grid gap-4" role="status" aria-busy="true">
          <span className="sr-only">Loading user…</span>
          {[4, 2, 5].map(rows => (
            <div key={rows} className="nl-panel ar-panel grid gap-4" aria-hidden="true">
              <span className="nl-skeleton h-6 w-56" />
              {Array.from({ length: rows }, (_, index) => <span key={index} className="nl-skeleton h-5 w-full" />)}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function Details({ user }: { user: AdminUserDetail }) {
  const { today, allTime, totalRequests } = user.aiUsage;
  const tools = Array.from(new Set([...Object.keys(today), ...Object.keys(allTime)]));
  return (
    <>
      <section className="nl-panel ar-panel">
        <h1 className="break-all">{user.email || "No email"}</h1>
        <p className="break-all">{user.isAdmin && "Admin · "}{user.id}</p>
        <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div><dt className="nl-muted">Email verified</dt><dd>{user.emailConfirmedAt ? day(user.emailConfirmedAt) : "No"}</dd></div>
          <div><dt className="nl-muted">Joined</dt><dd>{day(user.createdAt)}</dd></div>
          <div><dt className="nl-muted">Last sign-in</dt><dd>{user.lastSignInAt ? times.format(new Date(user.lastSignInAt)) : "Never"}</dd></div>
          <div><dt className="nl-muted">Setup</dt><dd>{user.wizardCompleted ? "Complete" : "No completion recorded"}</dd></div>
          {user.birthYear != null && <div><dt className="nl-muted">Birth year</dt><dd>{user.birthYear}</dd></div>}
        </dl>
      </section>
      <section className="nl-panel ar-panel">
        <h2>Budgets and subscriptions</h2>
        <p>Each budget uses its owner’s plan.</p>
        {user.accounts.length ? (
          <div className="ar-scroll">
            <table className="ar-table" aria-label="Budgets and subscriptions">
              <thead><tr><th>Budget</th><th>Role</th><th>Plan</th><th>Status</th><th>Trial end</th><th>Period end</th></tr></thead>
              <tbody>{user.accounts.map(({ id, name, isOwner, subscription }) => (
                <tr key={id}>
                  <th scope="row">{name}</th><td>{isOwner ? "Owner" : "Member"}</td>
                  <td>{subscription?.tier === "premium" ? "Premium" : "Free"}</td>
                  <td>{subscription?.status.replaceAll("_", " ") ?? "—"}</td>
                  <td>{day(subscription?.trialEnd)}</td><td>{day(subscription?.currentPeriodEnd)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p>No budgets.</p>}
      </section>
      <section className="nl-panel ar-panel">
        <h2>AI usage</h2>
        <p>{totalRequests.toLocaleString("en-US")} requests in all. Today starts at midnight UTC.</p>
        <div className="ar-scroll">
          <table className="ar-table" aria-label="AI requests by feature">
            <thead><tr><th>Feature</th><th>Today</th><th>Daily limit</th><th>All time</th></tr></thead>
            <tbody>{tools.map(tool => (
              <tr key={tool}>
                <th scope="row" className="capitalize">{tool.replaceAll("_", " ")}</th>
                <td>{today[tool]?.used ?? 0}</td><td>{today[tool]?.limit ?? "—"}</td>
                <td>{(allTime[tool] ?? 0).toLocaleString("en-US")}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>
    </>
  );
}
