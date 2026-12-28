import { expect, it } from "vitest";
import { importPaths } from "../import-paths";

it("keeps people in the interface they started an import in", () => {
  expect(importPaths(true).importPath("/map-columns?remap=true")).toBe("/new/imports/map-columns?remap=true");
  expect(importPaths(false).importPath()).toBe("/imports");
  expect([importPaths(true).transactionsPath, importPaths(false).transactionsPath]).toEqual(["/new/transactions", "/transactions"]);
});
