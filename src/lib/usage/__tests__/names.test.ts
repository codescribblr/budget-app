import { describe, expect, it } from "vitest";
import { featureLabel, flows, pageLabel, saveNames } from "../names";

describe("plain names for the report", () => {
  it("names a page, and makes a readable name for one nobody has named", () => {
    expect(["/new", "/new/budget/[id]", "/new/settings/backup", "/transactions", "/categories/[id]", "/help", "/new/brand-new-page", "other"].map(pageLabel))
      .toEqual(["Home", "One envelope", "Settings, backup", "Transactions (classic)", "Categories, one item (classic)", "Help", "Brand new page", "Anything else"]);
  });

  it("groups saves into tools, leaves out ones the app makes by itself, and keeps the rest", () => {
    const names = saveNames(["/api/transfers/envelopes", "/api/categories/[id]", "/api/checkins", "/api/tag-rules"]);
    expect(names["POST /api/transfers/envelopes"]).toBe("move_money");
    expect(names["PATCH /api/categories/[id]"]).toBe("edit_envelope");
    expect(names["POST /api/checkins"]).toBe("");
    expect(names).not.toHaveProperty(["POST /api/tag-rules"]);
    expect([featureLabel("move_money"), featureLabel("POST /api/tag-rules"), featureLabel("DELETE /api/tags/[id]")]).toEqual(["Move money between envelopes", "Save: tag rules", "Delete: tags, one item"]);
  });

  it("follows each thing people start from one real step to another", async () => {
    const { readApp } = await import("../../../../scripts/generate-app-words.mjs");
    const { pages, sends } = readApp(process.cwd());
    for (const mark of flows.flatMap((flow) => [...flow.starts, ...flow.ends])) expect([...pages, ...sends], mark).toContain(mark.split(" ").at(-1));
  });
});
