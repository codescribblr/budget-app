import { NextRequest, NextResponse } from "next/server";
import { moveAccounts, moveOptions, moveProblem, movesRoute, readMove, UUID } from "@/lib/move-accounts";

/** Everything in a budget that could go to another one. */
export const GET = (request: NextRequest) => movesRoute("load what can move", async (person) => {
  const from = Number(request.nextUrl.searchParams.get("from"));
  const options = await moveOptions(person, Number.isSafeInteger(from) ? from : 0);
  return "problem" in options ? moveProblem(options) : NextResponse.json(options);
});

/** Backs up both budgets, then moves them. Sending the same id again answers with the move that's already done. */
export const POST = (request: NextRequest) => movesRoute("move these", async (person) => {
  const body = await request.json().catch(() => null), move = readMove(body);
  if (!move || !UUID.test(body.id) || typeof body.check !== "string") return NextResponse.json({ error: "Something was missing. Reload the page and try again." }, { status: 400 });
  const moved = await moveAccounts(person, body.id, move, body.check);
  return "problem" in moved ? moveProblem(moved) : NextResponse.json(moved);
});
