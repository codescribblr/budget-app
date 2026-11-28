import { beforeEach, afterEach, vi, it, expect } from "vitest";
const store = vi.hoisted(() => ({ send: vi.fn(), remove: vi.fn() }));
vi.mock("web-push", () => ({
  default: { setVapidDetails: vi.fn(), sendNotification: store.send },
}));
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({
    from: () => ({
      select: () => ({
        eq: async () => ({
          data: [{ id: 1, endpoint: "test", auth: "test", p256dh: "test" }],
        }),
      }),
      delete: () => ({ in: store.remove }),
    }),
  }),
}));
import { sendPushNotificationToUser } from "@/lib/push-notification-sender";
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "test");
  vi.stubEnv("VAPID_PRIVATE_KEY", "test");
});
afterEach(() => vi.unstubAllEnvs());
it.each([429, 503, 410, 404])(
  "retains browser registration after transient failures, prunes expired devices (%s)",
  async (statusCode) => {
    store.send.mockRejectedValue({ statusCode });
    const r = await sendPushNotificationToUser("owner", {
      title: "Reconnect bank",
      body: "Sign in",
      data: { url: "/settings/automatic-imports" },
    });
    expect(r.failed).toBe(1);
    if (statusCode === 410 || statusCode === 404)
      expect(store.remove).toHaveBeenCalledWith("id", [1]);
    else expect(store.remove).not.toHaveBeenCalled();
  },
);
