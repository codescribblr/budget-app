"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, ChevronDown, Loader2 } from "lucide-react";
import { ContentLoading } from "@/components/new-look/page-skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { OptionToggle } from "@/components/ui/option-toggle";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAccountPermissions } from "@/hooks/use-account-permissions";
import { useInterfacePath } from "@/hooks/use-interface-path";
import type { AgentAction, FieldChange, RecordChange } from "@/lib/agents/history";
import { agentSource } from "@/lib/agents/source";
import { freshFetch } from "@/lib/view-freshness";

type AppOption = { id: string; name: string; site: string | null };
type Page = { actions: AgentAction[]; more: boolean; apps: AppOption[] };
type Details = { changes: RecordChange[]; request: unknown };

const EVERY_APP = "all";
const time = (value: string) =>
  new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

async function load<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await freshFetch(url, { signal });
  if (!response.ok) throw new Error("Could not load AI activity");
  return response.json();
}

function Field({ field, before, after }: FieldChange) {
  return (
    <div className="grid gap-x-3 sm:grid-cols-[11rem_1fr]">
      <dt className="text-muted-foreground">{field}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-x-2">
        <span className="sr-only">Before: </span>
        <span className="break-words text-muted-foreground">{before ?? "None"}</span>
        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="sr-only">After: </span>
        <span className="min-w-0 break-words font-medium">{after ?? "None"}</span>
      </dd>
    </div>
  );
}

function WholeRecord({ change }: { change: RecordChange }) {
  return (
    <>
      {change.fields.map(({ field, before, after }) => (
        <div key={field} className="grid gap-x-3 sm:grid-cols-[11rem_1fr]">
          <dt className="text-muted-foreground">{field}</dt>
          <dd className="min-w-0 break-words">{after ?? before}</dd>
        </div>
      ))}
    </>
  );
}

