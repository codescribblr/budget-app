"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUp,
  CalendarClock,
  ChartColumn,
  ChartNoAxesCombined,
  ChevronRight,
  FolderOpen,
  Maximize2,
  MessageCircle,
  MessageSquare,
  Network,
  Plus,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useFeatures } from "@/contexts/FeatureContext";
import { useBudget } from "../budget-context";
import { MarkdownRenderer } from "@/components/ai/MarkdownRenderer";
import { SkeletonRows } from "../skeleton-sections";
import type {
  AssistantLibrary,
  AssistantMessage,
  ChatQuota,
  SavedReport,
} from "@/lib/ai/report-definition";
import { assistantRequest, useAssistantRead } from "./use-assistant-read";

const tabs = [
  { key: "chats", label: "Chats", icon: MessageSquare },
  { key: "reports", label: "Reports", icon: ChartColumn },
  { key: "tasks", label: "Tasks", icon: CalendarClock },
] as const;
type Tab = (typeof tabs)[number]["key"];
const suggestions = [
  {
    icon: ChartColumn,
    title: "Explore my spending",
    detail: "Compare spending across envelopes",
    prompt:
      "Build an interactive report showing my spending by envelope this month, with a breakdown and a table.",
  },
  {
    icon: Network,
    title: "Map my cash flow",
    detail: "Follow money coming in and going out",
    prompt:
      "Make a money flow diagram and a monthly trend for the last three months.",
  },
  {
    icon: CalendarClock,
    title: "Set up a weekly review",
    detail: "Revisit a report every week",
    prompt:
      "Build a spending report for this month with top merchants and set up a weekly in-app review.",
  },
];
const reportPath = (id: string) =>
  "/new/assistant/reports/" + encodeURIComponent(id);
const conversationPath = (id: string) =>
  "/new/assistant?conversation=" + encodeURIComponent(id);
export function Retry({
  message,
  retry,
}: {
  message: string;
  retry: () => void;
}) {
  return (
    <div className="ba-error" role="alert">
      {message}{" "}
      <button type="button" onClick={retry}>
        Retry
      </button>
    </div>
  );
}
function Quota({ quota }: { quota?: ChatQuota }) {
  if (!quota) return <small className="ba-muted">Checking allowance…</small>;
  const labels = {
    daily: "Personal daily",
    budgetDaily: "Budget daily",
    weekly: "Budget weekly",
    monthly: "Budget monthly",
  };
  const active = Object.entries(quota.windows).filter(
    ([, w]) => w.limit !== null,
  );
  const exhausted = active.filter(([, w]) => Number(w.remaining) <= 0);
  const reset = exhausted
    .map(([, w]) => Date.parse(w.resetAt))
    .sort((a, b) => b - a)[0];
  return (
    <div className="ba-quota">
      <details>
        <summary>
          <span className="ba-dot" />
          {quota.blocked
            ? "Chat paused"
            : Math.min(...active.map(([, w]) => Math.max(0, w.remaining!))) +
              " messages left"}{" "}
          <ChevronRight size={13} />
        </summary>
        <div className="ba-allowances">
          {active.map(([key, w]) => (
            <div key={key}>
              <span>{labels[key as keyof typeof labels]}</span>
              <b>
                {Math.max(0, w.remaining!)} / {w.limit} left
              </b>
            </div>
          ))}
        </div>
      </details>
      {quota.blocked && (
        <small>
          {exhausted.some(([, w]) => w.limit === 0)
            ? "This budget has a zero-message allowance."
            : "Resumes " +
              new Date(reset).toLocaleString(undefined, {
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
              })}
        </small>
      )}
    </div>
  );
}
function dueLabel(item: SavedReport, today: string) {
  if (!item.next_review) return "";
  const date = new Date(item.next_review + "T12:00:00").toLocaleDateString(
    undefined,
    { month: "short", day: "numeric" },
  );
  return item.next_review <= today ? "Due · " + date : "Next · " + date;
}

