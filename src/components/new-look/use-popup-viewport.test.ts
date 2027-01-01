import { describe, expect, it, vi } from "vitest";
import { popupBounds, revealPopupFeedback } from "./use-popup-viewport";

describe("popup viewport", () => {
  it("keeps the layout height when browser chrome or zoom changes the visible area", () => {
    const unchanged = { height: 800, top: 0, keyboard: false, size: null };
    expect(popupBounds(800, null)).toEqual(unchanged);
    expect(popupBounds(800, { height: 765, offsetTop: 12, scale: 1 })).toEqual(
      unchanged,
    );
    expect(popupBounds(800, { height: 400, offsetTop: 140, scale: 2 })).toEqual(
      unchanged,
    );
  });

  it("fits the area above a keyboard even when the layout viewport does not resize", () => {
    expect(popupBounds(844, { height: 365, scale: 1, offsetTop: 30 })).toEqual({
      height: 365,
      top: 30,
      keyboard: true,
      size: "short",
    });
    expect(popupBounds(844, { height: 210, scale: 1, offsetTop: 0 }).size).toBe(
      "tiny",
    );
  });

  it("switches to one scroller in landscape and recovers on rotation", () => {
    expect(popupBounds(350, null).size).toBe("short");
    expect(popupBounds(260, null).size).toBe("tiny");
    expect(popupBounds(750, null).size).toBeNull();
  });
});

describe("popup feedback", () => {
  it("retains the current scroll position if the actions are already visible", () => {
    const message = {
      closest: () => ({ scrollHeight: 550, clientHeight: 550 }),
      scrollIntoView: vi.fn(),
    };
    revealPopupFeedback(message as unknown as HTMLElement);
    expect(message.scrollIntoView).not.toHaveBeenCalled();
  });

  it("reveals error and retry together, or the message first for a very tall footer", () => {
    const popup = { scrollHeight: 1400, clientHeight: 260 };
    const footer = { clientHeight: 140, scrollIntoView: vi.fn() };
    const message = {
      closest: (selector: string) =>
        selector.includes(".nl-dialog") ? popup : footer,
      scrollIntoView: vi.fn(),
    };
    revealPopupFeedback(message as unknown as HTMLElement);
    expect(footer.scrollIntoView).toHaveBeenCalledOnce();
    expect(message.scrollIntoView).not.toHaveBeenCalled();
    footer.clientHeight = 340;
    revealPopupFeedback(message as unknown as HTMLElement);
    expect(message.scrollIntoView).toHaveBeenCalledOnce();
  });
});
