import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import { directoryFilters, type DirectoryFilter } from "@/lib/admin-reports/users";
import { createServiceRoleClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const query = z.object({
  filter: z.enum(Object.keys(directoryFilters) as DirectoryFilter[]).default("all"),
  admins: z.enum(["include", "exclude"]).default("include"),
  search: z.string().trim().max(320).default(""),
  page: z.coerce.number().int().min(1).max(2_147_483_647).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(50),
});

export async function GET(request: Request) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "Admin access required" }, { status: 403 });
  }
  const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return NextResponse.json({ error: "Check the user filters and page." }, { status: 400 });
  const { search, filter, admins, page, perPage } = parsed.data;
  try {
    const { data, error } = await createServiceRoleClient().rpc("admin_user_directory", {
      p_search: search, p_filter: filter, p_include_admin: admins === "include", p_page: page, p_per_page: perPage,
    });
    if (error || !data) throw error;
    return NextResponse.json({ ...data, page, perPage }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "We couldn’t load users. Please try again." }, { status: 500 });
  }
}