function ActionDetails({ action }: { action: AgentAction }) {
  const [details, setDetails] = useState<Details>();
  const [failed, setFailed] = useState(false);

  const read = useCallback(async () => {
    setFailed(false);
    try {
      setDetails(await load<Details>(`/api/settings/ai-activity/${action.id}`));
    } catch {
      setFailed(true);
    }
  }, [action.id]);
  useEffect(() => { void read(); }, [read]);

  if (failed) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
        <p>We couldn’t load what changed.</p>
        <Button variant="outline" size="sm" onClick={read}>Try again</Button>
      </div>
    );
  }
  if (!details) {
    return (
      <ContentLoading label="Loading what changed">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading what changed" />
      </ContentLoading>
    );
  }
  return (
    <div className="space-y-4 text-sm">
      {action.result && <p>{action.result}</p>}
      {details.changes.length > 0 ? (
        <ul className="space-y-3">
          {details.changes.map((change, index) => (
            <li key={index} className="rounded-lg border p-3">
              <p className="mb-1.5 break-words">
                <span className="font-medium">{change.name}</span>{" "}
                <span className="text-muted-foreground">
                  {change.kind}{change.operation === "changed" ? "" : `, ${change.operation}`}
                </span>
              </p>
              <dl className="space-y-1">
                {change.operation === "changed"
                  ? change.fields.map((field) => <Field key={field.field} {...field} />)
                  : <WholeRecord change={change} />}
              </dl>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">Nothing in your budget changed.</p>
      )}
      <p className="text-muted-foreground">
        {action.app} ({agentSource(action.app_site)}) was allowed to do this by {action.approved_by ?? "someone who no longer has an account"}.
      </p>
      <details>
        <summary className="cursor-pointer text-muted-foreground">What the app sent</summary>
        <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted p-3 text-xs">
          {JSON.stringify(details.request, null, 2)}
        </pre>
      </details>
    </div>
  );
}

function Action({ action }: { action: AgentAction }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const state = action.status === "started" ? "Didn’t finish" : action.status === "failed" ? (action.changes ? "Stopped partway" : "Changed nothing") : null;
  return (
    <li className="py-1 first:pt-0 last:pb-0">
      <button
        type="button"
        className="flex w-full items-start gap-3 rounded-md px-2 py-3 text-left outline-none hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="break-words font-medium">{action.action}</span>
            {state && <Badge variant={action.changes ? "destructive" : "secondary"}>{state}</Badge>}
          </span>
          {action.touched.length > 0 && <span className="block break-words text-sm">{action.touched.join(", ")}{action.touched_more ? " and more" : ""}</span>}
          <span className="block break-words text-sm text-muted-foreground">
            {action.app} · {agentSource(action.app_site)} · {time(action.when)}
          </span>
        </span>
        <ChevronDown className={`mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      <div id={id} hidden={!open} className="px-2 pb-4">{open && <ActionDetails action={action} />}</div>
    </li>
  );
}

export default function AiActivitySettings() {
  const { isOwner, isLoading: checkingOwner } = useAccountPermissions();
  const interfacePath = useInterfacePath();
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [app, setApp] = useState(EVERY_APP);
  const [attempts, setAttempts] = useState(false);
  // Results are kept with the filters they answer, so an old list never shows under new ones.
  const [result, setResult] = useState<{ filters: string; page: Page }>();
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const request = useRef<AbortController>(null);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);

  const filters = new URLSearchParams({
    ...(search ? { search } : {}),
    ...(app === EVERY_APP ? {} : { app }),
    ...(attempts ? { attempts: "all" } : {}),
  }).toString();

  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setFailed(false);
    try {
      const page = await load<Page>(`/api/settings/ai-activity?${filters}`, controller.signal);
      if (!controller.signal.aborted) setResult({ filters, page });
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    }
  }, [filters]);

  useEffect(() => {
    if (!isOwner) return;
    void refresh();
    return () => request.current?.abort();
  }, [isOwner, refresh]);

  const page = result?.filters === filters ? result.page : undefined;
  const apps = result?.page.apps ?? [];
  const filtered = !!search || app !== EVERY_APP;

  async function more() {
    if (!page || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await load<Page>(`/api/settings/ai-activity?${new URLSearchParams([...new URLSearchParams(filters), ["offset", String(page.actions.length)]])}`);
      setResult((current) => {
        if (current?.filters !== filters) return current;
        const known = new Set(current.page.actions.map((item) => item.id));
        return { filters, page: { ...next, actions: [...current.page.actions, ...next.actions.filter((item) => !known.has(item.id))] } };
      });
    } catch {
      setFailed(true);
    } finally {
      setLoadingMore(false);
    }
  }

  if (!checkingOwner && !isOwner) {
    return <p className="text-sm text-muted-foreground">Only the budget’s owner can see what AI apps changed.</p>;
  }
  return (
    <Card>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Jarback writes this record itself, in the same step as each change. Nobody can edit it or delete from it.
          Choose what an app may do in{" "}
          <Link href={interfacePath("/settings/ai-agents")} className="text-primary underline">AI agents</Link>.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Input
            type="search"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            placeholder="Find an envelope, merchant or account"
            aria-label="Find changes to an envelope, merchant or account"
            className="min-w-0 flex-1 basis-56"
          />
          {apps.length > 1 && (
            <Select value={app} onValueChange={setApp}>
              <SelectTrigger aria-label="Which app" className="min-w-0 max-w-full flex-1 basis-44 sm:flex-none"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={EVERY_APP}>Every app</SelectItem>
                {apps.map((item) => <SelectItem key={item.id} value={item.id}>{item.name} ({agentSource(item.site)})</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <div className="flex items-center gap-2">
            <OptionToggle id="ai-attempts" checked={attempts} onCheckedChange={setAttempts} disabled={!!search} />
            <Label htmlFor="ai-attempts" className="mb-0 font-normal">Show tries that changed nothing</Label>
          </div>
        </div>
        {failed && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
            <p>We couldn’t load {page ? "more of the" : "the"} record.</p>
            <Button variant="outline" size="sm" onClick={page ? more : refresh}>Try again</Button>
          </div>
        )}
        {page ? (
          page.actions.length ? (
            <>
              <ul className="divide-y">{page.actions.map((action) => <Action key={action.id} action={action} />)}</ul>
              {page.more && !failed && (
                <Button variant="outline" onClick={more} disabled={loadingMore} aria-busy={loadingMore}>
                  {loadingMore && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                  {loadingMore ? "Loading…" : "Show older"}
                </Button>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {filtered ? "No changes match. Try another name or app." : "No AI app has changed this budget. When one does, it shows up here."}
            </p>
          )
        ) : (
          !failed && (
            <ContentLoading label="Loading AI activity">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading AI activity" />
            </ContentLoading>
          )
        )}
      </CardContent>
    </Card>
  );
}
