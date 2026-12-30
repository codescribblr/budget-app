import { NextRequest, NextResponse } from "next/server";
import { whyNoUndo } from "@/lib/account-moves";
import { backAlready, movesRoute, pastMove, shortAfterUndo, undoMove, UUID } from "@/lib/move-accounts";

type Params = { params: Promise<{ id: string }> };

const undo = ({ params }: Params, onlyAsk: boolean) => movesRoute(onlyAsk ? "check whether this can be undone" : "undo this move", async (person) => {
  const { id } = await params;
  const move = UUID.test(id) ? await pastMove(person, id) : null;
  if (!move) return NextResponse.json({ error: "This move isn’t here.", code: "gone" }, { status: 404 });
  const answer = move.undoneAt ? null : await undoMove(person, id, onlyAsk), problem = answer && "problem" in answer ? answer : null;
  const reasons = problem ? whyNoUndo(problem, move.result.to.name) : [], later = !!problem && ["busy", "later", "failed"].includes(problem.problem);
  if (onlyAsk) {
    const twice = problem || move.undoneAt ? [] : await backAlready(move), short = answer && "undone" in answer ? shortAfterUndo(move, answer.available) : [];
    // It can go back while this looks. What the old budget has again is the real thing then, and not a second one that somebody could delete.
    const now = await pastMove(person, id);
    return NextResponse.json(now?.undoneAt ? { reasons: [], later: false, twice: [], short: [], undone: { ...now, next: null } } : { reasons, later, twice, short });
  }
  if (problem) return NextResponse.json({ error: `This move can’t be undone${later ? " right now" : ""}. ${reasons.join(" ")}`, code: problem.problem }, { status: 409 });
  return NextResponse.json({ ...await pastMove(person, id), next: null });
});

/** Whether it could be undone right now, and if not, why. */
export const GET = (_request: NextRequest, given: Params) => undo(given, true);
/** Puts everything back. */
export const POST = (_request: NextRequest, given: Params) => undo(given, false);
