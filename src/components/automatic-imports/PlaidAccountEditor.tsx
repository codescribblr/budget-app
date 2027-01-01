"use client";

import { useState } from "react";
import { revealPopupFeedback } from "@/components/new-look/use-popup-viewport";
import { Landmark } from "lucide-react";
import { plaidAccountLabel } from "@/lib/plaid/account-label";
import type { Mapping as BankMapping } from "@/lib/plaid/provider";
import { canMatchAccount, type Kind } from "@/lib/plaid/account-types";
import { NativeSelect } from "@/components/new-look/native-select";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";

export type Mapping = Omit<BankMapping, "cursor">;

const fieldClass =
  "h-11 w-full appearance-none rounded-md border border-input bg-background ps-3 pe-10 text-sm focus-visible:outline-2 focus-visible:outline-ring";
const wrapperClass =
  "relative inline-flex w-full [&>svg]:pointer-events-none [&>svg]:absolute [&>svg]:end-3 [&>svg]:top-1/2 [&>svg]:size-4 [&>svg]:transform-[translateY(-50%)]";

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-medium">{label}</legend>
      <div className="grid grid-cols-2 rounded-lg border bg-muted/60 p-1">
        {options.map(([key, text]) => (
          <label key={key} className="relative cursor-pointer">
            <input
              className="peer sr-only"
              type="radio"
              name={label}
              value={key}
              checked={key === value}
              onChange={() => onChange(key)}
            />
            <span className="flex min-h-9 items-center justify-center rounded-md px-2 text-center text-sm text-muted-foreground peer-checked:bg-background peer-checked:font-semibold peer-checked:text-foreground peer-checked:shadow-sm peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
              {text}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export default function PlaidAccountEditor({
  institution,
  mappings,
  targets,
  specific,
  busy,
  error,
  onChange,
  onSave,
  onClose,
  returnFocus,
}: {
  institution: string;
  mappings: Mapping[];
  targets: { id: number; name: string; kind: Kind }[];
  specific: string | null;
  busy: boolean;
  error: string;
  onChange: (remote: string, patch: Partial<Mapping>) => void;
  onSave: () => void;
  onClose: () => void;
  returnFocus: () => void;
}) {
  const [remote, setRemote] = useState(
    specific ??
      mappings.find((m) => !m.target && !m.excluded)?.remote ??
      mappings[0]?.remote,
  );
  const account = mappings.find((m) => m.remote === remote);
  const label = (m: Mapping) => plaidAccountLabel(institution, m);
  const selectAccount = !specific && mappings.length > 1;
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <SheetContent
        className="nl-account-sync h-dvh w-full gap-0 sm:max-w-[29rem]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
      >
        <header className="border-b px-6 pt-7 pb-5">
          <p className="mb-2 flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <Landmark size={16} aria-hidden />
            {institution}
          </p>
          <SheetTitle className="pe-5 text-xl tracking-tight">
            {specific && account ? label(account) : "Match bank accounts"}
          </SheetTitle>
          <SheetDescription className="mt-1">
            {specific
              ? "Account sync settings"
              : "Choose where each bank account syncs in your budget."}
          </SheetDescription>
        </header>
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            onSave();
          }}
        >
          <div
            className="nl-account-sync-scroll relative min-h-0 flex-1 overflow-y-auto px-6 py-5"
            role="region"
            aria-label="Account sync options"
            tabIndex={0}
          >
            <fieldset disabled={busy} className="min-w-0 space-y-6">
              {selectAccount && (
                <label className="grid gap-2 text-sm font-medium">
                  Bank account
                  <NativeSelect
                    className={fieldClass}
                    wrapperClassName={wrapperClass}
                    value={remote}
                    onChange={(event) => setRemote(event.target.value)}
                  >
                    {mappings.map((m) => (
                      <option key={m.remote} value={m.remote}>
                        {label(m)}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
              )}
              {account ? (
                <>
                  {!specific && !selectAccount && (
                    <p className="font-semibold">{label(account)}</p>
                  )}
                  <label className="grid gap-2 text-sm font-medium">
                    Account in your budget
                    <NativeSelect
                      className={fieldClass}
                      wrapperClassName={wrapperClass}
                      value={account.target ?? ""}
                      onChange={(event) =>
                        onChange(account.remote, {
                          target: Number(event.target.value) || null,
                        })
                      }
                    >
                      <option value="">Exclude from sync</option>
                      {targets
                        .filter((t) =>
                          canMatchAccount(
                            account.sourceKind ?? account.kind,
                            t.kind,
                          ),
                        )
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                    </NativeSelect>
                  </label>
                  {account.target !== null && (
                    <div className="space-y-5 border-t pt-5" key={account.remote}>
                      <Choice
                        label="Transaction date"
                        value={account.dateField ?? "posted"}
                        options={[
                          ["posted", "Posted date"],
                          ["authorized", "Authorization date"],
                        ]}
                        onChange={(dateField) =>
                          onChange(account.remote, { dateField })
                        }
                      />
                      <Choice
                        label="Description"
                        value={account.descriptionField ?? "bank"}
                        options={[
                          ["bank", "Bank description"],
                          ["merchant", "Merchant name"],
                        ]}
                        onChange={(descriptionField) =>
                          onChange(account.remote, { descriptionField })
                        }
                      />
                      <div className="divide-y border-t">
                        <label className="flex min-h-14 cursor-pointer items-center justify-between gap-4 py-3 text-sm font-medium">
                          Reverse income and expenses
                          <Switch
                            className="nl-switch"
                            checked={!!account.reverseAmounts}
                            onCheckedChange={(reverseAmounts) =>
                              onChange(account.remote, { reverseAmounts })
                            }
                          />
                        </label>
                        <label className="flex min-h-14 cursor-pointer items-center justify-between gap-4 py-3 text-sm font-medium">
                          Update budget balance
                          <Switch
                            className="nl-switch"
                            checked={!account.holdBalance}
                            onCheckedChange={(enabled) =>
                              onChange(account.remote, { holdBalance: !enabled })
                            }
                          />
                        </label>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No bank accounts available to match.
                </p>
              )}
            </fieldset>
          </div>
          <footer className="shrink-0 space-y-3 border-t px-6 py-4">
            {error && (
              <p role="alert" className="text-sm text-destructive" ref={revealPopupFeedback}>
                {error}
              </p>
            )}
            <p className="text-xs leading-relaxed text-muted-foreground">
              Changes apply to transactions awaiting review and future syncs.
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={onClose}
              >
                Cancel
              </Button>
              <Button type="submit" aria-busy={busy} disabled={busy || !account}>
                {busy ? "Saving…" : specific ? "Save changes" : "Save matches"}
              </Button>
            </div>
          </footer>
        </form>
      </SheetContent>
    </Sheet>
  );
}
