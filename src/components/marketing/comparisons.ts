/** Every comparison page, in the order they're linked. */
export const comparisons = [
  { competitor: "YNAB", href: "/jarback-vs-ynab" },
  { competitor: "EveryDollar", href: "/jarback-vs-everydollar" },
  { competitor: "Goodbudget", href: "/jarback-vs-goodbudget" },
  { competitor: "Rocket Money", href: "/jarback-vs-rocket-money" },
] as const;

export type Competitor = (typeof comparisons)[number]["competitor"];
