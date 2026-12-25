import { NextResponse } from "next/server";
import { z } from "zod";
import { factsSchema, STORY_LIMIT, storyPrompt } from "@/lib/setup/ai";
import { isDate } from "@/lib/setup/schedule";
import { askSetupModel, fail, setupFailure, setupWriter } from "@/lib/setup/server";

const input = z.object({ budgetId: z.number(), today: z.string().refine(isDate), story: z.string().trim().min(10).max(STORY_LIMIT) });
/** Reads someone's own words into form rows. Nothing is saved here; the person reviews every row. */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const writer = await setupWriter(body);
    if (writer.error) return writer.error;
    const parsed = input.safeParse(body);
    if (!parsed.success) return fail("Write a sentence or two about your money first.", 400);
    const result = await askSetupModel(writer.user.id, writer.budgetId, "understand", storyPrompt(parsed.data.story, parsed.data.today), (value) => factsSchema.parse(value));
    return result.error ?? NextResponse.json({ facts: result.value });
  } catch (error) { return setupFailure(error, "Your description could not be read. It’s still here; try again."); }
}
