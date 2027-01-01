import { NextResponse } from "next/server";
import { getAuthenticatedUser, isFeatureEnabled } from "@/lib/supabase-queries";
import { getActiveAccountId } from "@/lib/account-context";
import {
  requirePremiumSubscription,
  PremiumRequiredError,
} from "@/lib/subscription-utils";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { USER_LIMITS } from "./constants";
import type { ChatQuota, SavedReport } from "./report-definition";

export class AssistantError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly quota?: ChatQuota,
  ) {
    super(message);
  }
}

export async function assistantAccess(expectedBudget?: number) {
  const { user, supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  if (!accountId) throw new AssistantError("Select a budget to continue.", 400);
  if (expectedBudget !== undefined && expectedBudget !== accountId)
    throw new AssistantError(
      "Your active budget changed. Reload to continue.",
      409,
    );
  await requirePremiumSubscription(accountId);
  if (!(await isFeatureEnabled("ai_chat")))
    throw new AssistantError(
      "Enable AI Features in budget settings to use the assistant.",
      403,
    );
  return { userId: user.id, accountId, supabase };
}
type Scope = Awaited<ReturnType<typeof assistantAccess>>;

export function assistantFailure(error: unknown) {
  if (error instanceof AssistantError)
    return NextResponse.json(
      { error: error.message, quota: error.quota },
      { status: error.status },
    );
  if (error instanceof PremiumRequiredError)
    return NextResponse.json(
      { error: "The budget assistant requires Premium." },
      { status: 403 },
    );
  if (error instanceof Error && error.message === "Unauthorized")
    return NextResponse.json(
      { error: "Sign in to use the assistant." },
      { status: 401 },
    );
  console.error(
    "Assistant request failed",
    error instanceof Error ? error.name : "Database error",
  );
  return NextResponse.json(
    {
      error: "The assistant could not complete this request. Please try again.",
    },
    { status: 503 },
  );
}

async function quotaRequest(
  scope: Pick<Scope, "userId" | "accountId">,
  requestId?: string,
) {
  const { data, error } = await createServiceRoleClient().rpc(
    "assistant_chat_quota",
    {
      p_user: scope.userId,
      p_account: scope.accountId,
      p_daily: USER_LIMITS.daily.chat,
      p_request: requestId ?? null,
    },
  );
  if (error || !data)
    throw new AssistantError(
      "Usage is temporarily unavailable. Try again before sending a message.",
      503,
    );
  return data as ChatQuota & { duplicate?: boolean; conversationId?: string };
}
export function getChatQuota(scope: Pick<Scope, "userId" | "accountId">) {
  return quotaRequest(scope);
}

export async function reserveChat(scope: Scope, id: string) {
  const result = await quotaRequest(scope, id);
  if (result.duplicate && !result.conversationId)
    throw new AssistantError("This message is already being processed.", 409);
  if (result.blocked)
    throw new AssistantError(
      "Your chat allowance has been used. You can still open saved reports.",
      429,
      result,
    );
  return result.conversationId;
}

export async function releaseChat(scope: Scope, id: string) {
  const { error } = await createServiceRoleClient()
    .from("ai_usage_tracking")
    .delete()
    .eq("id", id)
    .eq("user_id", scope.userId)
    .eq("account_id", scope.accountId)
    .contains("request_metadata", { reserved: true });
  if (error)
    throw new AssistantError(
      "The request status could not be confirmed. Refresh your workspace before retrying.",
      503,
    );
}

export async function readConversation(scope: Scope, id: string) {
  const { data, error } = await scope.supabase
    .from("ai_conversations")
    .select("id,title,messages,updated_at")
    .eq("user_id", scope.userId)
    .eq("account_id", scope.accountId)
    .eq("is_archived", false)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data)
    throw new AssistantError(
      "This conversation is unavailable in this budget.",
      404,
    );
  return data;
}
export const reportColumns =
  "id,title,conversation_id,created_at,cadence,next_review,ai_conversations!inner(account_id,user_id,is_archived)";
type ReportRow = Omit<SavedReport, "chatRemoved"> & {
  ai_conversations: { is_archived: boolean | null };
};
export function savedReport<T extends ReportRow>({ ai_conversations, ...report }: T) {
  return { ...report, chatRemoved: ai_conversations.is_archived === true };
}
export async function readReport(scope: Scope, id: string) {
  const { data, error } = await scope.supabase
    .from("ai_reports")
    .select(reportColumns + ",definition")
    .eq("id", id)
    .eq("ai_conversations.user_id", scope.userId)
    .eq("ai_conversations.account_id", scope.accountId)
    .maybeSingle();
  if (error) throw error;
  if (!data)
    throw new AssistantError(
      "This private report is unavailable in this budget.",
      404,
    );
  // Dynamic selection includes an embedded membership filter.
  return savedReport(data as unknown as ReportRow & { definition: unknown });
}
