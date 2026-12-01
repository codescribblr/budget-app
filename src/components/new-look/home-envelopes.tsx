"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { EnvelopeReviewPopup } from "./envelopes";
import { money } from "@/lib/new-look";
import {
  envelopesNeedingAttention,
  type DashboardActivity,
} from "@/lib/dashboard-activity";
import { envelopeReviewHref } from "@/lib/envelope-navigation";
import type { Category } from "@/lib/types";
import { HomeRowsSkeleton } from "./home-skeleton";

export function HomeEnvelopes({
  categories,
  activity,
  error,
  retry,
}: {
  categories: Category[];
  activity: DashboardActivity | null;
  error: string | null;
  retry: () => void;
}) {
  const params = useSearchParams();
  const shown = envelopesNeedingAttention(categories, activity);
  return (
    <section
      className="nl-panel nl-home-attention"
      aria-labelledby="home-envelopes-title"
    >
      <div className="nl-section-title">
        <h2 id="home-envelopes-title">Envelopes needing attention</h2>
        <Link href="/new/budget">All envelopes →</Link>
      </div>
      {shown.length > 0 && (
        <ul className="nl-home-rows">
          {shown.map((category) => {
            const expected = activity?.expectedSpending[category.id];
            const negative = category.current_balance < 0;
            return (
              <li key={category.id}>
                <Link
                  scroll={false}
                  href={envelopeReviewHref(
                    category.id,
                    negative ? "adjust" : "activity",
                    params.toString(),
                    "/new",
                  )}
                >
                  <span>
                    <strong>{category.name}</strong>
                    <small>
                      {negative
                        ? "Over budget"
                        : expected &&
                          `About ${money(expected.amount)} in ${expected.purchasesLeft} more ${expected.purchasesLeft === 1 ? "purchase" : "purchases"} this month, based on past spending.`}
                    </small>
                  </span>
                  <strong className={negative ? "nl-negative" : "nl-warning"}>
                    {money(category.current_balance)}
                  </strong>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {error ? (
        <div className="nl-home-read-error" role="alert">
          Spending patterns and recent deposits couldn’t be refreshed.{" "}
          <button type="button" className="nl-text-button" onClick={retry}>
            Try again
          </button>
        </div>
      ) : !activity ? (
        <HomeRowsSkeleton label="Loading spending patterns" />
      ) : (
        shown.length === 0 && <p>No envelopes need attention right now.</p>
      )}
      <EnvelopeReviewPopup path="/new" />
    </section>
  );
}