export function AssistantSpace({
  budget,
  compact = false,
  active = true,
  initialId = null,
  reportId = null,
}: {
  budget: number;
  compact?: boolean;
  active?: boolean;
  initialId?: string | null;
  reportId?: string | null;
}) {
  const router = useRouter();
  const [localId, setLocalId] = useState<string | null>();
  const [tab, setTab] = useState<Tab>("chats");
  const [showShelf, setShowShelf] = useState(false);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState("");
  const [failure, setFailure] = useState("");
  const attempt = useRef<{
    id: string;
    query: string;
    conversation: string | null;
  } | null>(null);
  const sending = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const stream = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const { today } = useBudget();
  const library = useAssistantRead<AssistantLibrary>(
    active ? "/api/ai/workspace?budget=" + budget : null,
  );
  const source = library.data?.reports.find((r) => r.id === reportId);
  const id = compact
    ? localId === undefined
      ? (source?.conversation_id ?? null)
      : localId
    : initialId;
  const sourceId =
    source?.conversation_id === id && (!compact || localId === undefined)
      ? source.id
      : null;
  const thread = useAssistantRead<{
    title: string;
    messages: AssistantMessage[];
  }>(id ? "/api/ai/conversations/" + encodeURIComponent(id) : null);
  const quota = library.error ? undefined : library.data?.quota;
  useEffect(() => {
    if (!active) return;
    const refresh = () => {
      if (document.visibilityState === "visible") library.refresh();
    };
    const poll = setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    const resets = Object.values(quota?.windows ?? {})
      .filter((w) => w.limit !== null)
      .map((w) => Date.parse(w.resetAt))
      .filter((t) => t > Date.now());
    const timer = resets.length
      ? setTimeout(
          refresh,
          Math.min(2147480000, Math.min(...resets) - Date.now() + 250),
        )
      : undefined;
    return () => {
      window.removeEventListener("focus", refresh);
      clearTimeout(timer);
      clearInterval(poll);
    };
  }, [quota, library.refresh, active]);
  useEffect(() => {
    if (stream.current && (pending || thread.data?.messages.length))
      stream.current.scrollTop = stream.current.scrollHeight;
  }, [thread.data?.messages.length, pending]);
  function select(next: string | null) {
    if (sending.current) return;
    setDraft("");
    setFailure("");
    setShowShelf(false);
    attempt.current = null;
    if (compact) setLocalId(next);
    else
      router.push(next ? conversationPath(next) : "/new/assistant", {
        scroll: false,
      });
  }
  async function send() {
    const query = draft.trim();
    if (
      !query ||
      sending.current ||
      !quota ||
      quota.blocked ||
      (id && !thread.data)
    )
      return;
    if (
      !attempt.current ||
      attempt.current.query !== query ||
      attempt.current.conversation !== id
    )
      attempt.current = { id: crypto.randomUUID(), query, conversation: id };
    sending.current = true;
    setPending(query);
    setFailure("");
    try {
      const result = await assistantRequest<{ conversationId: string }>(
        "/api/ai/workspace/turn",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            budget,
            conversationId: id,
            sourceReportId: sourceId,
            query,
            requestId: attempt.current.id,
          }),
        },
      );
      if (!alive.current) return;
      setDraft("");
      attempt.current = null;
      if (compact) setLocalId(result.conversationId);
      else if (result.conversationId !== id || sourceId)
        router.replace(conversationPath(result.conversationId), {
          scroll: false,
        });
      thread.refresh();
    } catch (error) {
      setFailure(
        error instanceof Error ? error.message : "Could not send your message.",
      );
    } finally {
      sending.current = false;
      setPending("");
      library.refresh();
    }
  }
  const dueCount =
    library.data?.reports.filter((r) => r.next_review && r.next_review <= today)
      .length ?? 0;
  const rows =
    tab === "chats"
      ? library.data?.conversations
      : library.data?.reports
          .filter((r) => tab !== "tasks" || r.cadence)
          .sort((a, b) =>
            tab === "tasks"
              ? (a.next_review ?? "").localeCompare(b.next_review ?? "")
              : 0,
          );
  const visible = rows?.filter((r) =>
    r.title.toLowerCase().includes(search.toLowerCase()),
  );
  const blank = !id && !pending;
  return (
    <div
      className={
        "ba-space" +
        (compact ? " ba-compact" : "") +
        (showShelf ? " ba-show-library" : "")
      }
    >
      <aside className="ba-shelf" aria-label="Assistant library">
        <div className="ba-shelf-title">
          <h2>Your workspace</h2>
          <button
            className="ba-icon"
            aria-label="New conversation"
            disabled={!!pending}
            onClick={() => select(null)}
          >
            <Plus />
          </button>
        </div>
        <div className="ba-tabs" aria-label="Library sections">
          {tabs.map((t) => (
            <button
              key={t.key}
              aria-pressed={tab === t.key}
              onClick={() => {
                setTab(t.key);
                setSearch("");
              }}
            >
              <t.icon size={15} />
              {t.label}
              {t.key === "tasks" && dueCount > 0 && (
                <b aria-label={dueCount + " due"}>{dueCount}</b>
              )}
            </button>
          ))}
        </div>
        <label className="ba-search">
          <Search size={15} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={"Search " + tab}
            aria-label={"Search " + tab}
          />
        </label>
        {library.error && (
          <Retry message={library.error} retry={library.refresh} />
        )}
        {!library.data && !library.error && (
          <SkeletonRows count={3} label="Loading your workspace" />
        )}
        {visible?.map((row) => {
          const report = "conversation_id" in row ? (row as SavedReport) : null;
          const Icon =
            tab === "chats"
              ? MessageSquare
              : tab === "reports"
                ? ChartColumn
                : CalendarClock;
          const content = (
            <>
              <Icon size={16} />
              <span>
                <strong>{row.title}</strong>
                <small>
                  {tab === "tasks" && report
                    ? dueLabel(report, today)
                    : new Date(
                        "updated_at" in row
                          ? row.updated_at
                          : report!.created_at,
                      ).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                      })}
                </small>
              </span>
            </>
          );
          return report ? (
            <Link className="ba-row" key={row.id} href={reportPath(row.id)}>
              {content}
            </Link>
          ) : (
            <button
              className="ba-row"
              key={row.id}
              aria-current={row.id === id ? "page" : undefined}
              disabled={!!pending}
              onClick={() => select(row.id)}
            >
              {content}
            </button>
          );
        })}
        {visible?.length === 0 && (
          <p className="ba-empty">
            {search
              ? "No matches."
              : tab === "chats"
                ? "Your conversations will appear here."
                : tab === "reports"
                  ? "Ask for a report to save your first view."
                  : "Schedule a review from any saved report."}
          </p>
        )}
        <div className="ba-shelf-footer">
          <FolderOpen size={14} /> Private to you in this budget
        </div>
      </aside>
      <section className="ba-chat" aria-label="Chat">
        <div className="ba-chatbar">
          <span>
            <MessageCircle size={16} />
            {id ? thread.data?.title || "Conversation" : "New conversation"}
          </span>
          <div>
            <button
              className="ba-library-toggle"
              onClick={() => setShowShelf(!showShelf)}
              aria-expanded={showShelf}
            >
              <FolderOpen size={16} /> {showShelf ? "Close library" : "Library"}
            </button>
            {compact && (
              <Link
                className="ba-icon"
                href={id ? conversationPath(id) : "/new/assistant"}
                aria-label="Open full assistant workspace"
              >
                <Maximize2 size={16} />
              </Link>
            )}
          </div>
        </div>
        <div className="ba-stream" ref={stream}>
          {blank && (
            <div className="ba-welcome">
              <span className="ba-emblem">
                <ChartNoAxesCombined size={28} />
              </span>
              <h2>What would you like to explore?</h2>
              <p>
                Ask about your budget or turn a question into a report you can
                revisit.
              </p>
              <div className="ba-ideas">
                {suggestions.map((s) => (
                  <button
                    key={s.title}
                    onClick={() => {
                      setDraft(s.prompt);
                      input.current?.focus();
                    }}
                  >
                    <s.icon size={19} />
                    <span>
                      <strong>{s.title}</strong>
                      <small>{s.detail}</small>
                    </span>
                    <ArrowDownLeft size={14} />
                  </button>
                ))}
              </div>
            </div>
          )}
          {id && !thread.data && !thread.error && (
            <SkeletonRows count={3} label="Loading conversation" />
          )}
          {thread.error && (
            <Retry message={thread.error} retry={thread.refresh} />
          )}
          {thread.data?.messages.map((m, i) => (
            <article className={"ba-message " + m.role} key={i}>
              <small>{m.role === "user" ? "You" : "Budget assistant"}</small>
              <MarkdownRenderer content={m.content} />
              {m.reportId && (
                <Link href={reportPath(m.reportId)} className="ba-report-link">
                  <ChartColumn size={20} />
                  <span>
                    <small>Saved report</small>
                    <strong>{m.reportTitle || "Open report"}</strong>
                  </span>
                  <ArrowRight size={17} />
                </Link>
              )}
            </article>
          ))}
          {pending && (
            <>
              <article className="ba-message user">
                <small>You</small>
                <p>{pending}</p>
              </article>
              <p role="status" className="ba-working">
                <Sparkles size={15} /> Working on your request…
              </p>
            </>
          )}
        </div>
        <div className="ba-compose">
          {failure && (
            <p className="ba-error" role="alert">
              {failure}
            </p>
          )}
          {library.error && (
            <Retry message={library.error} retry={library.refresh} />
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <textarea
              aria-label="Message the budget assistant"
              ref={input}
              value={draft}
              maxLength={4000}
              rows={2}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder="Ask about your budget…"
              readOnly={!!pending}
            />
            <button
              className="ba-send"
              aria-label="Send message"
              disabled={
                !draft.trim() ||
                !!pending ||
                !quota ||
                quota.blocked ||
                !!(id && !thread.data)
              }
            >
              <ArrowUp size={18} />
            </button>
          </form>
          <Quota quota={quota} />
        </div>
      </section>
    </div>
  );
}

