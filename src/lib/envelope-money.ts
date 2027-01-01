import { cents, parseMoney } from "./new-look";
import type { Category } from "./types";

type Envelope = Pick<Category, "id" | "current_balance" | "revision">;

// Match the limit in run_envelope_command. Adjustments can be negative.
function commandAmount(input: string) {
  const amount = parseMoney(input);
  return amount !== null && Math.abs(amount) <= 99_999_999.99 ? amount : null;
}

export function adjustmentPreview(envelope: Envelope, input: string, savings: number) {
  const balance = commandAmount(input);
  const change = balance === null ? null : (cents(balance) - cents(envelope.current_balance)) / 100;
  const available = cents(savings) / 100;
  return {
    balance,
    change,
    after: change === null ? null : (cents(available) - cents(change)) / 100,
    // Only the target balance changes. A negative result is allowed after review.
    request:
      balance !== null && change !== 0 && envelope.revision && Number.isFinite(available)
        ? {
            url: `/api/categories/${envelope.id}`,
            method: "PATCH",
            body: {
              current_balance: balance,
              expectedRevision: envelope.revision,
              expectedAvailable: available,
            },
          }
        : null,
  };
}

export function transferPreview(
  from: Envelope | undefined,
  to: Envelope | undefined,
  input: string,
) {
  const amount = commandAmount(input);
  const exceeds = !!from && amount !== null && cents(amount) > cents(from.current_balance);
  const valid = amount !== null && amount > 0 && !exceeds && from?.id !== to?.id;
  return {
    amount,
    exceeds,
    fromAfter: valid && from ? (cents(from.current_balance) - cents(amount)) / 100 : null,
    toAfter: valid && to ? (cents(to.current_balance) + cents(amount)) / 100 : null,
    request:
      valid && from?.revision && to?.revision
        ? {
            url: "/api/transfers/envelopes",
            method: "POST",
            body: {
              fromCategoryId: from.id,
              toCategoryId: to.id,
              amount,
              expectedRevisions: { [from.id]: from.revision, [to.id]: to.revision },
            },
          }
        : null,
  };
}
