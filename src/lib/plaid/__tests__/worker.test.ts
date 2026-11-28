import { afterEach, expect, it, vi } from "vitest";
import { registerServiceWorker } from "@/lib/push-notifications";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("waits for activation before handing a registration to Chrome PushManager", async () => {
  const active = { active: { state: "activated" } };
  let activate!: (r: unknown) => void;
  const ready = new Promise((r) => {
    activate = r;
  });
  vi.stubGlobal("navigator", {
    serviceWorker: {
      register: vi.fn().mockResolvedValue({ active: null }),
      ready,
    },
  });
  const result = registerServiceWorker();
  activate(active);
  expect(await result).toBe(active);
});
it("allows another attempt if installation never activates", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("navigator", {
    serviceWorker: {
      register: vi.fn().mockResolvedValue({ active: null }),
      ready: new Promise(() => {}),
    },
  });
  const result = registerServiceWorker();
  await vi.advanceTimersByTimeAsync(15001);
  expect(await result).toBeNull();
});
