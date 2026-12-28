import { NextResponse } from "next/server";
import { getActiveAccountId } from "./account-context";
import { getAuthenticatedUser } from "./supabase-queries";
import { scheduleCategoryOverBudgetCheck } from "./budget/budget-alert-check";
const BAD_DETAILS = new Set([
  "22P02",
  "22003",
  "22007",
  "22008",
  "23502",
  "23503",
  "23514",
]);
/** Why save_transaction_command turned a change down, in words for whoever sent it. Null when the fault isn't theirs. */
export function transactionRefusal(error: { code: string; message: string }) {
  if (error.code === "22023") return error.message;
  return BAD_DETAILS.has(error.code)
    ? "Check the transaction details and linked records."
    : null;
}
/** The database turned a change down and saved nothing. The message is for whoever sent it. */
export class TransactionRefusedError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export const refusedResponse = (error: unknown) =>
  error instanceof TransactionRefusedError
    ? NextResponse.json({ error: error.message }, { status: error.status })
    : null;
/** Saves, adds (no id) or removes a transaction and moves its envelope money, all in one step. */
export async function saveTransactionCommand(change: {
  budgetId: number;
  id: number | null;
  revision: string | null;
  patch: object;
  remove?: boolean;
  operationId: string | null;
}) {
  const { supabase } = await getAuthenticatedUser();
  const { data, error } = await supabase.rpc("save_transaction_command", {
    p_budget_id: change.budgetId,
    p_id: change.id,
    p_revision: change.revision,
    p_patch: change.patch,
    p_delete: change.remove ?? false,
    p_operation_id: change.operationId,
  });
  if (error?.code === "42501")
    throw new TransactionRefusedError("You no longer have edit access.", 403);
  const refusal = error && transactionRefusal(error);
  if (refusal) throw new TransactionRefusedError(refusal);
  if (error) throw error;
  return data;
}
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export async function guardedTransactionUpdate(
  id: number | null,
  body: unknown,
  remove = false,
) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { expectedBudgetId, expectedRevision, operationId, ...patch } =
    body as Record<string, unknown>;
  if (
    !("expectedBudgetId" in body) &&
    !("expectedRevision" in body) &&
    !("operationId" in body)
  )
    return null;
  if (
    !Number.isSafeInteger(expectedBudgetId) ||
    (id !== null &&
      (typeof expectedRevision !== "string" || !uuid.test(expectedRevision))) ||
    (id === null &&
      (typeof operationId !== "string" || !uuid.test(operationId))) ||
    (operationId !== undefined &&
      (typeof operationId !== "string" || !uuid.test(operationId)))
  )
    return NextResponse.json(
      {
        error: "Reload this transaction before saving.",
        code: "INVALID_REVISION",
      },
      { status: 400 },
    );
  const budgetId = await getActiveAccountId();
  if (budgetId === null || budgetId !== expectedBudgetId)
    return NextResponse.json(
      {
        error: "The active budget changed. Reload before saving.",
        code: "BUDGET_CHANGED",
      },
      { status: 409 },
    );
  if (
    id === null &&
    typeof patch.description === "string" &&
    !patch.merchant_group_id
  ) {
    const { getOrCreateMerchantGroup } = await import("./db/merchant-groups");
    patch.merchant_group_id =
      (await getOrCreateMerchantGroup(patch.description, true)).group?.id ??
      null;
  }
  let data;
  try {
    data = await saveTransactionCommand({
      budgetId,
      id,
      revision: (expectedRevision as string | undefined) ?? null,
      patch,
      remove,
      operationId: (operationId as string | undefined) ?? null,
    });
  } catch (error) {
    const refused = refusedResponse(error);
    if (refused) return refused;
    throw error;
  }
  if (data.status === "missing")
    return NextResponse.json(
      {
        error: "This transaction is no longer available.",
        code: "RECORD_MISSING",
      },
      { status: 404 },
    );
  if (data.status === "conflict")
    return NextResponse.json(
      {
        error:
          "This transaction changed elsewhere. Review the latest saved details before saving.",
        code: "STALE_RECORD",
        latest: data.latest,
      },
      { status: 409 },
    );
  try {
    if (!remove && !data.record.is_historical)
      scheduleCategoryOverBudgetCheck(
        budgetId,
        data.record.splits.map((s: { category_id: number }) => s.category_id),
      );
  } catch (error) {
    console.error("Post-save transaction notification failed", error);
  }
  return NextResponse.json(data.record, { status: id === null ? 201 : 200 });
}
