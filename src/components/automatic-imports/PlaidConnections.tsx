"use client";
import { useCallback, useEffect, useState } from "react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import {
  Download,
  Link2,
  Pause,
  Play,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { plaidAccountLabel } from "@/lib/plaid/account-label";
import { canMatchAccount, type Kind } from "@/lib/plaid/account-types";
import { Button } from "@/components/ui/button";
import { SkeletonRows } from "@/components/new-look/skeleton-sections";
import { useResourceVersion } from "@/components/new-look/use-resource-version";

type Mapping = {
  remote: string;
  target: number | null;
  name: string;
  mask: string | null;
  kind: Kind;
  sourceKind?: Kind;
  holdBalance?: boolean;
  dateField?: "posted" | "authorized";
  descriptionField?: "bank" | "merchant";
  reverseAmounts?: boolean;
  excluded?: boolean;
};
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
  mapping: "Choose the budget account for each bank account.",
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

export default function PlaidConnections() {
  const [data, setData] = useState<State | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<Item | null>(null);
  const [specific, setSpecific] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Item | null>(null);
  const version = useResourceVersion("settings", "imports");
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
      if (!r.ok) throw Error(result.error);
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
  return (
    <Card id="plaid">
      <CardHeader>
        <CardTitle>Plaid</CardTitle>
        <CardDescription>
          Premium bank connection ·{" "}
          {data && !data.available
            ? "Coming soon"
            : "Sync balances and send posted transactions to your review queue."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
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
            <a className="text-sm underline" href="/settings/notifications">
              Manage email and browser alerts
            </a>
            {data.items.map((item) => (
              <section
                id={"plaid-" + item.id}
                key={item.id}
                className="rounded-md border p-4 space-y-2"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="font-semibold">
                      {item.institution} via Plaid
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      {item.lifecycle === "paused"
                        ? "Paused"
                        : item.lifecycle === "disconnecting"
                          ? "Disconnect pending"
                          : statusText[item.status] ||
                            "Checking connection"}{" "}
                      {item.code && <small>({item.code})</small>}
                    </p>
                  </div>
                  <div
                    className="flex flex-wrap items-center gap-1"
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
                      disabled={busy || item.lifecycle === "disconnecting"}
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
                        busy || !!inProgress || item.lifecycle !== "active"
                      }
                      onClick={() => act({ action: "open", item: item.id })}
                    />
                    <IconAction
                      label={"Refresh linked accounts at " + item.institution}
                      icon={RefreshCw}
                      disabled={busy || item.lifecycle === "disconnecting"}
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
                      onClick={() => act({ action: "sync", item: item.id })}
                    />
                    <IconAction
                      label={"Match accounts at " + item.institution}
                      icon={Settings2}
                      disabled={busy || item.lifecycle === "disconnecting"}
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
                </div>
                {attention === item.id && item.status === "reconnect" && (
                  <p role="status">
                    Choose Reconnect to verify your bank sign-in.
                  </p>
                )}
                {item.lastSuccess && (
                  <p className="text-xs text-muted-foreground">
                    Last synced {new Date(item.lastSuccess).toLocaleString()}
                  </p>
                )}
                {item.mappings.map((m) => (
                  <div
                    key={m.remote}
                    className="flex items-center justify-between gap-3 rounded border px-3 py-2 text-sm"
                  >
                    <div>
                      <div className="font-medium">
                        {plaidAccountLabel(item.institution, m)}
                      </div>
                      <div className="text-muted-foreground">
                        {data.targets.find(
                          (t) => t.kind === m.kind && t.id === m.target,
                        )?.name ||
                          (m.excluded
                            ? "Excluded from sync"
                            : "Choose a match")}
                        {m.holdBalance && " · Balance updates paused"}
                      </div>
                    </div>
                    <IconAction
                      label={
                        "Re-map transactions for " +
                        plaidAccountLabel(item.institution, m)
                      }
                      icon={SlidersHorizontal}
                      disabled={busy || item.lifecycle === "disconnecting"}
                      onClick={() => editAccount(item, m.remote)}
                    />
                  </div>
                ))}
                {confirmDelete?.id === item.id && (
                  <div
                    role="alertdialog"
                    aria-label={"Disconnect " + item.institution}
                    className="space-y-2 border rounded p-3"
                  >
                    <p>
                      Disconnect {item.institution} from Plaid? This revokes
                      bank access. Your queued and imported transactions stay in
                      your budget. Connecting again uses another trial slot.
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
                {edit?.id === item.id && (
                  <form
                    className="space-y-3"
                    onSubmit={(e) => {
                      e.preventDefault();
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
                      });
                    }}
                  >
                    <p className="text-sm text-muted-foreground">
                      Changes apply to transactions awaiting review and future
                      syncs. Completed imports keep their original values.
                    </p>
                    {edit.mappings
                      .filter((m) => !specific || m.remote === specific)
                      .map((m) => (
                        <fieldset className="grid gap-1" key={m.remote}>
                          <legend>
                            {plaidAccountLabel(item.institution, m)}
                          </legend>
                          <select
                            className="rounded border bg-background p-2"
                            aria-label={
                              "Budget account for " +
                              plaidAccountLabel(item.institution, m)
                            }
                            value={m.target ?? ""}
                            onChange={(e) =>
                              setEdit({
                                ...edit,
                                mappings: edit.mappings.map((a) =>
                                  a.remote === m.remote
                                    ? {
                                        ...a,
                                        target: Number(e.target.value) || null,
                                      }
                                    : a,
                                ),
                              })
                            }
                          >
                            <option value="">Leave unmapped</option>
                            {data.targets
                              .filter((t) =>
                                canMatchAccount(m.sourceKind ?? m.kind, t.kind),
                              )
                              .map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.name}
                                </option>
                              ))}
                          </select>
                          <label>
                            Transaction date{" "}
                            <select
                              value={m.dateField ?? "posted"}
                              onChange={(e) =>
                                updateMapping(m.remote, {
                                  dateField: e.target
                                    .value as Mapping["dateField"],
                                })
                              }
                            >
                              <option value="posted">Posted date</option>
                              <option value="authorized">
                                Authorization date when available
                              </option>
                            </select>
                          </label>
                          <label>
                            Description{" "}
                            <select
                              value={m.descriptionField ?? "bank"}
                              onChange={(e) =>
                                updateMapping(m.remote, {
                                  descriptionField: e.target
                                    .value as Mapping["descriptionField"],
                                })
                              }
                            >
                              <option value="bank">Bank description</option>
                              <option value="merchant">Merchant name</option>
                            </select>
                          </label>
                          <label>
                            Amount direction{" "}
                            <select
                              value={m.reverseAmounts ? "reverse" : "normal"}
                              onChange={(e) =>
                                updateMapping(m.remote, {
                                  reverseAmounts: e.target.value === "reverse",
                                })
                              }
                            >
                              <option value="normal">
                                Use bank income and expense direction
                              </option>
                              <option value="reverse">
                                Reverse income and expense
                              </option>
                            </select>
                          </label>
                          <label>
                            <input
                              type="checkbox"
                              checked={!m.holdBalance}
                              onChange={(e) =>
                                setEdit({
                                  ...edit,
                                  mappings: edit.mappings.map((a) =>
                                    a.remote === m.remote
                                      ? { ...a, holdBalance: !e.target.checked }
                                      : a,
                                  ),
                                })
                              }
                            />{" "}
                            Update budget balance
                          </label>
                        </fieldset>
                      ))}
                    <Button disabled={busy}>Save matches</Button>{" "}
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setEdit(null)}
                    >
                      Cancel
                    </Button>
                  </form>
                )}
              </section>
            ))}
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
