import { describe, expect, it } from "vitest";
import type { LooseEnd, MoveOptions, MovePreview, MoveResult } from "../account-moves";
import { amountOf, goesAlong, goodToKnow, howMany, lookOver, looseName, looseReasons, ownWorth, shortAfterUndo, shortWarnings, whySuggested } from "@/components/new-look/budgets/move/words";
import { movesThatShow, worthMoves } from "../net-worth-report";

const sums = (available: number, netWorth: number) => ({ accounts: 0, assets: 0, cards: 0, loans: 0, envelopes: 0, available, netWorth }) as MoveResult["from"]["before"];
const moved = (over: Partial<MoveResult["moved"]> = {}): MoveResult["moved"] => ({ accounts: [{ id: 1, name: "Rental checking", amount: 5000 }], cards: [], loans: [], assets: [], envelopes: [], income: [], checks: [], goals: [], ...over });
const result = (over: Partial<MoveResult> = {}): MoveResult => ({
  from: { id: 1, name: "Personal", before: sums(6000, 9000), after: sums(1000, 4000) },
  to: { id: 2, name: "Rentals", before: sums(0, 0), after: sums(5000, 5000) },
  moved: moved(), transactions: 0, recurring: 0, already: 0, copies: {}, sameNames: [], emails: [], banks: [], tools: [], check: "x", ...over,
});
const both = { netWorth: true, retirement: true };
const preview = (over: Partial<MoveResult> = {}, notes: Partial<MovePreview["notes"]> = {}): MovePreview =>
  ({ ...result(over), looseEnds: [], notes: { loseSight: [], gainSight: [], counts: { from: both, to: both }, keys: false, values: [], ...notes } });
const known = (over?: Partial<MoveResult>, notes?: Partial<MovePreview["notes"]>) => goodToKnow(preview(over, notes), (key) => ({ loans: "Loans", goals: "Goals" })[key] ?? key);

