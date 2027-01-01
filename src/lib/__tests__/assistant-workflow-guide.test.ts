import { describe, expect, it } from "vitest";
import { buildWorkflowPromptInstructions, getAppWorkflowDocumentation } from "../ai/workflow-guide";

describe("assistant envelope guidance", () => {
  it("points the new workspace to Envelopes and distinguishes drafts from balance changes", () => {
    const guide = getAppWorkflowDocumentation("new");
    expect(guide).toContain("[Envelopes](/new/budget)");
    expect(guide).not.toContain("/new/plan");
    expect(guide).not.toContain("/help/features/categories");
    for (const section of ["monthly-budget", "suggestions", "cover"]) {
      expect(guide).toContain(`/new/help/plan-your-month#${section}`);
    }
    // It names the new articles only, and never the wizards that setup replaced.
    expect(guide.match(/(?<!\/new)\/help\//g)).toBeNull();
    expect(guide).not.toMatch(/wizard/i);
    expect(buildWorkflowPromptInstructions("new")).toContain("/new/help/irregular-income");
    expect(guide).toContain("Review changes → Save changes");
    expect(guide).toContain("Allocate paycheck");
    expect(guide).toContain("Discarding budget edits cannot undo them");
  });

  it("keeps the classic chat on the original categories and funding guides", () => {
    const guide = getAppWorkflowDocumentation();
    expect(guide).toContain("Budget Categories");
    expect(guide).toContain("/help/features/categories");
    expect(guide).toContain("Money Movement");
    expect(guide).not.toContain("/new/budget");
    expect(guide).not.toContain("/help/features/envelopes");
    expect(guide).not.toContain("/new/help");
  });
});
