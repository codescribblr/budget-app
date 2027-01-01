"use client";
import Link from "next/link";
import ImportTransactionsPage from "@/components/import/ImportTransactionsPage";
export { GuidedTransactions } from "./transactions";
import { PageHeading } from "./common";

export function GuidedImports() {
  return (
    <div className="nl-imports">
      <PageHeading
        eyebrow="Import & review"
        title="Import transactions"
        description="Review each batch before adding transactions to your budget."
      >
        <Link className="nl-secondary" href="/new/transactions">
          View transactions →
        </Link>
      </PageHeading>
      <ImportTransactionsPage />
      <p className="nl-footnote">
        <Link href="/new/imports/history">
          Moving from another budgeting app? Bring over your history →
        </Link>
      </p>
      <p className="nl-footnote">
        <Link href="/new/settings/automatic-imports">
          Automatic import settings →
        </Link>
      </p>
    </div>
  );
}
