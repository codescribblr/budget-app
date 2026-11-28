"use client";
import { useCallback, useEffect, useState } from "react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { SkeletonRows } from "@/components/new-look/skeleton-sections";
import { useResourceVersion } from "@/components/new-look/use-resource-version";

type Mapping = {
  remote: string;
  target: number | null;
  name: string;
  mask: string | null;
  kind: string;
  holdBalance?: boolean;
};
type Item = {
  id: string;
  institution: string;
  revision: string;
  status: string;
  code: string | null;
  lastSuccess: string | null;
  mappings: Mapping[];
};
interface State {
  available: boolean;
  budget: number;
  items: Item[];
  targets: { id: number; name: string; kind: string }[];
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

export default function PlaidConnections() {
  const [data, setData] = useState<State | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<Item | null>(null);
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
        body: JSON.stringify({ ...fields, budget: data?.budget }),
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error);
      if (result.url) {
        window.location.assign(result.url);
        return;
      }
      if (fields.action === "map") {
        setEdit(null);
        setNotice("Account matches saved. The next sync will use them.");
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
                <h3 className="font-semibold">{item.institution}</h3>
                <p>
                  {statusText[item.status] || "Checking connection"}{" "}
                  {item.code && <small>({item.code})</small>}
                </p>
                {item.lastSuccess && (
                  <p className="text-sm">
                    Last synced {new Date(item.lastSuccess).toLocaleString()}
                  </p>
                )}
                {item.mappings.map((m) => (
                  <div key={m.remote} className="text-sm">
                    {m.name} {m.mask && "••" + m.mask} →{" "}
                    {data.targets.find(
                      (t) => t.kind === m.kind && t.id === m.target,
                    )?.name || "Choose a match"}
                    {m.holdBalance && " · Balance updates paused"}
                  </div>
                ))}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant={
                      attention === item.id || item.status === "reconnect"
                        ? "default"
                        : "outline"
                    }
                    disabled={busy || !!inProgress}
                    onClick={() => act({ action: "open", item: item.id })}
                  >
                    Reconnect {item.institution}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => act({ action: "sync", item: item.id })}
                  >
                    Sync now
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => setEdit(structuredClone(item))}
                  >
                    Match accounts
                  </Button>
                </div>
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
                        })),
                      });
                    }}
                  >
                    {edit.mappings.map((m) => (
                      <fieldset className="grid gap-1" key={m.remote}>
                        <legend>
                          {m.name} {m.mask}
                        </legend>
                        <select
                          className="rounded border bg-background p-2"
                          aria-label={"Budget account for " + m.name}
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
                            .filter((t) => t.kind === m.kind)
                            .map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            ))}
                        </select>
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
