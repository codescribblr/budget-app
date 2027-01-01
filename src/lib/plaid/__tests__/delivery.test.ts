import { it, expect, vi } from "vitest";
const state = vi.hoisted(() => ({
  row: {
    id: 1,
    user_id: "owner",
    notification_type_id: "plaid_connection_attention",
    title: "Bank",
    message: "Reconnect",
    action_url: "https://example.test/settings/automatic-imports?connection=abc",
    scheduled_for: "2000-01-01",
    sent_at: null,
    plaid_attempts: 0,
    plaid_push_done: false,
    email_sent: false,
  },
  push: vi.fn(),
}));
vi.mock("@/lib/push-notification-sender", () => ({
  sendPushNotificationToUser: state.push,
}));
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({
    from: (table: string) => {
      let patch: any = null;
      let single = false;
      const filters: any[] = [];
      function result() {
        if (table === "push_subscriptions")
          return { data: [{ id: 4 }], error: null };
        const row: any = state.row;
        if (
          !filters.every(([k, v, op]) =>
            op === "lte" ? row[k] <= v : row[k] === v,
          )
        )
          return { data: single ? null : [], error: null };
        if (patch) Object.assign(row, patch);
        return { data: single ? { ...row } : [{ ...row }], error: null };
      }
      const q = {
        select: () => q,
        limit: () => q,
        eq: (k: string, v: unknown) => {
          filters.push([k, v, "eq"]);
          return q;
        },
        is: (k: string, v: unknown) => {
          filters.push([k, v, "eq"]);
          return q;
        },
        lte: (k: string, v: unknown) => {
          filters.push([k, v, "lte"]);
          return q;
        },
        update: (v: any) => {
          patch = v;
          return q;
        },
        maybeSingle: () => {
          single = true;
          return Promise.resolve(result());
        },
        then: (ok: any, fail: any) => Promise.resolve(result()).then(ok, fail),
      };
      return q;
    },
  }),
}));
import { NotificationService } from "@/lib/notifications/notification-service";
it("retries a failed email without sending a second successful push and saves final delivery", async () => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://example.test");
  const svc = new NotificationService();
  vi.spyOn(svc, "getUserPreferences").mockResolvedValue({
    emailEnabled: true,
    inAppEnabled: true,
    pushEnabled: true,
    settings: {},
  });
  vi.spyOn(svc as any, "logDelivery").mockResolvedValue(undefined);
  const mail = vi
    .spyOn(svc as any, "sendEmailNotification")
    .mockRejectedValueOnce(Error("mail outage"))
    .mockResolvedValueOnce(undefined);
  state.push.mockResolvedValue({ sent: 1, failed: 0 });
  await svc.sendPlaidAlerts();
  expect(state.row.plaid_push_done).toBe(true);
  expect(state.row.sent_at).toBeNull();
  expect(state.row.email_sent).toBe(false);
  state.row.scheduled_for = "2000-01-01";
  await svc.sendPlaidAlerts();
  expect(state.row.email_sent).toBe(true);
  expect(state.row.sent_at).toBeTruthy();
  await svc.sendPlaidAlerts();
  expect(mail).toHaveBeenCalledTimes(2);
  expect(state.push).toHaveBeenCalledTimes(1);
  expect(state.push.mock.calls[0][1].data.url).toBe(state.row.action_url + "&fromNotification=1");
  vi.unstubAllEnvs();
});
