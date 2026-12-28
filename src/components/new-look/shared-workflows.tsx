"use client";
import Link from "next/link";
import ImportTransactionsPage from "@/components/import/ImportTransactionsPage";
export { GuidedTransactions } from "./transactions";
import { PageHeading } from "./common";

export function GuidedImports() {
  return (
    <>
      <PageHeading
        eyebrow="Import & review"
        title="Bring your spending into focus"
        description="Upload files from your bank or card, then review transactions before importing."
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
    </>
  );
}
