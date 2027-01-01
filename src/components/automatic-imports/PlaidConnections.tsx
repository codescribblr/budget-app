"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import {
  Bell,
  ChevronDown,
  ChevronRight,
  Landmark,
  Download,
  Link2,
  Pause,
  Play,
  RefreshCw,
  Settings2,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { plaidAccountLabel } from "@/lib/plaid/account-label";
import type { Kind } from "@/lib/plaid/account-types";
import { staleBalances, type BalanceSnapshot } from "@/lib/plaid/balance-age";
import { Button } from "@/components/ui/button";
import { useInterfacePath } from "@/hooks/use-interface-path";
import { useAccountClock } from "@/components/new-look/account-update-time";
import { SkeletonRows } from "@/components/new-look/skeleton-sections";
import { useResourceVersion } from "@/components/new-look/use-resource-version";

import PlaidAccountEditor, { type Mapping } from "./PlaidAccountEditor";

type Item = {
  id: string;
  institution: string;
  revision: string;
  status: string;
  lifecycle: "active" | "paused" | "disconnecting";
  code: string | null;
  lastSuccess: string | null;
  mappings: Mapping[];
};
interface State {
  available: boolean;
  budget: number;
  items: Item[];
  targets: { id: number; name: string; kind: Kind }[];
  session: {
    id: string;
    phase: string;
    repair: string | null;
    message: string | null;
  } | null;
}
const endpoint = "/api/automatic-imports/plaid";
const statusText: Record<string, string> = {
  mapping: "Match each bank account to an account in your budget.",
  retry: "The bank is temporarily unavailable. We’ll retry automatically.",
  connected: "Connected",
  reconnect: "Bank sign-in needs attention.",
};

