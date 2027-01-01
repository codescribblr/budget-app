"use client";
import { useEffect, useId, useRef, useState } from "react";
import type { SavedReport } from "@/lib/ai/report-definition";
import { assistantRequest } from "./use-assistant-read";

/** What stays behind. Reports and their reviews were saved on purpose, and they don't need the chat. */
export function whatStays(reports: Pick<SavedReport, "cadence">[]) {
  if (!reports.length) return "";
  const scheduled = reports.filter(({ cadence }) => cadence).length;
  const made = reports.length === 1 ? "The report it made stays" : `The ${reports.length} reports it made stay`;
  const reviews = scheduled ? `, and the review ${scheduled === 1 ? "schedule" : "schedules"} won’t change` : "";
  return `${made} in Reports${reviews}.`;
}

/** A native dialog, because the floating assistant is one and would block anything drawn outside it. */
export function RemoveChat({
  chat,
  reports,
  onClose,
  onRemoved,
}: {
  chat: { id: string; title: string };
  reports: SavedReport[];
  onClose: () => void;
  onRemoved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const label = useId();
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  async function remove() {
    setRemoving(true);
    setError("");
    try {
      await assistantRequest("/api/ai/conversations/" + encodeURIComponent(chat.id), { method: "DELETE" });
      dialog.current?.close();
      onRemoved();
    } catch {
      setError("The chat couldn’t be removed. Try again.");
      setRemoving(false);
    }
  }
  const stays = whatStays(reports);
  return (
    <dialog
      ref={dialog}
      className="ba-confirm"
      aria-labelledby={label}
      aria-describedby={label + "-about"}
      onClose={(e) => {
        // React hands this to the floating assistant's dialog too, which would close with it.
        e.stopPropagation();
        onClose();
      }}
      onCancel={(e) => {
        if (removing) e.preventDefault();
      }}
    >
      <h2 id={label}>Remove this chat?</h2>
      <div id={label + "-about"}>
        <p>
          “{chat.title}” will leave your list, and you won’t be able to open it
          again. Jarback keeps a stored copy of the messages.
        </p>
        {stays && <p>{stays}</p>}
      </div>
      {error && (
        <p className="ba-error" role="alert">
          {error}
        </p>
      )}
      <div className="nl-form-actions">
        <button
          type="button"
          className="nl-secondary"
          disabled={removing}
          onClick={() => dialog.current?.close()}
        >
          Keep chat
        </button>
        <button
          type="button"
          className="nl-danger"
          aria-busy={removing}
          disabled={removing}
          onClick={() => void remove()}
        >
          {removing ? "Removing…" : "Remove chat"}
        </button>
      </div>
    </dialog>
  );
}
