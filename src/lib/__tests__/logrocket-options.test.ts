import { describe, expect, it } from "vitest";
import { recordingOptions } from "../logrocket-options";

describe("what a session recording may hold", () => {
  const { network, browser, dom, console: written } = recordingOptions;
  it("keeps where a request went and whether it worked, and nothing that was in it", () => {
    const sent = network.requestSanitizer({ reqId: "1", method: "POST", url: "/api/transactions?search=Corner+Market", headers: { authorization: "x", "x-note": "Birthday" }, body: "{\"amount\":42.5}", referrer: "/new?q=Rome" });
    expect(sent).toEqual({ reqId: "1", method: "POST", url: "/api/transactions", headers: {}, body: undefined, referrer: undefined });
    expect(network.responseSanitizer({ reqId: "1", method: "GET", status: 500, headers: { "x-note": "Birthday" }, body: "{\"balance\":4250}" })).toEqual({ reqId: "1", method: "GET", status: 500, headers: {}, body: undefined });
  });
  it("hides the screen, fields, searches and everyday console notes", () => {
    expect(browser.urlSanitizer("https://example.test/new/transactions?q=Corner+Market#x")).toBe("https://example.test/new/transactions");
    expect([dom.inputSanitizer, dom.textSanitizer, dom.disablePageTitles]).toEqual([true, true, true]);
    expect(written.isEnabled).toEqual({ log: false, info: false, debug: false, warn: false, error: true });
  });
});
