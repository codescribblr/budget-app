import { NextRequest, NextResponse } from "next/server";
import { moveProblem, movesRoute, previewMove, readMove } from "@/lib/move-accounts";

/** What a move would do to both budgets. Nothing is saved. */
export const POST = (request: NextRequest) => movesRoute("check this move", async (person) => {
  const move = readMove(await request.json().catch(() => null));
  if (!move) return NextResponse.json({ error: "Something was missing. Reload the page and try again." }, { status: 400 });
  const preview = await previewMove(person, move);
  return "problem" in preview ? moveProblem(preview) : NextResponse.json(preview);
});
