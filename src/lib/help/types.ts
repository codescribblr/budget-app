import type { FeatureName } from "@/lib/feature-flags";

export const helpGroups = {
  wrong: { title: "Something looks wrong", detail: "A number doesn’t add up, or something’s missing." },
  happened: { title: "Something just happened", detail: "You got paid, overspent, or got a refund." },
  setup: { title: "Set something up", detail: "Your plan, imports, goals and sharing." },
  account: { title: "Reports, tools and your login", detail: "How it all works, what you can turn on, and signing in." },
} as const;
export type HelpGroup = keyof typeof helpGroups;

/** What an article can show from the reader's own budget. */
export type HelpNumbers = "available" | "balances" | "overspent" | "review";

/** Article text is plain, with `**labels on the screen**` and `[links](/new/...)`. */
export interface HelpArticle {
  slug: string;
  /** What somebody with this problem would say. */
  title: string;
  /** Shown under the title in lists and search. */
  summary: string;
  group: HelpGroup;
  /** The short answer. It comes before anything else. */
  answer: string;
  numbers?: HelpNumbers;
  /** The main place to go. */
  action?: { label: string; href: string };
  steps?: { title: string; text: string }[];
  stepsTitle?: string;
  /** What to check next, and what people ask after reading the answer. */
  more?: { id?: string; title: string; text: string }[];
  related: string[];
  /** Pages this is about. Help puts it first when somebody comes from one of them. */
  pages: string[];
  /** Everyday words for it that aren't in the title. */
  words: string;
  /** Budget tools it's about. The article says so when they're off. */
  needs?: readonly FeatureName[];
}
