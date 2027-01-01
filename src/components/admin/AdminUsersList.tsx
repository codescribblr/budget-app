"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { NativeSelect } from "@/components/new-look/native-select";
import {
  directoryFilters, personalPlan, type AdminUserListItem, type DirectoryFilter,
} from "@/lib/admin-reports/users";

const perPage = 50;
const dates = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
const day = (value: string) => <time dateTime={value}>{dates.format(new Date(value))}</time>;
const columns = ["User", "Verified", "Setup", "Personal plan", "Joined", "Last sign-in"];

function Plan({ user }: { user: AdminUserListItem }) {
  const end = user.isTrialing ? user.trialEnd : user.subscriptionEnd;
  const label = user.isTrialing ? "Trial ends" : user.cancelAtPeriodEnd ? "Ends" : "Period ends";
  return (
    <>
      {personalPlan(user)}
      {end && user.isPremium && <div className="nl-muted">{label} {day(end)}</div>}
    </>
  );
}

function DirectoryRows({ users, back }: { users: AdminUserListItem[]; back: string }) {
  if (!users.length) return <tr><td colSpan={columns.length}>No users match these filters.</td></tr>;
  return users.map(user => (
    <tr key={user.id}>
      <th scope="row">
        <Link className="underline underline-offset-4 break-all" href={`/admin/users/${user.id}?${back}`}>
          {user.email || "No email"}
        </Link>
        {user.isAdmin && <span className="ml-2 text-xs">Admin</span>}
        <div className="nl-muted font-mono text-xs break-all">{user.id}</div>
      </th>
      <td>{user.verified ? "Yes" : "No"}</td>
      <td>{user.wizardCompleted ? "Complete" : "—"}</td>
      <td><Plan user={user} /></td>
      <td>{day(user.createdAt)}</td>
      <td>{user.lastSignInAt ? day(user.lastSignInAt) : "Never"}</td>
    </tr>
  ));
}

type Result = { key: string; users: AdminUserListItem[]; total: number };

export function AdminUsersList() {
  const params = useSearchParams();
  const selected = params.get("filter") ?? "all";
  const filter = Object.hasOwn(directoryFilters, selected) ? selected as DirectoryFilter : "all";
  const admins = params.get("admins") === "exclude" ? "exclude" : "include";
  const pageValue = Number(params.get("page"));
  const page = Number.isInteger(pageValue) && pageValue > 0 && pageValue <= 2_147_483_647 ? pageValue : 1;
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const pendingSearch = input.trim() !== search;
  const key = new URLSearchParams({ page: String(page), perPage: String(perPage), search, filter, admins }).toString();
  const failed = !pendingSearch && error === key;
  const data = !pendingSearch && result?.key === key ? result : undefined;
  const loading = !data && !failed;

  // Keep email searches out of navigation history and links to user details.
  const back = new URLSearchParams({ filter, admins, page: search ? "1" : String(page) });
  function change(query: { filter?: string; admins?: string; page?: number }) {
    const next = new URLSearchParams({
      filter: query.filter ?? filter, admins: query.admins ?? admins, page: String(query.page ?? 1),
    });
    window.history.replaceState(null, "", `/admin/users?${next}`);
  }

  useEffect(() => {
    const timer = setTimeout(() => setSearch(input.trim()), 250);
    return () => clearTimeout(timer);
  }, [input]);

  useEffect(() => {
    if (pendingSearch) return;
    const controller = new AbortController();
    setError(undefined);
    setResult(undefined);
    async function load() {
      try {
        const response = await fetch(`/api/admin/users?${key}`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Could not load users");
        const { users, total } = await response.json();
        if (!controller.signal.aborted) setResult({ key, users, total });
      } catch {
        if (!controller.signal.aborted) setError(key);
      }
    }
    void load();
    return () => controller.abort();
  }, [key, pendingSearch, retry]);

  const totalPages = data ? Math.max(1, Math.ceil(data.total / perPage)) : 1;
  return (
    <section className="nl-panel ar-panel">
      <h1>Users</h1>
      <p>Plans belong to the person who owns a budget. Setup includes completed guided and classic setups.</p>
      <div className="mb-5 grid gap-3 text-sm md:grid-cols-2 xl:grid-cols-3">
        <label className="grid min-w-0 gap-1">
          Search by email or ID
          <input type="search" maxLength={320} className="min-w-0" value={input}
            onChange={event => {
              setInput(event.target.value);
              if (page !== 1) change({ page: 1 });
            }} />
        </label>
        <label className="grid min-w-0 gap-1">
          Show
          <NativeSelect value={filter} onChange={event => change({ filter: event.target.value })}>
            {Object.entries(directoryFilters).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </NativeSelect>
        </label>
        <label className="grid min-w-0 gap-1">
          Admins
          <NativeSelect value={admins} onChange={event => change({ admins: event.target.value })}>
            <option value="include">Include admins</option>
            <option value="exclude">Exclude admins</option>
          </NativeSelect>
        </label>
      </div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span role="status" className="text-sm">
          {loading ? "Loading users…" : data && `${data.total.toLocaleString("en-US")} ${data.total === 1 ? "user" : "users"} · Page ${page} of ${totalPages}`}
        </span>
        {(page > 1 || totalPages > 1) && (
          <div className="flex gap-2">
            <button className="nl-secondary" disabled={page <= 1 || loading}
              onClick={() => change({ page: Math.min(page - 1, totalPages) })}>Previous</button>
            <button className="nl-secondary" disabled={loading || page >= totalPages}
              onClick={() => change({ page: page + 1 })}>Next</button>
          </div>
        )}
      </div>
      {failed ? (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          We couldn’t load users.
          <button className="nl-secondary" onClick={() => { setError(undefined); setRetry(n => n + 1); }}>Try again</button>
        </div>
      ) : (
        <div className="ar-scroll" aria-busy={loading}>
          <table className="ar-table" aria-label="Users">
            <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
            <tbody>
              {data ? <DirectoryRows users={data.users} back={back.toString()} /> : Array.from({ length: 8 }, (_, index) => (
                <tr key={index} aria-hidden="true">
                  {columns.map((column, col) => <td key={column}><span className="nl-skeleton" style={{ height: col ? 16 : 38, width: col ? 76 : 180 }} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
