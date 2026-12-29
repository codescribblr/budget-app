"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { movedNames, namesOf, type PastMove } from "@/lib/account-moves";
import { budgetRequest } from "@/lib/budget-request";
import { day } from "../dates";

/** Starting a move, and the ones already made. With one budget and no moves there's nothing to show. */
export function Moves({ canMove }: { canMove: boolean }) {
  const [moves, setMoves] = useState<PastMove[]>([]);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    budgetRequest<PastMove[]>("/api/budget-accounts/moves").then((found) => { setMoves(found); setFailed(false); }, () => setFailed(true));
  }, []);
  useEffect(load, [load]);
  if (!canMove && !moves.length) return null;
  return (
    <>
      <div className="nl-section-title">
        <h2>Move accounts</h2>
        {canMove && <Link href="/new/settings/account/move" className="nl-secondary">Pick accounts</Link>}
      </div>
      {canMove && <p className="nl-setup-help">Take an account from one budget to another, with its transactions, envelopes and history. You see what changes first.</p>}
      {failed && <p className="nl-notice" role="alert">We couldn’t load the moves you’ve made. <button type="button" className="nl-secondary" onClick={load}>Try again</button></p>}
      {moves.length > 0 && (
        <div className="nl-list">
          {moves.map(({ id, movedAt, undoneAt, result }) => (
            <Link key={id} href={`/new/settings/account/move/${id}`}>
              <div>
                <h3>{result.from.name} to {result.to.name}</h3>
                <p>{namesOf(movedNames(result))} · {day(new Date(movedAt))}{undoneAt && " · Undone"}</p>
              </div>
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