function IconAction({
  label,
  icon: Icon,
  onClick,
  disabled,
  danger,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      title={label}
      aria-label={label}
      className={danger ? "text-destructive" : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
    </Button>
  );
}

function BalanceTime({ snapshot }: { snapshot: BalanceSnapshot }) {
  const at = snapshot.asOf ?? snapshot.since;
  if (!at) return " · Bank update time unavailable";
  return (
    <>
      {snapshot.asOf ? " · As of " : " · Unchanged since "}
      <time dateTime={at}>
        {new Date(at).toLocaleString(undefined, {
          dateStyle: "medium",
          timeStyle: "short",
        })}
      </time>
    </>
  );
}

export default function PlaidConnections() {
  const path = useInterfacePath();
  const [data, setData] = useState<State | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<Item | null>(null);
  const [specific, setSpecific] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Item | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [openBank, setOpenBank] = useState<string | null | undefined>(
    undefined,
  );
  const version = useResourceVersion("settings", "imports");
  const now = useAccountClock();
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const r = await fetch(endpoint, { cache: "no-store", signal });
      if (!r.ok) throw Error("Could not load bank connections.");
      const next: State = await r.json();
      if (!signal?.aborted) {
        setData(next);
        setError("");
      }
    } catch (e) {
      if (!signal?.aborted)
        setError(
          e instanceof Error ? e.message : "Could not load bank connections.",
        );
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [version, load]);
  useEffect(() => {
    const s = data?.session;
    if (!s || !data?.available) return;
    const returnId = new URLSearchParams(location.search).get("plaidReturn");
    if (returnId && returnId !== s.id) {
      setError("This sign-in belongs to a different session or budget.");
      return;
    }
    const clearReturn = () => {
      if (!returnId) return;
      const url = new URL(location.href);
      url.searchParams.delete("plaidReturn");
      history.replaceState(null, "", url);
    };
    if (!["open", "exchanging", "starting"].includes(s.phase)) {
      clearReturn();
      return;
    }
    const controller = new AbortController();
    const check = async () => {
      try {
        const r = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "finish",
            budget: data.budget,
            session: s.id,
          }),
          signal: controller.signal,
        });
        if (!r.ok) throw Error();
        const result = await r.json();
        if (["complete", "ended", "uncertain"].includes(result.phase)) {
          clearReturn();
          await load(controller.signal);
        }
      } catch {
        if (!controller.signal.aborted)
          setError(
            "Could not verify the return from Plaid. The app will check again.",
          );
      }
    };
    void check();
    const timer = window.setInterval(check, 6000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [data?.session?.id, data?.session?.phase, data?.budget, load]);
  async function act(fields: Record<string, unknown>) {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...fields,
          budget: data?.budget,
          modern: location.pathname.startsWith("/new/"),
        }),
      });
      const result = await r.json();
      if (!r.ok) {
        if (fields.action === "map" && r.status === 409) {
          await load();
          throw Error(
            "The connection changed. Close and reopen the editor to review the latest settings.",
          );
        }
        throw Error(result.error);
      }
      if (result.url) {
        window.location.assign(result.url);
        return;
      }
      if (fields.action === "disconnect") setConfirmDelete(null);
      if (fields.action === "refresh") setNotice("Linked accounts refreshed.");
      if (fields.action === "map") {
        setEdit(null);
        setNotice(
          "Saved. Unreviewed transactions and future syncs use these settings.",
        );
      }
      if (fields.action === "refreshBalance")
        setNotice(
          result.status === "connected"
            ? "Bank balances refreshed."
            : statusText[result.status] ||
                "Connection changed. Check the latest balances.",
        );
      if (fields.action === "sync")
        setNotice(statusText[result.status] || "Connection checked.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please retry.");
    } finally {
      setBusy(false);
    }
  }
  function editAccount(item: Item, remote: string | null) {
    opener.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setOpenBank(item.id);
    setError("");
    setNotice("");
    setSpecific(remote);
    setEdit(structuredClone(item));
    setConfirmDelete(null);
  }
  function updateMapping(remote: string, patch: Partial<Mapping>) {
    setEdit(
      (current) =>
        current && {
          ...current,
          mappings: current.mappings.map((m) =>
            m.remote === remote ? { ...m, ...patch } : m,
          ),
        },
    );
  }
  useEffect(() => {
    if (!data?.available) return;
    const url = new URL(location.href);
    const remap = url.searchParams.get("plaidRemap");
    if (!remap) return;
    const item = data.items.find((i) => i.id === remap);
    if (!item) return;
    const target = url.searchParams.get("target");
    const m = item.mappings.find(
      (a) =>
        (a.kind === "credit_card" ? "card" : "bank") + ":" + a.target ===
        target,
    );
    editAccount(item, m?.remote ?? null);
    url.searchParams.delete("plaidRemap");
    url.searchParams.delete("target");
    history.replaceState(null, "", url);
    document
      .getElementById("plaid-" + item.id)
      ?.scrollIntoView({ block: "center" });
  }, [data]);
  const inProgress =
    data?.session &&
    ["open", "starting", "exchanging", "uncertain"].includes(
      data.session.phase,
    );
  const attention =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("connection")
      : null;
  const expandedBank =
    openBank === undefined
      ? (attention ??
        data?.items.find(
          (item) => item.status === "mapping" || item.status === "reconnect",
        )?.id ??
        data?.items[0]?.id)
      : openBank;
  return (
    <Card id="plaid">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Plaid bank connections</CardTitle>
          {data?.available && (
            <a
              className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground hover:underline"
              href={path("/settings/notifications")}
            >
              <Bell size={15} aria-hidden /> Manage alerts
            </a>
          )}
        </div>
        <CardDescription>
          Premium bank connection ·{" "}
          {data && !data.available
            ? "Coming soon"
            : "Sync balances and send posted transactions to your review queue."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && !edit && (
          <div role="alert">
            {error}{" "}
            <Button variant="link" onClick={() => load()}>
              Retry
            </Button>
          </div>
        )}
        {notice && <p role="status">{notice}</p>}
        {!data && !error && (
          <SkeletonRows kind="activity" label="Loading bank connections" />
        )}
        {data?.available && (
          <>
            <div className="divide-y border-y">
              {data.items.map((item) => {
                const expanded = expandedBank === item.id;
                const connected =
                  item.lifecycle === "active" && item.status === "connected";
                const matched = item.mappings.filter(
                  (m) => m.target !== null,
                ).length;
                // Other statuses already explain what needs attention.
                const stale = connected
                  ? staleBalances(item.mappings, now)
                  : [];
                return (
                  <section
                    id={"plaid-" + item.id}
                    key={item.id}
                    className="py-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-x-3">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-controls={"plaid-accounts-" + item.id}
                        className="group flex min-w-0 flex-1 items-center gap-3 rounded-lg py-3 text-left focus-visible:outline-2 focus-visible:outline-ring"
                        onClick={() => setOpenBank(expanded ? null : item.id)}
                      >
                        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                          <Landmark size={19} aria-hidden />
                        </span>
                        <span className="min-w-0">
                          <span className="block font-semibold tracking-tight group-hover:underline">
                            {item.institution}
                          </span>
                          <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                            <span
                              className={
                                "me-1.5 inline-block size-1.5 rounded-full align-middle " +
                                (connected && !stale.length
                                  ? "bg-emerald-600 dark:bg-emerald-400"
                                  : "bg-amber-500")
                              }
                            />
                            {item.lifecycle === "paused"
                              ? "Paused"
                              : item.lifecycle === "disconnecting"
                                ? "Disconnect pending"
                                : statusText[item.status] ||
                                  "Checking connection"}
                            {item.code && " (" + item.code + ")"} · {matched} of{" "}
                            {item.mappings.length} matched
                            {stale.length > 0 && " · Balances may be out of date"}
                          </span>
                        </span>
                        <ChevronDown
                          size={16}
                          aria-hidden
                          className={
                            "ms-auto shrink-0 text-muted-foreground " +
                            (expanded ? "rotate-180" : "")
                          }
                        />
                      </button>
                      {expanded && (
                        <div
                          className="flex w-full flex-wrap items-center gap-0.5 pb-2 sm:w-auto sm:pb-0"
                          role="group"
                          aria-label={item.institution + " connection controls"}
                        >
                          <IconAction
                            label={
                              (item.lifecycle === "paused"
                                ? "Activate "
                                : "Deactivate ") + item.institution
                            }
                            icon={item.lifecycle === "paused" ? Play : Pause}
                            disabled={
                              busy || item.lifecycle === "disconnecting"
                            }
                            onClick={() =>
                              act({
                                action:
                                  item.lifecycle === "paused"
                                    ? "activate"
                                    : "deactivate",
                                item: item.id,
                                revision: item.revision,
                              })
                            }
                          />
                          <IconAction
                            label={"Reconnect " + item.institution}
                            icon={Link2}
                            disabled={
                              busy ||
                              !!inProgress ||
                              item.lifecycle !== "active"
                            }
                            onClick={() =>
                              act({ action: "open", item: item.id })
                            }
                          />
                          <IconAction
                            label={
                              "Refresh linked accounts at " + item.institution
                            }
                            icon={RefreshCw}
                            disabled={
                              busy || item.lifecycle === "disconnecting"
                            }
                            onClick={() =>
                              act({
                                action: "refresh",
                                item: item.id,
                                revision: item.revision,
                              })
                            }
                          />
                          <IconAction
                            label={"Sync now with " + item.institution}
                            icon={Download}
                            disabled={busy || item.lifecycle !== "active"}
                            onClick={() =>
                              act({ action: "sync", item: item.id })
                            }
                          />
                          <IconAction
                            label={"Match accounts at " + item.institution}
                            icon={Settings2}
                            disabled={
                              busy || item.lifecycle === "disconnecting"
                            }
                            onClick={() => editAccount(item, null)}
                          />
                          <IconAction
                            label={"Disconnect " + item.institution}
                            icon={Trash2}
                            danger
                            disabled={busy || !!inProgress}
                            onClick={() => {
                              setConfirmDelete(item);
                              setEdit(null);
                            }}
                          />
                        </div>
                      )}
                    </div>
                    <div hidden={!expanded} id={"plaid-accounts-" + item.id}>
                      {attention === item.id && item.status === "reconnect" && (
                        <p role="status">
                          Choose Reconnect to verify your bank sign-in.
                        </p>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="mb-2"
                        disabled={
                          busy || item.lifecycle !== "active" || matched === 0
                        }
                        onClick={() =>
                          act({
                            action: "refreshBalance",
                            item: item.id,
                            revision: item.revision,
                          })
                        }
                      >
                        Refresh balance
                      </Button>
                      {item.lastSuccess && (
                        <p className="pb-2 text-xs text-muted-foreground">
                          Last synced{" "}
                          {new Date(item.lastSuccess).toLocaleString(
                            undefined,
                            { dateStyle: "medium", timeStyle: "short" },
                          )}
                        </p>
                      )}
                      {stale.length > 0 && (
                        <p className="mb-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">
                          No new balance in more than 2 days for{" "}
                          {stale
                            .map((m) => plaidAccountLabel(item.institution, m))
                            .join(", ")}
                          . Refresh balance asks the bank now. If new
                          transactions have stopped too, use Reconnect.
                        </p>
                      )}
                      <ul className="mb-3 divide-y rounded-lg bg-muted/40 px-3">
                        {item.mappings.map((m) => {
                          const name = plaidAccountLabel(item.institution, m);
                          const destination = data.targets.find(
                            (t) => t.kind === m.kind && t.id === m.target,
                          )?.name;
                          return (
                            <li key={m.remote}>
                              <button
                                type="button"
                                aria-label={"Edit settings for " + name}
                                className="group grid w-full grid-cols-[1fr_auto] items-center gap-x-3 rounded-md px-1 py-3 text-left text-sm hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
                                disabled={
                                  busy || item.lifecycle === "disconnecting"
                                }
                                onClick={() => editAccount(item, m.remote)}
                              >
                                <span className="min-w-0 break-words font-medium">
                                  {name}
                                </span>
                                <span className="col-start-1 row-start-2 min-w-0 text-muted-foreground sm:col-start-2 sm:row-start-1">
                                  {destination
                                    ? "To " + destination
                                    : m.excluded
                                      ? "Excluded from sync"
                                      : "Choose an account in your budget"}
                                  {destination && m.balanceSnapshot && (
                                    <span className="block text-xs">
                                      Bank balance{" "}
                                      {m.balanceSnapshot.amount.toLocaleString(
                                        undefined,
                                        { style: "currency", currency: "USD" },
                                      )}
                                      <BalanceTime
                                        snapshot={m.balanceSnapshot}
                                      />
                                    </span>
                                  )}
                                  {m.holdBalance && destination && (
                                    <span className="block text-xs">
                                      Balance updates paused
                                    </span>
                                  )}
                                </span>
                                <ChevronRight
                                  size={16}
                                  aria-hidden
                                  className="col-start-2 row-span-2 row-start-1 text-muted-foreground group-hover:text-foreground sm:col-start-3"
                                />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                      {confirmDelete?.id === item.id && (
                        <div
                          role="alertdialog"
                          aria-label={"Disconnect " + item.institution}
                          className="space-y-2 border rounded p-3"
                        >
                          <p>
                            Disconnect {item.institution} from Plaid? This
                            revokes bank access. Your queued and imported
                            transactions stay in your budget. Connecting again
                            uses another trial slot.
                          </p>
                          <Button
                            type="button"
                            variant="destructive"
                            disabled={busy}
                            onClick={() =>
                              act({
                                action: "disconnect",
                                item: item.id,
                                revision: confirmDelete.revision,
                              })
                            }
                          >
                            Disconnect bank
                          </Button>{" "}
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busy}
                            onClick={() => setConfirmDelete(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
            {edit && data.items.some((item) => item.id === edit.id) && (
              <PlaidAccountEditor
                key={edit.id}
                institution={edit.institution}
                mappings={edit.mappings}
                targets={data.targets}
                specific={specific}
                busy={busy}
                error={error}
                onChange={updateMapping}
                onClose={() => {
                  setEdit(null);
                  setError("");
                }}
                returnFocus={() => opener.current?.focus()}
                onSave={() =>
                  void act({
                    action: "map",
                    item: edit.id,
                    revision: edit.revision,
                    choices: edit.mappings.map((m) => ({
                      remote: m.remote,
                      target: m.target,
                      holdBalance: !!m.holdBalance,
                      dateField: m.dateField,
                      descriptionField: m.descriptionField,
                      reverseAmounts: m.reverseAmounts,
                    })),
                  })
                }
              />
            )}
            {data.session?.message && (
              <p role="status">{data.session.message}</p>
            )}
            {inProgress ? (
              <div>
                <p>
                  Bank sign-in is in progress. Return here after you finish.
                </p>
                {data.session?.phase === "open" && (
                  <Button
                    disabled={busy}
                    onClick={() =>
                      act({ action: "open", item: data.session?.repair })
                    }
                  >
                    Resume bank sign-in
                  </Button>
                )}
              </div>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  Choose a new institution to add a connection. For a bank
                  listed above, use Reconnect.
                </p>
                <Button
                  disabled={busy}
                  onClick={() => act({ action: "open", item: null })}
                >
                  Connect another bank
                </Button>
              </>
            )}
            {busy && <p role="status">Contacting Plaid…</p>}
          </>
        )}
      </CardContent>
    </Card>
  );
}
