import { NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { getActiveAccountId, getAccountById, userHasAccountWriteAccess } from "@/lib/account-context";
import { aiRateLimiter } from "@/lib/ai/rate-limiter";
import { GEMINI_MODELS } from "@/lib/ai/constants";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { parseJson } from "./ai";
import { answersSchema } from "./payload";
import type { SetupState, SetupStatus } from "./types";

type Supabase = Awaited<ReturnType<typeof getAuthenticatedUser>>["supabase"];
export const setupAiAvailable = () => !!process.env.GOOGLE_GEMINI_API_KEY;

const rows = async (query: PromiseLike<{ count: number | null; error: unknown }>) => {
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
};
/** Setup only ever fills a budget that has nothing in it yet. */
async function isEmptyBudget(supabase: Supabase, budgetId: number) {
  const head = { count: "exact" as const, head: true };
  const [accounts, cards, income, envelopes] = await Promise.all([
    rows(supabase.from("accounts").select("id", head).eq("account_id", budgetId)),
    rows(supabase.from("credit_cards").select("id", head).eq("account_id", budgetId)),
    rows(supabase.from("income_streams").select("id", head).eq("account_id", budgetId)),
    rows(supabase.from("categories").select("id", head).eq("account_id", budgetId).eq("is_system", false).not("is_buffer", "is", true)),
  ]);
  return accounts + cards + income + envelopes === 0;
}
export async function yearlyEnvelopesEnabled(supabase: Supabase, budgetId: number) {
  const { data, error } = await supabase.from("user_feature_flags").select("enabled").eq("account_id", budgetId).eq("feature_name", "category_types").maybeSingle();
  if (error) throw error;
  return data?.enabled === true;
}

export async function loadSetup(): Promise<SetupState | null> {
  const { supabase, user } = await getAuthenticatedUser();
  const budgetId = await getActiveAccountId();
  if (!budgetId) return null;
  const [budget, canEdit, empty, yearly, saved, skipped] = await Promise.all([
    getAccountById(budgetId), userHasAccountWriteAccess(budgetId), isEmptyBudget(supabase, budgetId), yearlyEnvelopesEnabled(supabase, budgetId),
    supabase.from("budget_setups").select("status,step,answers,result,milestones,completed_at").eq("account_id", budgetId).maybeSingle(),
    supabase.from("settings").select("value").eq("account_id", budgetId).eq("user_id", user.id).eq("key", "budget_wizard_skipped").maybeSingle(),
  ]);
  if (saved.error) throw saved.error;
  const answers = answersSchema.safeParse(saved.data?.answers);
  return {
    budgetId, budgetName: budget?.name ?? "Your budget", canEdit, empty, ai: setupAiAvailable(), yearlyEnvelopes: yearly,
    // Someone who skipped the earlier welcome wizard is not asked again.
    status: (saved.data?.status as SetupStatus | undefined) ?? (skipped.data?.value === "true" ? "skipped" : null),
    step: saved.data?.step ?? null, answers: answers.success ? answers.data : null,
    result: saved.data?.result ?? {}, milestones: saved.data?.milestones ?? {}, completedAt: saved.data?.completed_at ?? null,
  };
}

export const fail = (error: string, status: number, code?: string) => NextResponse.json({ error, ...(code ? { code } : {}) }, { status });
/** Every write names the budget it was made for, so switching budgets in another tab cannot misfile it. */
export async function setupWriter(body: unknown) {
  const { supabase, user } = await getAuthenticatedUser();
  const budgetId = await getActiveAccountId();
  if (!budgetId) return { error: fail("Choose a budget first.", 400) };
  if (!body || typeof body !== "object" || (body as { budgetId?: unknown }).budgetId !== budgetId)
    return { error: fail("The active budget changed. Reload to continue.", 409, "BUDGET_CHANGED") };
  if (!(await userHasAccountWriteAccess(budgetId))) return { error: fail("You can view this budget but not change it.", 403) };
  return { supabase, user, budgetId };
}
export function setupFailure(error: unknown, message: string) {
  if (error instanceof Error && error.message === "Unauthorized") return fail("Your session ended. Sign in again.", 401);
  console.error("Budget setup:", error);
  return fail(message, 500);
}

/** One JSON answer from Gemini, counted against the person's daily setup allowance. */
export async function askSetupModel<T>(userId: string, budgetId: number, task: string, prompt: string, read: (value: unknown) => T) {
  if (!setupAiAvailable()) return { error: fail("AI help isn’t available right now. You can fill this in yourself.", 503, "AI_UNAVAILABLE") };
  const limit = await aiRateLimiter.checkLimit(userId, "setup");
  if (!limit.allowed) return { error: fail("You’ve used today’s AI help for setup. You can keep going without it.", 429, "AI_LIMIT") };
  const started = Date.now();
  try {
    const model = new GoogleGenerativeAI(process.env.GOOGLE_GEMINI_API_KEY!).getGenerativeModel({ model: GEMINI_MODELS.pro });
    const result = await model.generateContent({
      contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0 },
    }, { timeout: 45_000 });
    const usage = result.response.usageMetadata;
    // Count the request even when its answer turns out to be unusable.
    await aiRateLimiter.recordUsage(userId, budgetId, "setup", usage?.totalTokenCount ?? 0, usage?.promptTokenCount ?? 0, usage?.candidatesTokenCount ?? 0, Date.now() - started, { task });
    return { value: read(parseJson(result.response.text())) };
  } catch (error) {
    // Never log the prompt: it holds someone's description of their money.
    console.error(`Setup AI (${task}) failed:`, error instanceof Error ? error.name : "unknown");
    return { error: fail("AI couldn’t read that just now. Your words are still here. Try again, or fill it in yourself.", 502, "AI_FAILED") };
  }
}
