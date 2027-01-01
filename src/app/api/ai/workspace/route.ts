import { NextRequest, NextResponse } from "next/server";
import {
  assistantAccess,
  assistantFailure,
  getChatQuota,
  reportColumns,
  savedReport,
} from "@/lib/ai/assistant-server";
import { fetchAllPages } from "@/lib/supabase/fetch-all-pages";

export async function GET(request: NextRequest) {
  try {
    const scope = await assistantAccess(
      Number(request.nextUrl.searchParams.get("budget")),
    );
    const [conversations, reports, quota] = await Promise.all([
      fetchAllPages(async (from, to) => {
        const { data, error } = await scope.supabase
          .from("ai_conversations")
          .select("id,title,updated_at")
          .eq("user_id", scope.userId)
          .eq("account_id", scope.accountId)
          .eq("is_archived", false)
          .order("updated_at", { ascending: false })
          .order("id")
          .range(from, to);
        if (error) throw error;
        return data;
      }),
      fetchAllPages(async (from, to) => {
        const { data, error } = await scope.supabase
          .from("ai_reports")
          .select(reportColumns)
          .eq("ai_conversations.account_id", scope.accountId)
          .eq("ai_conversations.user_id", scope.userId)
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, to);
        if (error) throw error;
        return (data as unknown as Parameters<typeof savedReport>[0][]).map(savedReport);
      }),
      getChatQuota(scope),
    ]);
    return NextResponse.json({ conversations, reports, quota });
  } catch (error) {
    return assistantFailure(error);
  }
}
