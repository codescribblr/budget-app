"use client";
import { useRecordGuard } from "./record-guard";
import { NativeSelect } from "./native-select";
import { useLayoutEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type {
  CreateIncomeStreamRequest,
  IncomeStream,
  NonCashAsset,
  PayFrequency,
} from "@/lib/types";
import { calculateStreamMonthlyNet } from "@/lib/income-calculations";
import {
  incomeMultiplier,
  payFrequencies,
  incomeSourceIssue,
  type IncomeBasis,
} from "@/lib/income-planning";
import { money, parseMoney } from "@/lib/new-look";
import { useUnsavedChanges } from "./budget-context";

// Some mobile browsers shrink only the visual viewport when the keyboard opens.
// Follow that visible area without interfering with pinch zoom.
function fitIncomeDialog(dialog: HTMLDivElement | null) {
  const viewport = window.visualViewport;
  if (!dialog || !viewport) return;
  const fit = () => {
    const keyboard =
      viewport.scale === 1 && window.innerHeight - viewport.height > 60;
    dialog.toggleAttribute("data-keyboard", keyboard);
    dialog.toggleAttribute("data-short", keyboard && viewport.height <= 290);
    if (!keyboard) {
      dialog.style.removeProperty("--income-height");
      dialog.style.removeProperty("--income-top");
      return;
    }
    dialog.style.setProperty("--income-height", viewport.height + "px");
    dialog.style.setProperty("--income-top", viewport.offsetTop + "px");
  };
  const resize = () => {
    fit();
    const focused = document.activeElement;
    if (
      viewport.scale === 1 &&
      (focused instanceof HTMLInputElement ||
        focused instanceof HTMLSelectElement) &&
      dialog.contains(focused)
    ) {
      focused.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  };
  fit();
  viewport.addEventListener("resize", resize);
  viewport.addEventListener("scroll", fit);
  return () => {
    viewport.removeEventListener("resize", resize);
    viewport.removeEventListener("scroll", fit);
  };
}

export function IncomeEditor({
  stream,
  assets,
  assetsError,
  canEdit,
  onSave,
  onClose,
}: {
  stream: IncomeStream | null;
  assets: NonCashAsset[];
  assetsError: string | null;
  canEdit: boolean;
  onSave: (source: CreateIncomeStreamRequest) => Promise<void>;
  onClose: () => void;
}) {
  const guard = useRecordGuard(stream);
  const [name, setName] = useState(stream?.name || "");
  const [basis, setBasis] = useState<IncomeBasis>(stream ? "year" : "paycheck");
  const [amount, setAmount] = useState(
    stream ? String(stream.annual_income) : "",
  );
  // Keep the annual value when changing display units, avoiding rounding drift.
  const [annual, setAnnual] = useState<number | null>(
    stream?.annual_income ?? null,
  );
  const [frequency, setFrequency] = useState<PayFrequency>(
    stream?.pay_frequency || "monthly",
  );
  const [tax, setTax] = useState(
    String(Number(((stream?.tax_rate || 0) * 100).toPrecision(12))),
  );
  const [extra, setExtra] = useState(stream?.include_extra_paychecks ?? true);
  const [included, setIncluded] = useState(stream?.include_in_budget ?? true);
  const [linkedAsset, setLinkedAsset] = useState(
    stream?.linked_non_cash_asset_id ?? null,
  );
  const linkedName = assets.find((asset) => asset.id === linkedAsset)?.name;
  const [deductions, setDeductions] = useState(
    (stream?.pre_tax_deduction_items || []).map((d) => ({
      ...d,
      value: String(d.value),
    })),
  );
  const [initiallyExpanded] = useState(deductions.length > 0);
  const formValues = JSON.stringify({
    name,
    basis,
    amount: parseMoney(amount) ?? amount,
    annual,
    frequency,
    tax,
    extra,
    included,
    linkedAsset,
    deductions,
  });
  const [initialValues] = useState(formValues);
  const dirty = formValues !== initialValues;
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [error, setError] = useState<{
    field?: string;
    message: string;
  } | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const deductionDetails = useRef<HTMLDetailsElement>(null);
  const pendingFocus = useRef<string | null>(null);

  // Reveal the new row or the first problem, even inside collapsed details.
  useLayoutEffect(() => {
    const key = pendingFocus.current;
    pendingFocus.current = null;
    if (!key || !form.current) return;
    if (key.startsWith("deduction") && deductionDetails.current)
      deductionDetails.current.open = true;
    const target =
      key === "deductions"
        ? deductionDetails.current?.querySelector("summary")
        : key === "save-error"
          ? form.current.querySelector<HTMLElement>('[role="alert"]')
          : form.current.elements.namedItem(key);
    if (target instanceof HTMLElement) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "center", inline: "nearest" });
    }
  }, [deductions, error, confirmDiscard]);

  function changed() {
    setError(null);
    setConfirmDiscard(false);
  }
  function field(key: string) {
    return {
      name: key,
      "aria-invalid": error?.field === key || undefined,
      "aria-describedby":
        error?.field === key ? "income-source-error" : undefined,
    };
  }
  function problem(key: string) {
    if (error?.field !== key) return null;
    return (
      <span className="nl-income-problem" id="income-source-error" role="alert">
        {error.message}
      </span>
    );
  }
  useUnsavedChanges(dirty);
  const source: CreateIncomeStreamRequest = {
    name: name.trim(),
    annual_income: annual ?? NaN,
    tax_rate: /^\d+(?:\.\d{0,6})?$/.test(tax.trim()) ? Number(tax) / 100 : NaN,
    pay_frequency: frequency,
    include_extra_paychecks: extra,
    include_in_budget: included,
    linked_non_cash_asset_id: linkedAsset,
    pre_tax_deduction_items: deductions.map((d) => ({
      ...d,
      name: d.name.trim(),
      value: parseMoney(d.value) ?? NaN,
    })),
  };
  const validation = incomeSourceIssue(source);
  const preview = validation
    ? null
    : calculateStreamMonthlyNet(source as IncomeStream);
  function close() {
    if (saving) return;
    if (dirty) {
      pendingFocus.current = "keep-editing";
      setConfirmDiscard(true);
    } else onClose();
  }
  async function save() {
    if (saving || !canEdit || confirmDiscard) return;
    if (validation) {
      pendingFocus.current = validation.field;
      setError(validation);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await guard.save({ ...source }, (payload) =>
        onSave(payload as unknown as CreateIncomeStreamRequest),
      );
      onClose();
    } catch (err) {
      pendingFocus.current = "save-error";
      setError({
        message:
          err instanceof Error
            ? err.message
            : "Could not save income. Your edits are still here.",
      });
    } finally {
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
        ref={fitIncomeDialog}
        className="new-look nl-income-dialog sm:max-w-3xl"
        onOpenAutoFocus={(event) => {
          if (
            window.matchMedia("(pointer: coarse), (max-width: 700px)").matches
          ) {
            event.preventDefault();
            title.current?.focus({ preventScroll: true });
          }
        }}
        showCloseButton={!saving}
      >
        <DialogHeader>
          <DialogTitle ref={title} tabIndex={-1}>
            {stream ? "Edit income source" : "Add income source"}
          </DialogTitle>
          <DialogDescription>
            Estimate monthly income from gross pay, taxes and deductions.
          </DialogDescription>
        </DialogHeader>
        <form
          ref={form}
          className="nl-income-editor"
          aria-busy={saving}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          onChange={changed}
        >
          <div
            className="nl-income-scroll"
            role="region"
            aria-label="Income details"
            tabIndex={0}
          >
            {error && !error.field && (
              <p role="alert" className="nl-error" tabIndex={-1}>
                {error.message}
              </p>
            )}
            <fieldset
              disabled={saving || !canEdit}
              className="nl-form nl-income-fields"
            >
              {guard.notice}
              <label>
                Source name
                <input
                  {...field("name")}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Main job, freelance work, rental"
                  maxLength={200}
                />
                {problem("name")}
              </label>
              <div className="nl-income-field-grid">
                <label>
                  Gross pay
                  <input
                    inputMode="decimal"
                    {...field("amount")}
                    value={amount}
                    placeholder="0.00"
                    onChange={(e) => {
                      setAmount(e.target.value);
                      const value = parseMoney(e.target.value);
                      setAnnual(
                        value === null
                          ? null
                          : Math.round(
                              value * incomeMultiplier(basis, frequency) * 100,
                            ) / 100,
                      );
                    }}
                  />
                  {problem("amount")}
                  <small>Before taxes and deductions.</small>
                </label>
                <label>
                  Amount is
                  <NativeSelect
                    value={basis}
                    onChange={(e) => {
                      const next = e.target.value as IncomeBasis;
                      setBasis(next);
                      if (annual !== null)
                        setAmount(
                          (annual / incomeMultiplier(next, frequency)).toFixed(
                            2,
                          ),
                        );
                    }}
                  >
                    <option value="paycheck">Per paycheck</option>
                    <option value="month">Per month</option>
                    <option value="year">Per year</option>
                  </NativeSelect>
                </label>
                <label>
                  Pay schedule
                  <NativeSelect
                    {...field("frequency")}
                    value={frequency}
                    onChange={(e) => {
                      const next = e.target.value as PayFrequency;
                      setFrequency(next);
                      if (basis === "paycheck") {
                        const value = parseMoney(amount);
                        setAnnual(
                          value === null
                            ? null
                            : Math.round(
                                value * incomeMultiplier(basis, next) * 100,
                              ) / 100,
                        );
                      }
                    }}
                  >
                    {payFrequencies.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </NativeSelect>
                  {problem("frequency")}
                </label>
                <label>
                  Estimated tax rate (%)
                  <input
                    inputMode="decimal"
                    {...field("tax")}
                    value={tax}
                    onChange={(e) => setTax(e.target.value)}
                  />
                  {problem("tax")}
                  <small>Enter 20 for 20%. Use your combined estimate.</small>
                </label>
              </div>
              {frequency === "bi-weekly" && (
                <label>
                  Monthly planning basis
                  <NativeSelect
                    value={extra ? "all" : "two"}
                    onChange={(e) => setExtra(e.target.value === "all")}
                  >
                    <option value="all">Average all 26 paychecks</option>
                    <option value="two">Use 2 paychecks per month</option>
                  </NativeSelect>
                  <small>
                    The two-paycheck option keeps the extra paychecks out of
                    regular monthly funding.
                  </small>
                </label>
              )}
              <details
                ref={deductionDetails}
                className="nl-income-details"
                open={initiallyExpanded}
              >
                <summary
                  aria-describedby={
                    error?.field === "deductions"
                      ? "income-source-error"
                      : undefined
                  }
                >
                  Pre-tax deductions{" "}
                  <span>
                    {deductions.length
                      ? `(${deductions.length})`
                      : "· Optional"}
                  </span>
                </summary>
                <p>
                  Use amounts per paycheck, or a percentage of gross pay. These
                  are deducted before estimating taxes.
                </p>
                {problem("deductions")}
                {deductions.map((d, i) => (
                  <div className="nl-deduction-row" key={d.id}>
                    <label>
                      Name
                      <input
                        {...field(`deduction-${i}-name`)}
                        aria-label={`Deduction ${i + 1} name`}
                        placeholder="e.g., 401(k)"
                        value={d.name}
                        onChange={(e) =>
                          setDeductions((ds) =>
                            ds.map((item) =>
                              item.id === d.id
                                ? { ...item, name: e.target.value }
                                : item,
                            ),
                          )
                        }
                      />
                      {problem(`deduction-${i}-name`)}
                    </label>
                    <label>
                      Basis
                      <NativeSelect
                        aria-label={`Deduction ${i + 1} basis`}
                        value={d.type}
                        onChange={(e) =>
                          setDeductions((ds) =>
                            ds.map((item) =>
                              item.id === d.id
                                ? {
                                    ...item,
                                    type: e.target.value as
                                      "fixed" | "percentage",
                                  }
                                : item,
                            ),
                          )
                        }
                      >
                        <option value="fixed">$ per paycheck</option>
                        <option value="percentage">% of gross pay</option>
                      </NativeSelect>
                    </label>
                    <label>
                      {d.type === "fixed" ? "Amount ($)" : "Percent (%)"}
                      <input
                        {...field(`deduction-${i}-value`)}
                        aria-label={`Deduction ${i + 1} value`}
                        inputMode="decimal"
                        value={d.value}
                        onChange={(e) =>
                          setDeductions((ds) =>
                            ds.map((item) =>
                              item.id === d.id
                                ? { ...item, value: e.target.value }
                                : item,
                            ),
                          )
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className="nl-secondary"
                      aria-label={`Remove deduction ${i + 1}`}
                      onClick={() => {
                        changed();
                        pendingFocus.current =
                          deductions.length === 1
                            ? "deduction-add"
                            : `deduction-${Math.min(i, deductions.length - 2)}-name`;
                        setDeductions((ds) =>
                          ds.filter((item) => item.id !== d.id),
                        );
                      }}
                    >
                      <X size={16} />
                    </button>
                    {problem(`deduction-${i}-value`)}
                  </div>
                ))}
                <button
                  type="button"
                  className="nl-secondary"
                  name="deduction-add"
                  onClick={() => {
                    changed();
                    pendingFocus.current = `deduction-${deductions.length}-name`;
                    setDeductions((ds) => [
                      ...ds,
                      {
                        id: crypto.randomUUID(),
                        name: "",
                        type: "fixed",
                        value: "",
                      },
                    ]);
                  }}
                >
                  <Plus size={16} /> Add deduction
                </button>
              </details>
              <details className="nl-income-details">
                <summary>
                  Retirement forecast link <span>· Optional</span>
                </summary>
                <p>
                  If this income comes from an asset, linking it tells the
                  retirement forecast to stop this income when the asset is
                  liquidated.
                </p>
                {assetsError && (
                  <p role="status">
                    Asset choices could not load. The existing link will be
                    kept.
                  </p>
                )}
                <label>
                  Linked asset
                  <NativeSelect
                    title={linkedName}
                    value={linkedAsset ?? "none"}
                    disabled={!!assetsError}
                    onChange={(e) =>
                      setLinkedAsset(
                        e.target.value === "none"
                          ? null
                          : Number(e.target.value),
                      )
                    }
                  >
                    <option value="none">No linked asset</option>
                    {linkedAsset !== null && !linkedName && (
                      <option value={linkedAsset}>Existing linked asset</option>
                    )}
                    {assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </NativeSelect>
                  {linkedName && linkedName.length > 26 && (
                    <small className="nl-income-asset-name">{linkedName}</small>
                  )}
                </label>
              </details>
              <label className="nl-switch-label">
                <Switch
                  className="nl-switch"
                  aria-label="Include in my monthly plan"
                  aria-describedby="income-inclusion-help"
                  checked={included}
                  disabled={saving || !canEdit}
                  onCheckedChange={(checked) => {
                    setIncluded(checked);
                    changed();
                  }}
                />
                <span>
                  Include in my monthly plan
                  <small
                    className="nl-income-check-help"
                    id="income-inclusion-help"
                  >
                    Turn off for income you don’t want to rely on for regular
                    funding.
                  </small>
                </span>
              </label>
            </fieldset>
            <p className="nl-income-explanation">
              {annual !== null && annual >= 0
                ? `Based on ${money(annual)} gross per year. `
                : ""}
              Saving updates your plan. Your account and envelope balances stay
              the same.
            </p>
            {preview !== null && preview < 0 && (
              <p className="nl-notice" role="status">
                This estimate is negative. Review gross pay, deductions, tax
                rate, and the monthly planning basis.
              </p>
            )}
          </div>
          <div className="nl-income-editor-footer">
            {confirmDiscard ? (
              <p role="alert">Discard unsaved edits?</p>
            ) : (
              <div
                className="nl-income-preview"
                aria-live="polite"
                aria-atomic="true"
              >
                <span>
                  {included
                    ? "Monthly estimate"
                    : "Excluded from monthly total"}
                </span>
                <strong>
                  {preview === null ? "—" : money(included ? preview : 0)}
                </strong>
              </div>
            )}
            <div className="nl-form-actions">
              <button
                type="button"
                className="nl-secondary"
                name="keep-editing"
                onClick={
                  confirmDiscard ? () => setConfirmDiscard(false) : close
                }
                disabled={saving}
              >
                {confirmDiscard ? "Keep editing" : "Cancel"}
              </button>
              <button
                className="nl-primary"
                aria-busy={saving}
                type={confirmDiscard ? "button" : "submit"}
                onClick={confirmDiscard ? onClose : undefined}
                disabled={saving || (!confirmDiscard && !canEdit)}
              >
                {saving
                  ? "Saving…"
                  : confirmDiscard
                    ? "Discard edits"
                    : "Save income"}
              </button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
