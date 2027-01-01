import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import EnvelopesHelpPage from "@/app/(dashboard)/help/features/envelopes/page";
import { helpPages } from "@/lib/help-pages";

describe("Envelopes help", () => {
  const html = renderToStaticMarkup(<EnvelopesHelpPage />);
  const article = helpPages.find(({ href }) => href === "/help/features/envelopes");

  it("supports the same direct links in Help, the FAQs and the assistant", () => {
    expect(article).toBeDefined();
    expect(html).toContain(`>${article!.title}</h1>`);
    for (const section of ["monthly-budget", "suggestions", "cover"]) {
      expect(html).toContain(`href="#${section}"`);
      expect(html).toContain(`id="${section}"`);
    }
  });

  it("links to the merged planner and filtered overdrawn list, with a path back to Classic help", () => {
    expect(html).toContain('href="/new/budget"');
    expect(html).toContain('href="/new/budget?filter=negative"');
    expect(html).toContain('href="/help/features/categories"');
    expect(html).not.toContain('href="/new/plan');
  });
});
