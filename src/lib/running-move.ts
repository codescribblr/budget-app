import type { Picks } from "./account-moves";
import { budgetsChanged } from "./budget-accounts-cache";
import { budgetRequest, BudgetRequestError } from "./budget-request";
import { movePicks } from "./move-picks";
import { resourceRefresh } from "./resource-refresh";
import { tabStorage } from "./tab-storage";

/**
 * A move that was started in this tab. The app finishes it even when its page is gone, so the tab keeps track of it:
 * somebody can go to another page, open another budget or reload, and still hear how it went.
 */
export interface RunningMove {
  id: string;
  /** Whose it is. Somebody else who signs in here doesn't hear about it. */
  person: string;
  from: { id: number; name: string };
  to: { id: number; name: string };
  picks: Picks;
  /** What they were shown before they said yes. */
  check: string;
  /** "Rental checking and 2 more" */
  what: string;
  started: number;
  /**
   * "moving" until there's an answer, and "lost" when that isn't coming, so what's saved has to tell. "unsure" when it
   * couldn't. "done" and "refused" are how it went, for as long as nobody has told the person.
   */
  stage: "moving" | "lost" | "unsure" | "done" | "refused";
  /** Why nothing moved. */
  error?: string;
  code?: string;
}

const kept = tabStorage<RunningMove>("running-move");
const wait = (seconds: number) => new Promise((done) => setTimeout(done, seconds * 1000));

/** The backups and the move are done by then, unless something is very slow. */
const USUALLY = 45_000;
/** After this long, somebody has to say that they still want it. */
const STILL_WANTED = 600_000;
/** The answers that settle it, even when the same move was sent before: the database looked at both budgets, and it wasn't there. */
const settled = new Set(["changed", "gone", "waiting", "budget", "nothing", "unsafe"]);

/** The one this page is following. After a reload, that's none. */
let following: string | null = null;

function went(id: string, how: Pick<RunningMove, "stage" | "error" | "code">) {
  const move = kept.get();
  // They may have let it go.
  if (move?.id !== id) return;
  if (how.stage === "done") {
    movePicks.forget(move.from.id);
    resourceRefresh.invalidate();
  }
  // It can stop because one of the budgets is gone.
  if (how.stage === "done" || how.stage === "refused") budgetsChanged();
  kept.set({ ...move, ...how });
}

/** Answers false when nothing says how it went. The same id moves once, so asking again is safe. */
async function send(id: string, first: boolean): Promise<boolean> {
  const move = kept.get();
  if (move?.id !== id) return true;
  try {
    await budgetRequest("/api/budget-accounts/move", { id, from: move.from.id, to: move.to.id, picks: move.picks, check: move.check });
    went(id, { stage: "done" });
    return true;
  } catch (error) {
    const { status, code, message } = error instanceof BudgetRequestError ? error : { status: 0, code: undefined, message: "" };
    // An earlier try may still be on its way. Then "that budget is busy" doesn't mean that nothing moved.
    const answered = first ? !!code || (status > 0 && status < 500) : !!code && settled.has(code);
    went(id, answered ? { stage: "refused", error: status === 401 ? "You were signed out, so nothing moved." : message, code } : { stage: "lost" });
    return answered;
  }
}

async function follow(id: string, how: "first" | "again" | "look") {
  if (following) return;
  following = id;
  try {
    if (how !== "look" && await send(id, how === "first")) return;
    const started = kept.get()?.started ?? 0;
    // Not there can also mean that it's still on its way. Once it had its time, asking for it again settles it.
    if (how !== "again") do {
      if (await budgetRequest(`/api/budget-accounts/moves/${id}`).then(() => true, () => false)) return went(id, { stage: "done" });
      await wait(4);
    } while (Date.now() < started + USUALLY);
    if (how === "again" || Date.now() > started + STILL_WANTED || !await send(id, false)) went(id, { stage: "unsure" });
  } finally {
    following = null;
  }
}

export const runningMove = {
  now: kept.get,
  subscribe: kept.subscribe,
  /** For one that was on its way when the page was loaded again. Only for the person who started it. */
  resume() {
    const move = kept.get();
    if (move && (move.stage === "moving" || move.stage === "lost")) void follow(move.id, "look");
  },
  /** One at a time. A second press does nothing. */
  start(move: Omit<RunningMove, "id" | "started" | "stage">) {
    if (following) return;
    const id = crypto.randomUUID();
    kept.set({ ...move, id, started: Date.now(), stage: "moving" });
    void follow(id, "first");
  },
  /** For one that nobody could tell about. This finishes it, or finds out that it's done. */
  tryAgain() {
    const move = kept.get();
    if (!move || following) return;
    kept.set({ ...move, started: Date.now(), stage: "moving" });
    void follow(move.id, "again");
  },
  /** Once they know how it went, or don't need to. */
  forget: () => kept.set(null),
};
