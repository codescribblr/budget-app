import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class BudgetRequestError extends Error {
    constructor(message: string, public status: number, public code?: string) { super(message); }
  }
  return { request: vi.fn(), changed: vi.fn(), refresh: vi.fn(), BudgetRequestError };
});
vi.mock("../budget-request", () => ({ budgetRequest: mocks.request, BudgetRequestError: mocks.BudgetRequestError }));
vi.mock("../budget-accounts-cache", () => ({ budgetsChanged: mocks.changed }));
vi.mock("../resource-refresh", () => ({ resourceRefresh: { invalidate: mocks.refresh } }));

const picks = { accounts: [5], cards: [], loans: [], assets: [], envelopes: [], income: [], checks: [], transactions: [] };
const asked = { person: "me", from: { id: 1, name: "Personal" }, to: { id: 2, name: "Rentals" }, picks, check: "seen", what: "Rental checking" };
const no = (code: string | undefined, status = 409) => new mocks.BudgetRequestError(`Stopped: ${code}`, status, code);
const lost = new TypeError("Failed to fetch");

/** Answers in turn. The last one goes on. */
function answers({ sent = [], looked = [no("gone", 404)] }: { sent?: unknown[]; looked?: unknown[] }) {
  mocks.request.mockImplementation(async (_url: string, body?: unknown) => {
    const list = body ? sent : looked, answer = list.length > 1 ? list.shift() : list[0];
    if (answer instanceof Error) throw answer;
    return answer;
  });
}
const sends = () => mocks.request.mock.calls.filter(([, body]) => body).map(([, body]) => body);
/** The page, as if it was just loaded. What the tab keeps stays. */
async function page() {
  vi.resetModules();
  const [{ runningMove }, { movePicks }] = await Promise.all([import("../running-move"), import("../move-picks")]);
  return { runningMove, movePicks, stage: () => runningMove.now()?.stage };
}
const after = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  const saved = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value), removeItem: (key: string) => saved.delete(key) });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("moves once however often it's pressed, then lets go of what was picked", async () => {
  const { runningMove, movePicks, stage } = await page();
  answers({ sent: [{ id: "x" }] });
  movePicks.set(1, { chosen: [["accounts:5", true]], checked: ["accounts:5"] });
  movePicks.set(7, { chosen: [["accounts:9", true]], checked: null });
  runningMove.start(asked);
  runningMove.start(asked);
  expect(stage()).toBe("moving");
  await after(0);
  expect(stage()).toBe("done");
  expect(sends()).toEqual([{ id: runningMove.now()!.id, from: 1, to: 2, picks, check: "seen" }]);
  expect([movePicks.get(1).checked, movePicks.get(7).chosen.length]).toEqual([null, 1]);
  expect([mocks.refresh, mocks.changed].map((mock) => mock.mock.calls.length)).toEqual([1, 1]);
  runningMove.forget();
  expect(runningMove.now()).toBeNull();
});

it("says why nothing moved, keeps the picks, and asks under a new id the next time", async () => {
  const { runningMove, movePicks } = await page();
  answers({ sent: [no("changed")] });
  movePicks.set(1, { chosen: [], checked: ["accounts:5"] });
  for (let time = 0; time < 2; time++) {
    runningMove.start(asked);
    await after(0);
    expect(runningMove.now()).toMatchObject({ stage: "refused", code: "changed", error: "Stopped: changed" });
  }
  expect(movePicks.get(1).checked).toEqual(["accounts:5"]);
  expect(new Set(sends().map(({ id }) => id)).size).toBe(2);
  // The first answer settles anything the server says no to.
  answers({ sent: [no(undefined, 401)] });
  runningMove.start(asked);
  await after(0);
  expect(runningMove.now()).toMatchObject({ stage: "refused", error: "You were signed out, so nothing moved." });
});

it.each([["the connection drops", lost], ["something in between gives up", no(undefined, 504)]])("finds out by itself when %s", async (_what, failed) => {
  const { runningMove, stage } = await page();
  answers({ sent: [failed], looked: [no("gone", 404), lost, { id: "x" }] });
  runningMove.start(asked);
  await after(0);
  expect(stage()).toBe("lost");
  await after(8);
  expect([stage(), sends().length]).toEqual(["done", 1]);
});

it.each([["it goes through then", { id: "x" }, "done"], ["it can't", no("gone"), "refused"]] as const)("sends the same one again when it never arrived, and %s", async (_what, second, end) => {
  const { runningMove, stage } = await page();
  answers({ sent: [lost, second] });
  runningMove.start(asked);
  await after(40);
  expect([stage(), sends().length]).toEqual(["lost", 1]);
  await after(10);
  expect([stage(), sends().length]).toEqual([end, 2]);
  expect(sends()[1]).toEqual(sends()[0]);
});

it.each([["busy"], ["backup"], ["failed"]])("doesn't take \"%s\" for a no when the first one may still be on its way", async (code) => {
  const { runningMove, stage } = await page();
  answers({ sent: [lost, no(code), { id: "x" }] });
  runningMove.start(asked);
  await after(50);
  expect(stage()).toBe("unsure");
  const { id } = runningMove.now()!;
  runningMove.tryAgain();
  expect(stage()).toBe("moving");
  await after(0);
  expect([stage(), sends().map((sent) => sent.id)]).toEqual(["done", [id, id, id]]);
});

it("says it can't tell when nothing answers, and doesn't go on asking", async () => {
  const { runningMove, stage } = await page();
  answers({ sent: [lost], looked: [lost] });
  runningMove.start(asked);
  await after(60);
  expect(stage()).toBe("unsure");
  const asks = mocks.request.mock.calls.length;
  await after(600);
  expect(mocks.request.mock.calls.length).toBe(asks);
});

it("picks up after a reload, but only for whoever started it", async () => {
  const before = await page();
  mocks.request.mockImplementation(() => new Promise(() => {}));
  before.runningMove.start(asked);
  await after(5);
  const { runningMove, stage } = await page();
  const id = runningMove.now()!.id;
  mocks.request.mockClear();
  answers({ looked: [{ id }] });
  runningMove.subscribe(() => {});
  await after(1);
  expect([stage(), mocks.request.mock.calls.length]).toEqual(["moving", 0]);
  runningMove.resume();
  await after(1);
  expect([stage(), sends().length]).toEqual(["done", 0]);
  // One that's settled has nothing to follow.
  runningMove.resume();
  await after(1);
  expect(mocks.request).toHaveBeenCalledTimes(1);
});

it("doesn't move anything by itself long after it was asked", async () => {
  const before = await page();
  mocks.request.mockImplementation(() => new Promise(() => {}));
  before.runningMove.start(asked);
  await after(3600);
  const { runningMove, stage } = await page();
  mocks.request.mockClear();
  answers({ sent: [{ id: "x" }] });
  runningMove.resume();
  await after(60);
  expect([stage(), sends().length]).toEqual(["unsure", 0]);
});

it("works while the tab can't save anything", async () => {
  vi.stubGlobal("sessionStorage", { getItem() { throw new Error("off"); }, setItem() { throw new Error("off"); }, removeItem() { throw new Error("off"); } });
  const { runningMove, movePicks, stage } = await page();
  answers({ sent: [{ id: "x" }] });
  movePicks.set(1, { chosen: [["accounts:5", true]], checked: null });
  expect(movePicks.get(1).chosen).toEqual([["accounts:5", true]]);
  runningMove.start(asked);
  await after(0);
  expect([stage(), movePicks.get(1).chosen.length]).toEqual(["done", 0]);
});
