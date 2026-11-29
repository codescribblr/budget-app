import { NextRequest, NextResponse } from "next/server";
import {
  assistantAccess,
  assistantFailure,
  AssistantError,
  releaseChat,
  reserveChat,
} from "@/lib/ai/assistant-server";
import { geminiService } from "@/lib/ai/gemini-service";
import { buildUserContext } from "@/lib/ai/context-builder";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { z } from "zod";

const chat = z.object({
  query: z.string().trim().min(1),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
      }),
    )
    .default([]),
});
export async function POST(request: NextRequest) {
  try {
    const scope = await assistantAccess();
    const input = chat.safeParse(await request.json().catch(() => null));
    if (!input.success)
      throw new AssistantError("Enter a valid chat message.", 400);
    const requestId = crypto.randomUUID();
    await reserveChat(scope, requestId);
    try {
      const { query, history } = input.data;
      const result = await geminiService.handleChat(
        query,
        await buildUserContext(scope.userId),
        history,
      );
      const { error } = await createServiceRoleClient()
        .from("ai_usage_tracking")
        .update({
          tokens_used: result.tokensUsed,
          response_time_ms: result.responseTimeMs,
          request_metadata: { queryLength: query.length },
        })
        .eq("id", requestId)
        .eq("user_id", scope.userId)
        .eq("account_id", scope.accountId);
      if (error) throw error;
      return NextResponse.json(result);
    } catch (error) {
      await releaseChat(scope, requestId);
      throw error;
    }
  } catch (error) {
    return assistantFailure(error);
  }
}
