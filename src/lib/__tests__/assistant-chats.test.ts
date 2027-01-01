import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/ai/workspace/turn/route";
import { whatStays } from "@/components/new-look/assistant/remove-chat";
import { savedReport } from "../ai/assistant-server";

const chat = vi.hoisted(() => ({ report: vi.fn(), conversation: vi.fn() }));
vi.mock("@/lib/ai/assistant-server", async (load) => ({
  ...await load<typeof import("../ai/assistant-server")>(),
  assistantAccess: async () => ({ userId: "me", accountId: 12 }),
  readReport: chat.report,
  readConversation: chat.conversation,
  // This request was answered before, so the route stops once the report is accepted.
  reserveChat: async () => "answered",
}));
vi.mock("@/lib/ai/gemini-service", () => ({ geminiService: {} }));
vi.mock("@/lib/ai/context-builder", () => ({ buildUserContext: vi.fn() }));

const MADE_IT = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222", REPORT = "33333333-3333-4333-8333-333333333333";
const ask = async (conversationId: string | null, chatRemoved: boolean) => {
  chat.report.mockResolvedValue({
    id: REPORT, conversation_id: MADE_IT, chatRemoved,
    definition: { title: "Spending", description: "", period: "month", blocks: [{ source: "envelopes", view: "bars", title: "Spending" }] },
  });
  const body = JSON.stringify({ requestId: OTHER, conversationId, sourceReportId: REPORT, budget: 12, query: "Why?" });
  return (await POST(new NextRequest("http://localhost/api/ai/workspace/turn", { method: "POST", body }))).status;
};
beforeEach(() => { chat.conversation.mockResolvedValue({ messages: [] }); });

describe("a report whose chat was removed", () => {
  it("can start a new chat, but can't be pulled into someone's other chat", async () => {
    expect(await ask(null, true)).toBe(200);
    expect(await ask(OTHER, true)).toBe(400);
  });
  it("still belongs to its own chat until then", async () => {
    expect(await ask(MADE_IT, false)).toBe(200);
    expect(await ask(null, false)).toBe(400);
  });
  it("is marked from the chat, without passing the chat's details on", () => {
    const row = { id: REPORT, title: "Spending", conversation_id: MADE_IT, created_at: "", cadence: null, next_review: null };
    expect(savedReport({ ...row, ai_conversations: { is_archived: true } })).toEqual({ ...row, chatRemoved: true });
    expect(savedReport({ ...row, ai_conversations: { is_archived: null } }).chatRemoved).toBe(false);
  });
});

it("says which saved things outlive a chat", () => {
  const report = { cadence: null }, weekly = { cadence: "weekly" as const };
  expect(whatStays([])).toBe("");
  expect(whatStays([report])).toBe("The report it made stays in Reports.");
  expect(whatStays([weekly])).toBe("The report it made stays in Reports, and the review schedule won’t change.");
  expect(whatStays([report, weekly, weekly])).toBe("The 3 reports it made stay in Reports, and the review schedules won’t change.");
});
