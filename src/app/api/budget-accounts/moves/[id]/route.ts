import { NextRequest, NextResponse } from "next/server";
import { movesRoute, pastMove, UUID, whatsNext } from "@/lib/move-accounts";

type Params = { params: Promise<{ id: string }> };

export const GET = (_request: NextRequest, { params }: Params) => movesRoute("load this move", async (person) => {
  const { id } = await params;
  const move = UUID.test(id) ? await pastMove(person, id) : null;
  return move ? NextResponse.json({ ...move, next: await whatsNext(move) }) : NextResponse.json({ error: "This move isn’t here.", code: "gone" }, { status: 404 });
});