describe("what the page says about a move", () => {
  it("counts what's picked in the order on the page", () => {
    expect(howMany({ envelopes: 8, accounts: 2, cards: 1 })).toBe("2 accounts, 1 card and 8 envelopes");
    expect(howMany({ accounts: 1, cards: 0 })).toBe("1 account");
    expect(howMany({ accounts: 1, cards: 1, assets: 1, loans: 1, income: 1, checks: 1, envelopes: 1 })).toBe("1 account, 1 card, 1 asset, 1 loan, 1 income source, 1 pending check and 1 envelope");
    expect([amountOf("loans", 200), amountOf("income", 12000), amountOf("accounts", -5)]).toEqual(["$200.00 owed", "$12,000.00 a year", "-$5.00"]);
  });

  it("says why something was ticked", () => {
    const options = {
      accounts: [], cards: [], checks: [], envelopes: [], assets: [{ id: 5, name: "Oak Street", amount: 0 }],
      loans: [{ id: 1, name: "Oak mortgage", amount: 0, asset: 5 }], income: [{ id: 7, name: "Oak rent", amount: 0, asset: 5 }],
      usage: [
        { envelope: 10, account: 1, card: null, ever: 90, recent: 5 }, { envelope: 10, account: 2, card: null, ever: 5, recent: 5 }, { envelope: 10, account: null, card: null, ever: 40, recent: 40 },
        { envelope: 12, account: null, card: 1, ever: 1, recent: 0 },
      ],
    } as unknown as MoveOptions;
    const picked = new Set(["accounts:1", "cards:1"]);
    expect(whySuggested(options, picked, "envelopes", 10)).toBe("5 of its 10 transactions in the last year are on what you picked");
    expect(whySuggested(options, picked, "envelopes", 12)).toBe("Its only transaction is on what you picked");
    expect([whySuggested(options, picked, "loans", 1), whySuggested(options, picked, "income", 7), whySuggested(options, picked, "assets", 5)]).toEqual(["Goes with Oak Street", "Goes with Oak Street", "Goes with Oak mortgage and Oak rent"]);
  });

  it("warns only when a budget ends up with less than its envelopes hold", () => {
    expect(shortWarnings(result())).toEqual([]);
    const from = { id: 1, name: "Personal", before: sums(100, 0), after: sums(-250.5, 0) };
    expect(shortWarnings(result({ from }))).toEqual(["Personal’s envelopes would hold $250.50 more than its accounts have. To fix that, move more of its envelopes too, or keep an account in Personal."]);
    // It was already short, and the move helps.
    expect(shortWarnings(result({ from: { ...from, before: sums(-900, 0) } }))).toEqual([]);
    const to = { id: 2, name: "Rentals", before: sums(0, 0), after: sums(-80, 0) };
    expect(shortWarnings(result({ to }))).toEqual(["Rentals’ envelopes would hold $80.00 more than its accounts have. To fix that, keep an envelope in Personal, or move the account its money is in."]);
  });

  it("warns about money in an envelope that an undo takes the account of", () => {
    expect(shortAfterUndo({ name: "Rentals", by: 200 })).toBe("Rentals’ envelopes will hold $200.00 more than its accounts have, because of money you set aside since the move. To fix that, take $200.00 out of its envelopes afterward.");
  });

  it("says when their own net worth changes, and which budget doesn't count", () => {
    const off = { netWorth: false, retirement: false };
    const own = (from: typeof both, to: typeof both) => ownWorth(preview({}, { counts: { from, to } }));
    expect(own(both, off)).toBe("Your own net worth goes down by $5,000.00, because Rentals doesn’t count in it. You can change that under Manage budgets.");
    expect(own(off, both)).toBe("Your own net worth goes up by $5,000.00, because Personal doesn’t count in it. You can change that under Manage budgets.");
    expect([own(both, both), own(off, off)]).toEqual([null, null]);
  });

  it("counts what's worth a look before moving", () => {
    expect([lookOver(1, 3), lookOver(2, 0), lookOver(0, 1), lookOver(0, 0)]).toEqual(["Look over 1 warning and 3 choices above", "Look over 2 warnings above", "Look over 1 choice above", ""]);
  });

  it("explains each loose end in words that match how many there are", () => {
    const end = (kind: LooseEnd["kind"], ...reasons: LooseEnd["reasons"]): LooseEnd => ({ kind, id: 1, name: "Repairs", amount: 5, reasons });
    const say = (loose: LooseEnd) => looseReasons(loose, "Personal", "Rentals")[0];
    expect(say(end("envelopes", { why: "purchases", count: 1, of: 1, last: "2026-11-03" }))).toMatch(/^Its only transaction is on something that moves\. The last was Nov 3, 2026\. If this envelope stays, that one still shows its name in Rentals\.$/);
    expect(say(end("envelopes", { why: "purchases", count: 1200, of: 1200, last: "2026-11-03" }))).toMatch(/^All 1,200 of its transactions are on something that moves\./);
    expect(say(end("envelopes", { why: "purchases", count: 3, of: 40, last: "2026-11-03" }))).toMatch(/^3 of its 40 transactions are on something that moves\./);
    expect(say(end("accounts", { why: "envelopes", count: 2, with: ["Taxes", "Repairs"], last: "2026-11-03" }))).toBe("2 transactions on it are in Taxes and Repairs, which move. The last was Nov 3, 2026. If this stays, they still show the envelope’s name in Personal.");
    expect(looseName({ kind: "transactions", id: null, name: null, amount: null, reasons: [{ why: "split", count: 2, ids: [1, 2], last: "2026-11-03" }] })).toBe("2 split transactions");
  });

  it("says what goes along", () => {
    expect(goesAlong(result())).toBeNull();
    expect(goesAlong(result({ transactions: 1 }))).toBe("1 transaction goes with it.");
    expect(goesAlong(result({ transactions: 1204, recurring: 3, moved: moved({ cards: [{ id: 1, name: "Card", amount: 0 }], goals: [{ id: 1, name: "New roof" }] }) }))).toBe("1,204 transactions, 3 recurring charges and the goal New roof go with them.");
    expect(goesAlong(result({ moved: moved({ goals: [{ id: 1, name: "New roof" }] }) }), true)).toBe("The goal New roof went with it.");
  });
});

