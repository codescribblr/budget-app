"use client";
import { useEffect, useRef, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useBudgets } from "@/hooks/use-budgets";
import { runningMove, type RunningMove } from "@/lib/running-move";
import { PageHeading } from "../../common";

export const MOVE_PAGE = "/new/settings/account/move";

/** The move this person started in this tab, until they know how it went. */
export function useRunningMove(): RunningMove | null {
  const { person } = useBudgets();
  const move = useSyncExternalStore(runningMove.subscribe, runningMove.now, () => null);
  return move && move.person === person ? move : null;
}

/** Takes the place of the list while a move is on its way, because what's in the list may be gone by now. */
export function StillMoving({ move: { from, to, what, stage } }: { move: RunningMove }) {
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { top.current?.focus({ preventScroll: true }); window.scrollTo(0, 0); }, []);
  const unsure = stage === "unsure";
  return (
    <div ref={top} tabIndex={-1} className="nl-move-top">
      <PageHeading eyebrow={`${from.name} to ${to.name}`} title={unsure ? "We can’t tell yet if it moved" : `Moving to ${to.name}`} description={unsure ? `We couldn’t find out whether ${what} moved.` : `${what}, with everything that goes along.`} />
      <div className="nl-panel nl-move-running" aria-busy={!unsure}>
        {unsure ? (
          <>
            <p role="alert">Check your connection, then try again. That finishes the move, or shows you it’s already done. Nothing can move twice.</p>
            <div className="nl-form-actions">
              <button type="button" className="nl-secondary" onClick={runningMove.forget}>Go back to the list</button>
              <button type="button" className="nl-primary" onClick={runningMove.tryAgain}>Try again</button>
            </div>
          </>
        ) : (
          <>
            <Loader2 size={20} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            <div role="status">{stage === "lost" ? "We’re finding out whether it went through." : "We’re backing up both budgets, then moving. This can take a minute."} You can leave this page. We’ll tell you how it went.</div>
          </>
        )}
      </div>
    </div>
  );
}

const [ONGOING, OUTCOME] = ["account-move", "account-move-outcome"];
/** For somebody who left a move's page while it was on its way. It's on every page, the classic ones too, so it also picks up after a reload. */
export function MoveNotice() {
  const move = useRunningMove(), page = usePathname();
  const away = page !== MOVE_PAGE && page !== `${MOVE_PAGE}/${move?.id}`;
  useEffect(() => { if (move) runningMove.resume(); }, [move]);
  // They're where it leads.
  useEffect(() => { if (page.startsWith(MOVE_PAGE)) toast.dismiss(OUTCOME); }, [page]);
  useEffect(() => {
    // Right after a switch between the looks it isn't clear yet whose move it is. The notice that's there already stays then.
    if (!away || !runningMove.now()) toast.dismiss(ONGOING);
    if (!move || !away) return;
    const { id, from, to, what, stage, error } = move;
    // A real link, so a form that isn't saved yet still gets to ask.
    const link = (words: string, page: string) => <Link data-button href={page}>{words}</Link>;
    const again = `${MOVE_PAGE}?from=${from.id}&to=${to.id}&step=check`;
    // They stay until somebody closes them.
    const ongoing = { id: ONGOING, duration: Infinity, closeButton: true }, outcome = { id: OUTCOME, duration: Infinity, closeButton: true };
    // A loading toast can't be closed, and on a phone it's over the menu.
    if (stage === "moving" || stage === "lost") toast(`Moving to ${to.name}`, { ...ongoing, icon: <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> });
    if (stage === "unsure") toast.warning(`We can’t tell yet if your move to ${to.name} went through`, { ...ongoing, icon: undefined, action: link("Find out", again) });
    if (stage === "done") toast.success(`Moved to ${to.name}`, { ...outcome, description: `${what}, from ${from.name}.`, action: link("See what’s next", `${MOVE_PAGE}/${id}`) });
    if (stage === "refused") toast.error(`Your move to ${to.name} stopped`, { ...outcome, description: error, action: link("Check again", again) });
    if (stage === "done" || stage === "refused") runningMove.forget();
  }, [move, away]);
  return null;
}
