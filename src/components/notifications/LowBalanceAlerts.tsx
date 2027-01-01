"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Bell } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { useResourceVersion } from "@/components/new-look/use-resource-version";
import { useBudgets } from "@/hooks/use-budgets";
import { budgetRequest, BudgetRequestError } from "@/lib/budget-request";
import { formatCurrency } from "@/lib/utils";
import type { NotificationPreferences } from "@/lib/notifications/types";
import {
  balanceKey, lowBalanceEnabled, lowBalanceThreshold, LOW_BALANCE,
  type BalanceChoice, type BalanceTarget,
} from "@/lib/notifications/low-balance";

const endpoint = `/api/notifications/preferences/${LOW_BALANCE}`;
type Item = BalanceTarget & { name: string };
type Preference = { preferences: NotificationPreferences; budgetId: number; userId: string };

function Placeholder() {
  return <div className="flex items-center justify-between gap-3 py-2" role="status" aria-label="Loading alert settings">
    <Skeleton className="h-4 w-1/2 motion-reduce:animate-none" />
    <Skeleton className="h-5 w-8 rounded-full motion-reduce:animate-none" />
  </div>;
}

function AlertSwitch({ item, label, checked, disabled, pending, onChange }: {
  item: Item; label: string; checked: boolean; disabled?: boolean; pending: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  return <div className="flex min-h-11 items-center justify-between gap-3">
    <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer py-2 text-sm font-medium [overflow-wrap:anywhere]">{label}</label>
    {pending && <span role="status" className="text-xs text-muted-foreground">Saving…</span>}
    <Switch id={id} aria-label={`${item.kind === "card" ? "Low available credit" : "Low balance"} alerts for ${item.name}`}
      checked={checked} disabled={disabled || pending} aria-busy={pending} onCheckedChange={onChange} />
  </div>;
}

function Retry({ message, retry }: { message: string; retry: () => void }) {
  return <div role="alert" className="text-sm">{message}{" "}
    <button type="button" className="font-medium underline" onClick={retry}>Reload alerts</button>
  </div>;
}

type ListProps = {
  pref: NotificationPreferences; userId: string; disabled: boolean;
  onChange: (choice: BalanceChoice) => Promise<string | undefined>;
};

export function LowBalanceList(props: ListProps) {
  const { current, loaded, failed, load, person } = useBudgets();
  if (failed) return <Retry message="We couldn’t load your budget." retry={load} />;
  if (!loaded) return <Placeholder />;
  if (!current) return <p className="text-sm text-muted-foreground">Open a budget to choose accounts and cards.</p>;
  if (person !== props.userId) return <p role="alert">Your login changed. Reload this page.</p>;
  return <BudgetList key={`${person}:${current.accountId}`} {...props}
    budgetId={current.accountId} budgetName={current.accountName} />;
}

function BudgetList({ pref, disabled, onChange, budgetId, budgetName }: ListProps & { budgetId: number; budgetName: string }) {
  const version = useResourceVersion("balances");
  const [items, setItems] = useState<Item[]>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState("");
  const [failure, setFailure] = useState<{ key: string; message: string }>();
  useEffect(() => {
    let active = true;
    setError(false);
    type Row = { id: number; name: string };
    Promise.all([budgetRequest<Row[]>("/api/accounts"), budgetRequest<Row[]>("/api/credit-cards")])
      .then(([accounts, cards]) => {
        if (active) setItems([
          ...accounts.map(({ id, name }) => ({ id, name, kind: "account" as const })),
          ...cards.map(({ id, name }) => ({ id, name, kind: "card" as const })),
        ]);
      }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [version, retry]);

  return <div className="space-y-3">
    <div>
      <h4 className="text-sm font-medium [overflow-wrap:anywhere]">Accounts and cards in {budgetName}</h4>
      <p className="text-sm text-muted-foreground">Only your alerts change. For cards, we check available credit.</p>
      {!pref.inAppEnabled && !pref.emailEnabled &&
        <p className="text-sm text-muted-foreground">Alerts are paused. Turn on email or push notifications to receive them.</p>}
    </div>
    {error && <Retry message="We couldn’t refresh your accounts and cards." retry={() => setRetry(r => r + 1)} />}
    {!items && !error && <><Placeholder /><Placeholder /></>}
    {items?.length === 0 && <p className="text-sm text-muted-foreground">This budget has no accounts or cards yet.</p>}
    {(["account", "card"] as const).map(kind => {
      const rows = items?.filter(item => item.kind === kind);
      return rows?.length ? <fieldset key={kind} className="min-w-0 rounded-xl border px-4 pb-1">
        <legend className="px-1 text-xs font-medium text-muted-foreground">{kind === "card" ? "Credit cards" : "Bank and cash accounts"}</legend>
        <div className="divide-y">{rows.map(item => <div key={item.id}><AlertSwitch item={item} label={item.name}
          checked={lowBalanceEnabled(pref.settings, budgetId, item)} pending={pending === balanceKey(item)}
          disabled={disabled || !!pending || error} onChange={async enabled => {
            const key = balanceKey(item);
            setFailure(undefined);
            setPending(key);
            try {
              const message = await onChange({ budgetId, kind, id: item.id, enabled });
              if (message) setFailure({ key, message });
            } finally { setPending(""); }
          }} />
          {failure?.key === balanceKey(item) && <p className="pb-2 text-sm text-destructive" role="alert">{failure.message}</p>}
        </div>)}</div>
      </fieldset> : null;
    })}
  </div>;
}

export function LowBalanceDetail({ item }: { item: Item }) {
  const modern = usePathname().startsWith("/new");
  const version = useResourceVersion("settings");
  const [data, setData] = useState<Preference>();
  const [pending, setPending] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const request = useRef(0);
  const busy = useRef(false);
  const card = item.kind === "card";
  useEffect(() => {
    const id = ++request.current;
    if (busy.current) return;
    setError("");
    if (retry) setReloading(true);
    budgetRequest<Preference>(endpoint).then(next => {
      if (id !== request.current) return;
      if (!next.budgetId || !next.userId || !next.preferences) throw new Error();
      setData(next);
    }).catch(() => {
      if (id === request.current) setError("We couldn’t load your alert settings.");
    }).finally(() => { if (id === request.current) setReloading(false); });
    return () => { request.current++; };
  }, [version, retry]);

  async function save(enabled: boolean) {
    if (!data || busy.current) return;
    busy.current = true;
    request.current++;
    setPending(true);
    setError("");
    try {
      const saved = await budgetRequest<Pick<NotificationPreferences, "settings" | "revision">>(endpoint, {
        expectedUserId: data.userId, expectedRevision: data.preferences.revision ?? null,
        lowBalanceChoice: { kind: item.kind, id: item.id, budgetId: data.budgetId, enabled },
      }, "PATCH");
      setData({ ...data, preferences: { ...data.preferences, settings: saved.settings, revision: saved.revision } });
    } catch (err) {
      setError(err instanceof BudgetRequestError ? err.message : "We couldn’t save your alert.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const pref = data?.preferences;
  return <section className={modern ? "nl-panel p-5" : "rounded-xl border bg-card p-5"}>
    <div className="flex items-center gap-2 font-semibold"><Bell size={17} aria-hidden />Your alerts</div>
    {data && pref ? <>
      <AlertSwitch item={item} label={card ? "Low available credit" : "Low balance"}
        checked={lowBalanceEnabled(pref.settings, data.budgetId, item)} pending={pending} disabled={!!error || reloading} onChange={save} />
      <p className="text-sm text-muted-foreground">
        {pref.emailEnabled || pref.inAppEnabled
          ? `Alert me when ${card ? "available credit" : "the balance"} falls below ${formatCurrency(lowBalanceThreshold(pref.settings))}. `
          : "Alerts are paused. Turn on email or push notifications to receive them. "}
        <Link className="underline underline-offset-2" href={modern ? "/new/settings/notifications" : "/settings/notifications"}>Notification settings</Link>
      </p>
    </> : !error && <Placeholder />}
    {reloading && <p role="status" className="text-sm">Reloading alerts…</p>}
    {error && <Retry message={error} retry={() => setRetry(r => r + 1)} />}
  </section>;
}