describe("good to know", () => {
  it("says nothing when there's nothing to say", () => expect(known()).toEqual([]));

  it("says what the person will have to do afterward first", () => {
    expect(known({ banks: [{ name: "First Example Bank", accounts: ["Rental checking"], left: 0 }], already: 2, sameNames: ["Repairs"] })).toEqual([
      "First Example Bank stops updating Rental checking. Bank connections can’t move, so you’ll connect it again in Rentals.",
      "2 transactions look like ones Rentals already has. You can check for duplicates there afterward.",
      "Rentals already has an envelope named Repairs, so it’ll have two. You can rename one afterward.",
    ]);
  });

  it("says when a property stops getting its value by itself", () => {
    expect(known({}, { values: ["Oak Street"] })).toEqual(["Oak Street stops getting values from RentCast, because only Personal has a key for it. You can add your key in Rentals afterward."]);
  });

  it("puts several banks in one note", () => {
    expect(known({ banks: [{ name: "First Example Bank", accounts: ["Rental checking", "Rental savings"], left: 1 }, { name: "Second Example Bank", accounts: ["Rental card"], left: 0 }] })).toEqual([
      "First Example Bank stops updating Rental checking and Rental savings, and Second Example Bank stops updating Rental card. Bank connections can’t move, so you’ll connect them again in Rentals.",
    ]);
  });

  it("says when only one of them counts in their forecast", () => {
    const off = { netWorth: false, retirement: false };
    expect(known({}, { counts: { from: both, to: off } })).toEqual(["Personal counts in your retirement forecast and Rentals doesn’t, so your forecast changes."]);
    expect(known({}, { counts: { from: off, to: off } })).toEqual([]);
  });

  it("names who stops seeing it, who starts, and what else notices", () => {
    expect(known({ emails: [{ name: "Oak statements", moved: true }, { name: "Shared statements", moved: false }], tools: ["loans", "goals"], copies: { from: ["Taxes"], to: ["Food", "Gas"] } }, { loseSight: ["pat@example.test"], gainSight: ["sam@example.test"], keys: true })).toEqual([
      "pat@example.test can open Personal but not Rentals, so they won’t see what moves anymore.",
      "sam@example.test can open Rentals, so they’ll see what moves.",
      "Rentals gets archived envelopes named Food and Gas, with no money in them, so old transactions keep their names.",
      "Personal keeps an archived envelope named Taxes, with no money in it, so old transactions keep their names.",
      "Statements emailed for Oak statements arrive in Rentals from now on. The email address stays the same.",
      "The email address for Shared statements also brings in accounts that stay, so its statements keep arriving in Personal.",
      "Loans and Goals turn on in Rentals, because what moves uses them.",
      "API keys and AI apps connected to Personal but not Rentals won’t see what moved.",
    ]);
  });
});

describe("a move in the net worth history", () => {
  const move = (id: string, over: Partial<MoveResult> = {}, undoneAt: string | null = null) => ({ id, movedAt: "2026-12-01T15:00:00Z", undoneAt, gone: [], result: result(over) });

  it("explains the step in each budget's own line", () => {
    const moves = [move("a"), move("b", {}, "2026-12-02T00:00:00Z")];
    expect(worthMoves(moves, 1)).toEqual([{ id: "a", at: "2026-12-01T15:00:00Z", names: "Rental checking", into: false, other: "Rentals", amount: -5000 }]);
    expect(worthMoves(moves, 2)).toEqual([{ id: "a", at: "2026-12-01T15:00:00Z", names: "Rental checking", into: true, other: "Personal", amount: 5000 }]);
    expect(worthMoves(moves, 3)).toEqual([]);
  });

  it("says nothing when no net worth moved", () => {
    const same = { id: 1, name: "Personal", before: sums(10, 50), after: sums(5, 50) };
    expect(worthMoves([move("a", { from: same })], 1)).toEqual([]);
  });

  it("leaves out a move between two budgets that are added up", () => {
    const [personal, rentals] = [1, 2].map((id) => ({ moves: worthMoves([move("a")], id) }));
    expect(movesThatShow([personal, rentals])).toEqual([]);
    expect(movesThatShow([personal])).toHaveLength(1);
  });
});
