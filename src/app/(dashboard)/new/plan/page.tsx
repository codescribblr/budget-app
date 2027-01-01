import { redirect } from "next/navigation";

/** Keep bookmarked plan links, including the budget they were saved for. */
export default async function Page({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (Array.isArray(value)) {
      for (const item of value) query.append(key, item);
    } else if (value !== undefined) query.set(key, value);
  }
  redirect(`/new/budget${query.size ? `?${query}` : ""}`);
}
