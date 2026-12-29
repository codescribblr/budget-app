import { NextResponse } from "next/server";
import { movesRoute, pastMoves } from "@/lib/move-accounts";

export const GET = () => movesRoute("load your moves", async (person) => NextResponse.json(await pastMoves(person)));
