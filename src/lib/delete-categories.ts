type Named = { id: number; name: string };
type Refused = Named & { reason: string };

/** One at a time, to keep the server's load reasonable. One refusal doesn't stop the rest. */
export async function deleteCategories(categories: Named[]) {
  const deleted = new Set<number>();
  const refused: Refused[] = [];
  for (const { id, name } of categories) {
    const reason = await fetch(`/api/categories/${id}`, { method: 'DELETE' }).then(
      async (response) => response.ok ? null : ((await response.json().catch(() => null))?.error ?? 'Something went wrong. Try again.'),
      () => "We couldn't reach the server. Check your connection and try again."
    );
    if (reason) refused.push({ id, name, reason });
    else deleted.add(id);
  }
  return { deleted, refused };
}

/** Names each category with its reason, and says a shared reason once. */
export function explainRefused(refused: Refused[]) {
  const names = new Map<string, string[]>();
  for (const { name, reason } of refused) names.set(reason, [...(names.get(reason) ?? []), name]);
  return [...names].map(([reason, list]) => `${list.join(', ')}: ${reason}`).join(' ');
}
