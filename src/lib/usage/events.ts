import { z } from "zod";

/**
 * The shape of what a page may send. Strict, so a request with anything extra in it
 * is refused as a whole. The words in it are checked against our own code after this.
 *
 * To record a new detail, add a number or a yes-or-no to `details`. The database
 * takes any of those, and refuses words, so it doesn't need to change.
 */
export const eventKinds = [
  "page_opened", "page_left", "page_returned", "item_opened",
  "tapped", "field_used", "panel_opened", "panel_closed",
  "saved", "failed", "problem",
] as const;

const words = z.string().min(1).max(80);
const count = (most: number) => z.number().int().min(0).max(most).optional();

export const usageEvent = z.strictObject({
  event: z.enum(eventKinds),
  /** Milliseconds between this happening and being sent. */
  ago: z.number().int().min(0).max(86_400_000),
  page: words,
  /** What sort of thing: a button, a text box, an envelope panel. */
  kind: z.string().regex(/^[a-z]{2,20}$/).optional(),
  label: words.optional(),
  /** The section, menu or panel it was in. */
  place: words.optional(),
  /** Where a link goes, or what a save was sent to, like "POST /api/goals". */
  target: words.optional(),
  item: z.number().int().positive().max(999_999_999_999_999).optional(),
  details: z.strictObject({
    seconds: count(86_400), scrolled: count(100),
    status: count(599), took: count(600_000),
    width: count(20_000), height: count(20_000), installed: z.boolean().optional(), dark: z.boolean().optional(),
  }).optional(),
});

export const usageBatch = z.strictObject({
  device: z.enum(["phone", "desktop"]),
  /** Made up each time the app loads and never kept, so two open tabs can be told apart. */
  tab: z.uuid(),
  /** The release they were using, so old numbers can be read against how the app was then. */
  version: z.string().regex(/^(?=.*[a-z])[a-z0-9][a-z0-9_-]{3,79}$/),
  events: z.array(usageEvent).min(1).max(150),
});

export type UsageEvent = z.infer<typeof usageEvent>;
export type EventKind = (typeof eventKinds)[number];
export const tellsMethod = /^(GET|POST|PUT|PATCH|DELETE) (\/.*)$/;
