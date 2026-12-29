import { NextRequest, NextResponse } from "next/server";
import { userHasAccountAccess } from "@/lib/account-context";
import { chooseWhatCounts } from "@/lib/what-counts";

/** Whether a budget counts in this person's net worth or retirement forecast. The body is { accountId, where, counts }. */
export async function PUT(request: NextRequest) {
  try {
    const { accountId, where, counts } = await request.json();
    if ((where !== "netWorth" && where !== "retirement") || typeof counts !== "boolean")
      return NextResponse.json({ error: "We couldn’t read that. Reload and try again." }, { status: 400 });
    if (!Number.isSafeInteger(accountId) || !(await userHasAccountAccess(accountId)))
      return NextResponse.json({ error: "You don’t have access to this budget" }, { status: 403 });
    await chooseWhatCounts(accountId, where, counts);
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Error choosing what counts:", error);
    return NextResponse.json({ error: "Couldn’t save that choice" }, { status: 500 });
  }
}
