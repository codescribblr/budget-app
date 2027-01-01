"use client";

import { useLayoutEffect } from "react";

// Pinch zoom changes the visual viewport too. Do not resize the dialog as
// the reader zooms or pans. A small difference can just be browser chrome.
export function popupBounds(
  layoutHeight: number,
  viewport: Pick<VisualViewport, "height" | "scale" | "offsetTop"> | null,
) {
  const keyboard = viewport?.scale === 1 && layoutHeight - viewport.height > 60;
  const height = keyboard ? viewport.height : layoutHeight;
  return {
    keyboard,
    height,
    top: keyboard ? viewport.offsetTop : 0,
    size: height <= 290 ? "tiny" : height <= 510 ? "short" : null,
  };
}

/** Portals are siblings of the app shell. Share the visible bounds with all of
 * them, including mobile browsers where the keyboard leaves 100dvh unchanged. */
export function usePopupViewport() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;

    function fit() {
      const { keyboard, height, top, size } = popupBounds(
        window.innerHeight,
        viewport,
      );
      if (keyboard) {
        root.style.setProperty("--nl-visible-height", height + "px");
        root.style.setProperty("--nl-visible-top", top + "px");
      } else {
        root.style.removeProperty("--nl-visible-height");
        root.style.removeProperty("--nl-visible-top");
      }
      root.toggleAttribute("data-nl-keyboard", keyboard);
      if (size) root.dataset.nlHeight = size;
      else delete root.dataset.nlHeight;
    }

    function resize() {
      fit();
      const field = document.activeElement;
      if (
        (!viewport || viewport.scale === 1) &&
        field instanceof HTMLElement &&
        field.matches("input, select, textarea, [contenteditable=true]") &&
        field.closest(
          ".nl-dialog, .nl-sheet, .ba-dialog, .new-look-theme[data-slot=popover-content]",
        )
      ) {
        field.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    }

    fit();
    const bounds = viewport ?? window;
    bounds.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", fit);
    return () => {
      bounds.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", fit);
      root.style.removeProperty("--nl-visible-height");
      root.style.removeProperty("--nl-visible-top");
      root.removeAttribute("data-nl-keyboard");
      delete root.dataset.nlHeight;
    };
  }, []);
}

/** An error or discard prompt can appear below the fold after a failed save
 * or an attempt to close from the top of a long form. Reveal its actions too. */
export function revealPopupFeedback(message: HTMLElement | null) {
  if (!message) return;
  const popup = message.closest(".nl-dialog, .nl-sheet");
  if (!popup || popup.scrollHeight <= popup.clientHeight) return;
  const footer = message.closest(
    "footer, .nl-setup-footer, .nl-mobile-review-footer",
  );
  const target =
    footer && footer.clientHeight <= popup.clientHeight ? footer : message;
  target.scrollIntoView({ block: "nearest", inline: "nearest" });
}
