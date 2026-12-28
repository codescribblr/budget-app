export type EnvelopeTab = "activity" | "transfer" | "adjust";

export function envelopeReviewTarget(params: Pick<URLSearchParams, "get">) {
  const rawId = params.get("envelope");
  const id = rawId && /^\d+$/.test(rawId) ? Number(rawId) : NaN;
  const value = params.get("tab");
  const tab: EnvelopeTab = value === "transfer" || value === "activity" ? value : "adjust";
  return {
    categoryId: Number.isSafeInteger(id) && id > 0 ? id : null,
    tab,
  };
}

/** Which envelopes the list shows, like only the ones that need covering. */
export function envelopeFilter(params: Pick<URLSearchParams, "get">) {
  const value = params.get("filter");
  return value === "negative" || value === "surplus" ? value : "all";
}

/** Preserve the list's filter when opening or closing. */
export function envelopeReviewHref(
  categoryId: number | null,
  tab: EnvelopeTab = "adjust",
  search = "",
  path: "/new" | "/new/budget" = "/new/budget",
) {
  const params = new URLSearchParams(search);
  if (categoryId === null) {
    params.delete("envelope");
    params.delete("tab");
  } else {
    params.set("envelope", String(categoryId));
    params.set("tab", tab);
  }
  const query = params.toString();
  return `${path}${query ? `?${query}` : ""}`;
}

/** Detail pages remember the list’s filter for the way back, without carrying popup state with them. */
export function envelopeDetailHref(categoryId: number, search = "") {
  const filter = envelopeFilter(new URLSearchParams(search));
  return `/new/budget/${categoryId}${filter === "all" ? "" : `?filter=${filter}`}`;
}
