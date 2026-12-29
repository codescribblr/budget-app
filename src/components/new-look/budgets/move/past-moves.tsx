"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { movedNames, namesOf, type PastMove } from "@/lib/account-moves";
import { budgetRequest } from "@/lib/budget-request";
import { SkeletonLine } from "../../home-skeleton";
import { useResourceVersion } from "../../use-resource-version";
import { moment } from "./words";

/** Starting a move, and the ones already made. With one budget and no moves there's nothing to show. */
export function Moves({ canMove }: { canMove: boolean }) {
  const version = useResourceVersion("settings");
  const [moves, setMoves] = useState<PastMove[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    budgetRequest<PastMove[]>("/api/budget-accounts/moves").then((found) => { setMoves(found); setFailed(false); }, () => setFailed(true));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener("accountRenamed", load);
    return () => window.removeEventListener("accountRenamed", load);
  }, [load, version]);
  if (!canMove && !moves?.length) return null;
  return (
    <>
      <div className="nl-section-title">
        <h2>Move accounts</h2>
        {canMove && <Link href="/new/settings/account/move" className="nl-secondary">Pick accounts</Link>}
      </div>
      {canMove && <p className="nl-setup-help">Take an account from one budget to another, with its transactions, envelopes and history. You see what changes first. <Link href="/help/budgets/move-accounts">How moving works</Link></p>}
      {failed && <p className="nl-notice" role="alert">We couldn’t load the moves you’ve made. <button type="button" className="nl-secondary" onClick={load}>Try again</button></p>}
      {!moves && !failed && (
        <div className="nl-list" role="status" aria-label="Loading the moves you’ve made">
          <div className="nl-move-past" aria-hidden="true"><SkeletonLine width={170} height={14} /><SkeletonLine width="min(260px, 60vw)" height={11} /></div>
        </div>
      )}
      {!!moves?.length && (
        <div className="nl-list">
          {moves.map(({ id, movedAt, undoneAt, result }) => (
            <Link key={id} href={`/new/settings/account/move/${id}`}>
              <div>
                <h3>{result.from.name} to {result.to.name}</h3>
                <p>{namesOf(movedNames(result))} · {moment(movedAt)}{undoneAt && " · Undone"}</p>
              </div>
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
