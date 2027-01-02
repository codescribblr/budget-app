"use client";
import { revealPopupFeedback } from "@/components/new-look/use-popup-viewport";
import { useRef, useState, type ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useUnsavedChanges } from "./budget-context";

/** Shared save/discard behavior for the less-frequent budget setup tasks. */
export function SetupDialog({
  title,
  description,
  dirty,
  canEdit,
  saveLabel,
  onSave,
  onClose,
  children,
  onBack,
  onContinue,
  closeOnSave = true,
  destructive = false,
  allowUnchanged = false,
  saveDisabled = false,
}: {
  title: string;
  description: string;
  dirty: boolean;
  canEdit: boolean;
  saveLabel: string;
  onSave: () => Promise<void>;
  onClose: () => void;
  children: ReactNode;
  onBack?: () => void;
  onContinue?: () => void | Promise<void>;
  closeOnSave?: boolean;
  destructive?: boolean;
  allowUnchanged?: boolean;
  saveDisabled?: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  useUnsavedChanges(dirty && !saving);
  function close() {
    if (inFlight.current) return;
    if (dirty) setDiscard(true);
    else onClose();
  }
  async function save() {
    if (inFlight.current || discard || !canEdit || saveDisabled) return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      if (onContinue) await onContinue();
      else {
        await onSave();
        if (closeOnSave) onClose();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not save. Your edits are still here.",
      );
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="new-look nl-setup-dialog sm:max-w-2xl"
        onInteractOutside={(e) => e.preventDefault()}
        onOpenAutoFocus={() => {
          opener.current = document.activeElement as HTMLElement | null;
        }}
        onCloseAutoFocus={(event) => {
          if (opener.current?.isConnected) {
            event.preventDefault();
            opener.current.focus({ preventScroll: true });
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          aria-busy={saving}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          onChange={() => {
            setError("");
            setDiscard(false);
          }}
        >
          <div
            className="nl-setup-scroll"
            role="region"
            aria-label={title}
            tabIndex={0}
          >
            <fieldset
              disabled={saving || !canEdit}
              className="nl-form nl-setup-fields"
            >
              {children}
            </fieldset>
          </div>
          <div className="nl-setup-footer">
            {error && (
              <p role="alert" className="nl-error" ref={revealPopupFeedback}>
                {error}
              </p>
            )}
            {!canEdit && !saving && (
              <p role="status" className="nl-muted">
                Editing is unavailable. You need edit access and an up-to-date
                budget to save changes.
              </p>
            )}
            {discard ? (
              <div
                className="nl-discard-prompt"
                role="alert"
                ref={revealPopupFeedback}
              >
                <p>Discard your unsaved changes?</p>
                <div className="nl-form-actions">
                  <button
                    type="button"
                    className="nl-secondary"
                    autoFocus
                    onClick={() => setDiscard(false)}
                  >
                    Keep editing
                  </button>
                  <button
                    type="button"
                    className="nl-secondary"
                    onClick={onClose}
                  >
                    Discard changes
                  </button>
                </div>
              </div>
            ) : (
              <div className="nl-form-actions">
                <button
                  type="button"
                  className="nl-secondary"
                  disabled={saving}
                  onClick={close}
                >
                  Cancel
                </button>
                {onBack && (
                  <button
                    type="button"
                    className="nl-secondary"
                    disabled={saving}
                    onClick={() => {
                      setError("");
                      onBack();
                    }}
                  >
                    Back
                  </button>
                )}
                <button
                  type="submit"
                  aria-busy={saving}
                  className={destructive ? "nl-danger" : "nl-primary"}
                  disabled={
                    saving ||
                    !canEdit ||
                    saveDisabled ||
                    (!dirty && !onContinue && !allowUnchanged)
                  }
                >
                  {saving
                    ? onContinue
                      ? "Continuing…"
                      : "Saving…"
                    : saveLabel}
                </button>
              </div>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