export function AssistantPage() {
  const { data } = useBudget();
  const params = useSearchParams();
  const features = useFeatures();
  return (
    <>
      <div className="nl-page-heading">
        <div>
          <p className="nl-eyebrow">Your budget</p>
          <h1>Budget assistant</h1>
        </div>
      </div>
      {features.loading ? (
        <SkeletonRows label="Checking assistant access" />
      ) : features.error ? (
        <Retry message={features.error} retry={features.refreshFeatures} />
      ) : !features.hasPremium || !features.isFeatureEnabled("ai_chat") ? (
        <div className="nl-panel">
          <h2>Enable your budget assistant</h2>
          <p>
            The assistant is available on Premium budgets with AI Features
            enabled.
          </p>
          <Link href="/new/settings/features">Open feature settings →</Link>
        </div>
      ) : (
        data && (
          <AssistantSpace
            budget={data.identity.activeAccountId}
            initialId={params.get("conversation")}
            reportId={params.get("report")}
          />
        )
      )}
    </>
  );
}

export function FloatingAssistant() {
  const pathname = usePathname();
  const { data } = useBudget();
  const features = useFeatures();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const reportId = pathname.startsWith("/new/assistant/reports/")
    ? pathname.split("/").at(-1)
    : undefined;
  useEffect(() => {
    setOpen(false);
  }, [pathname]);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);
  if (
    !data ||
    !features.hasPremium ||
    !features.isFeatureEnabled("ai_chat") ||
    pathname === "/new/assistant"
  )
    return null;
  return (
    <>
      <button
        ref={launcher}
        className="ba-launch"
        onClick={() => {
          setMounted(true);
          setOpen(true);
        }}
        aria-haspopup="dialog"
      >
        <Sparkles size={18} /> <span>Ask assistant</span>
      </button>
      <dialog
        ref={dialog}
        className="ba-dialog"
        aria-label="Budget assistant"
        onClose={() => {
          setOpen(false);
          launcher.current?.focus();
        }}
        onClick={(e) => {
          if (e.target === dialog.current) setOpen(false);
        }}
      >
        <div className="ba-dialog-body">
          <header>
            <span>
              <Sparkles size={18} /> Budget assistant
            </span>
            <button
              className="ba-icon"
              aria-label="Close assistant"
              onClick={() => setOpen(false)}
            >
              <X size={18} />
            </button>
          </header>
          {mounted && (
            <AssistantSpace
              key={reportId ?? "chat"}
              compact
              active={open}
              budget={data.identity.activeAccountId}
              reportId={reportId}
            />
          )}
        </div>
      </dialog>
    </>
  );
}
