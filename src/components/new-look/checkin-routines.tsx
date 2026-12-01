"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Check } from "lucide-react";
import type { Cadence } from "@/lib/new-look";
import { checkinStatus, checkinStatusLabel } from "@/lib/checkins";
import { useCheckins } from "./budget-context";
import { useCheckinSteps, CheckinLoadError } from "./checkin-flow";
import { SkeletonLine } from "./home-skeleton";

function useRoutine(cadence: Cadence) {
  const progress = useCheckins(cadence);
  const definition = useCheckinSteps(cadence);
  const status = checkinStatus(
    definition.steps,
    progress.items,
    progress.completedAt,
  );
  const next = definition.steps.find((step) => !progress.items[step.key]);
  return {
    cadence,
    status,
    next,
    label: cadence[0].toUpperCase() + cadence.slice(1),
    error: progress.error || definition.error,
    ready: progress.ready && !definition.loading,
    retry: async () => {
      await Promise.all([progress.retry(), definition.retry()]);
    },
  };
}

export function CheckinRoutines({ requested }: { requested: string | null }) {
  const router = useRouter();
  const routines = [
    useRoutine("daily"),
    useRoutine("weekly"),
    useRoutine("monthly"),
  ];
  const selected =
    routines.find((r) => r.cadence === requested) ??
    routines.find((r) => r.status.state === "in-progress") ??
    routines.find((r) => r.status.state !== "complete") ??
    routines[0];
  const { cadence, label, status, ready, error, next } = selected;

  return (
    <section className="nl-panel nl-home-checkins" aria-label="Check-ins">
      <h2>Check-ins</h2>
      <div
        className="nl-tabs nl-routine-tabs"
        role="group"
        aria-label="Choose a check-in"
      >
        {routines.map((routine) => (
          <button
            key={routine.cadence}
            type="button"
            className={routine === selected ? "active" : undefined}
            aria-pressed={routine === selected}
            aria-label={`${routine.label} check-in, ${routine.error ? "status unavailable" : routine.ready ? checkinStatusLabel(routine.cadence, routine.status.state) : "loading"}`}
            onClick={() =>
              router.replace(`/new?checkin=${routine.cadence}`, {
                scroll: false,
              })
            }
          >
            {routine.label}
            {routine.ready &&
              !routine.error &&
              routine.status.state === "complete" && (
                <Check size={14} aria-hidden="true" />
              )}
          </button>
        ))}
      </div>
      {error ? (
        <CheckinLoadError retry={selected.retry} />
      ) : !ready ? (
        <div role="status" aria-label="Loading check-in progress">
          <SkeletonLine width="70%" />
        </div>
      ) : status.state === "complete" ? (
        <div className="nl-home-checkin-status">
          <span>{checkinStatusLabel(cadence, status.state)}</span>
          <Link href={`/new/check-in/complete?checkin=${cadence}`}>
            View summary →
          </Link>
        </div>
      ) : (
        next && (
          <div className="nl-home-checkin-status">
            <span>
              <strong>{label} check-in</strong>
              <small>
                {next.label} · Step {status.done + 1} of {status.total}
              </small>
            </span>
            <Link
              className="nl-primary"
              href={`${next.href}?checkin=${cadence}`}
            >
              {status.done ? "Continue check-in" : "Start check-in"}{" "}
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>
        )
      )}
    </section>
  );
}
