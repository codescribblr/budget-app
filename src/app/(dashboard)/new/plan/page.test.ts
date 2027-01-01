import { describe, expect, it, vi } from "vitest";
import Page from "./page";

vi.mock("next/navigation", () => ({
  redirect: (href: string) => { throw new Error(href); },
}));

describe("old Monthly plan links", () => {
  it("opens Envelopes directly", async () => {
    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow(/^\/new\/budget$/);
  });
  it("keeps the budget and every query value on the same local destination", async () => {
    const searchParams = Promise.resolve({ budget: "42", tag: ["A & B", "C"], blank: "", absent: undefined });
    await expect(Page({ searchParams })).rejects.toThrow(
      new Error("/new/budget?budget=42&tag=A+%26+B&tag=C&blank="),
    );
  });
});
