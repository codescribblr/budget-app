/**
 * The Subscriptions pages are a local preview on made-up data. Everywhere else
 * they answer "not found" and nothing links to them. Releasing them means more
 * than flipping this: see the release list in docs/SUBSCRIPTIONS.md.
 */
export const showSubscriptions = process.env.NODE_ENV === "development";
