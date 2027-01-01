"use client";
import { useState } from "react";

/** Saves whether an article helped. It only says so once it's saved. */
export function useArticleFeedback(articlePath: string) {
  const [state, setState] = useState<"ask" | "saving" | "saved" | "failed">("ask");
  async function save(wasHelpful: boolean, feedbackText = "") {
    if (state === "saving") return;
    setState("saving");
    try {
      const response = await fetch("/api/help/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ articlePath, wasHelpful, feedbackText }),
      });
      setState(response.ok ? "saved" : "failed");
    } catch {
      setState("failed");
    }
  }
  /** They changed their answer, so an earlier failure no longer matters. */
  const restart = () => setState("ask");
  return { state, save, restart };
}
