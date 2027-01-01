import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getActiveAccountId, userHasAccountWriteAccess } from "@/lib/account-context";
import { readTags, saveTagChange, tagChange, TagRefusal } from "@/lib/db/tag-pages";
import { getAuthenticatedUser } from "@/lib/supabase-queries";

const budget = z.coerce.number().int().positive();
const refuse = (error: string, status: number, code?: string) => NextResponse.json({ error, code }, { status });

async function respond(wanted: unknown, change?: unknown) {
  try {
    const { supabase, user } = await getAuthenticatedUser();
    const budgetId = budget.safeParse(wanted).data;
    if (!budgetId) return refuse("That request couldn’t be read. Reload the page and try again.", 400);
    if ((await getActiveAccountId()) !== budgetId) return refuse("Your active budget changed. Reload to continue.", 409, "BUDGET_CHANGED");
    let made: number | null = null;
    if (change !== undefined) {
      if (!(await userHasAccountWriteAccess(budgetId))) return refuse("You can only view this budget, so you can’t change its tags.", 403);
      const parsed = tagChange.safeParse(change);
      if (!parsed.success) {
        // The ones tag-pages wrote for the person are whole sentences.
        const { message } = parsed.error.issues[0];
        return refuse(message.endsWith(".") ? message : "That change couldn’t be read. Reload the page and try again.", 400);
      }
      made = await saveTagChange(supabase, user.id, budgetId, parsed.data);
    }
    return NextResponse.json({ ...(await readTags(supabase, budgetId)), made }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return refuse("Unauthorized", 401);
    if (error instanceof TagRefusal) return refuse(error.message, error.status);
    console.error("Tags failed:", error);
    return refuse(change === undefined ? "We couldn’t load your tags." : "That didn’t save. Please try again.", 500);
  }
}

export const GET = (request: NextRequest) => respond(request.nextUrl.searchParams.get("budgetId"));

/** Changes one thing and gives back everything as it is now. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  return respond(body?.budgetId, body?.change ?? null);
}
