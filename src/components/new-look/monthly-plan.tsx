"use client";
import { guardedMetadata } from "./record-guard";
import { editBalance, balanceChanged, type BalanceDraft } from "@/lib/balance-drafts";
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useFeatures } from "@/contexts/FeatureContext";
import { money, parseMoney, ordinaryEnvelopes, cents } from "@/lib/new-look";
import {
  useBudget,
  budgetRequest,
  DataBoundary,
  useUnsavedChanges,
} from "./budget-context";
import {
  PageHeading,
  ReadOnlyNotice,
  SaveBar,
} from "./common";

export function GuidedPlan() {
  return (
    <DataBoundary>
      <PlanContent />
    </DataBoundary>
  );
}
function PlanContent() {
  const { data, canEdit, refresh, refreshing } = useBudget();
  const { hasPremium, isFeatureEnabled } = useFeatures();
  const canEditAdvanced = hasPremium && isFeatureEnabled("category_types");
  const [draft, setDraft] = useState<Record<number, BalanceDraft>>({});
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<number, string>>({});
  const envelopes = ordinaryEnvelopes(data?.categories || []);
  const baseAmount = (c: (typeof envelopes)[number]) =>
    c.category_type === "accumulation"
      ? (c.annual_target ?? c.monthly_amount * 12)
      : c.monthly_amount;
  const changed = envelopes.filter(
    (c) =>
      !c.is_goal &&
      balanceChanged(draft[c.id]) &&
      parseMoney(draft[c.id].value) !== Math.round(baseAmount(c) * 100) / 100,
  );
  const invalid = changed.some(
    (c) => parseMoney(draft[c.id].value) === null || parseMoney(draft[c.id].value)! < 0,
  );
  const total =
    envelopes.reduce((sum, c) => {
      const amount =
        draft[c.id] !== undefined ? parseMoney(draft[c.id].value) : baseAmount(c);
      return (
        sum +
        cents(
          c.category_type === "accumulation"
            ? (amount ?? baseAmount(c)) / 12
            : (amount ?? c.monthly_amount),
        )
      );
    }, 0) / 100;
  useUnsavedChanges(changed.length > 0);
  if (!data) return null;
  async function save() {
    if (saving || invalid || !canEdit || !changed.length) return false;
    setSaving(true);
    setErrors({});
    const failures: Record<number, string> = {};
    let saved = 0;
    for (const c of changed) {
      const amount = parseMoney(draft[c.id].value)!;
      const body =
        c.category_type === "accumulation"
          ? { category_type: "accumulation", annual_target: amount }
          : {
              category_type: c.category_type || "monthly_expense",
              monthly_amount: amount,
            };
      try {
        await budgetRequest(
          `/api/categories/${c.id}`,
          {
            ...body,
            ...guardedMetadata(
              { revision: draft[c.id].revision },
              data!.identity.activeAccountId,
            ),
          },
          "PATCH",
        );
        saved++;
        setDraft((prev) => {
          const next = { ...prev };
          delete next[c.id];
          return next;
        });
      } catch (err) {
        failures[c.id] = err instanceof Error ? err.message : "Could not save";
      }
    }
    setErrors(failures);
    let refreshed = false;
    try {
      await refresh();
      refreshed = true;
    } catch {
      toast.error("Refresh failed. Reload before editing again.");
    }
    if (saved)
      toast.success(
        `${saved} funding ${saved === 1 ? "target" : "targets"} updated.`,
      );
    if (Object.keys(failures).length)
      toast.error("Some targets were not saved. Review the marked rows.");
    setSaving(false);
    return refreshed && Object.keys(failures).length === 0;
  }
  return (
    <>
      <PageHeading
        eyebrow="Your monthly plan"
        title="A plan you can keep up with"
        description="Set your regular funding targets using what you’ve learned from real spending. Targets guide future allocations; editing them doesn’t move any money."
      >
        <div className="nl-page-actions">
          <Link href="/new/budget/manage" className="nl-secondary">
            Set up envelopes →
          </Link>
          <Link className="nl-secondary" href="/new/reports">
            Review spending →
          </Link>
        </div>
      </PageHeading>
      <ReadOnlyNotice />
      <div className="nl-stat-grid">
        <section className="nl-panel">
          <p>
            Monthly net income{" "}
            <Link href="/new/income">· Edit income →</Link>
          </p>
          <strong>{money(data.summary.monthly_net_income)}</strong>
        </section>
        <section className="nl-panel">
          <p>Planned monthly funding</p>
          <strong>{money(total)}</strong>
        </section>
        <section className="nl-panel">
          <p>Income less plan</p>
          <strong
            className={
              total > data.summary.monthly_net_income ? "nl-negative" : ""
            }
          >
            {money(data.summary.monthly_net_income - total)}
          </strong>
        </section>
      </div>
      {!envelopes.length && (
        <div className="nl-panel">
          <h2>Start with your envelopes</h2>
          <p>
            Create categories for the things you want to fund, then set their
            monthly targets here.
          </p>
          <Link className="nl-secondary" href="/new/budget/manage?edit=new">
            Create an envelope →
          </Link>
        </div>
      )}
      <div className="nl-table-wrap">
        <table className="nl-table">
          <thead>
            <tr>
              <th>Envelope</th>
              <th>Planning basis</th>
              <th className="nl-right">Monthly equivalent</th>
              <th className="nl-right">Funding target</th>
            </tr>
          </thead>
          <tbody>
            {envelopes.map((c) => (
              <tr key={c.id}>
                <td>
                  <strong>{c.name}</strong>
                  {!c.is_goal && (
                    <Link
                      className="nl-subtext"
                      href={`/new/budget/manage?edit=${c.id}`}
                    >
                      Edit purpose & details →
                    </Link>
                  )}
                  {errors[c.id] && (
                    <p role="alert" className="nl-error">
                      {errors[c.id]}
                    </p>
                  )}
                </td>
                <td data-label="Planning basis">
                  {c.is_goal
                    ? "Linked to a goal"
                    : c.category_type === "accumulation"
                      ? "Annual amount ÷ 12"
                      : c.category_type === "target_balance"
                        ? "Monthly contribution to target"
                        : "Monthly expense"}
                  {c.category_type === "target_balance" && (
                    <span className="nl-subtext">
                      Balance target: {money(c.target_balance || 0)}
                    </span>
                  )}
                </td>
                <td
                  data-label="Monthly equivalent"
                  className="nl-right nl-number"
                >
                  {money(
                    c.category_type === "accumulation"
                      ? (parseMoney(
                          draft[c.id]?.value ?? Number(baseAmount(c)).toFixed(2),
                        ) ?? baseAmount(c)) / 12
                      : (parseMoney(
                          draft[c.id]?.value ?? Number(c.monthly_amount).toFixed(2),
                        ) ?? c.monthly_amount),
                  )}
                </td>
                <td data-label="Funding target" className="nl-right">
                  {c.is_goal ? (
                    <Link
                      href={`/new/goals?category=${c.id}&edit=true&from=plan`}
                      className="nl-secondary"
                    >
                      Edit goal →
                    </Link>
                  ) : (
                    <>
                      <input
                        className="nl-money-input"
                        aria-label={`${c.name} ${c.category_type === "accumulation" ? "annual" : "monthly"} funding target`}
                        inputMode="decimal"
                        value={draft[c.id]?.value ?? Number(baseAmount(c)).toFixed(2)}
                        disabled={
                          !canEdit ||
                          saving ||
                          (!canEditAdvanced &&
                            !!c.category_type &&
                            c.category_type !== "monthly_expense")
                        }
                        onChange={(e) => {
                          const value = e.target.value;
                          const target = Math.round(baseAmount(c) * 100) / 100;
                          setDraft(prev => ({
                            ...prev,
                            [c.id]: editBalance(prev[c.id], value, target, c.revision),
                          }));
                        }}
                        onBlur={() => {
                          if (!draft[c.id] || balanceChanged(draft[c.id])) return;
                          setDraft(prev => {
                            const next = { ...prev };
                            delete next[c.id];
                            return next;
                          });
                        }}
                      />
                      {draft[c.id] !== undefined &&
                        draft[c.id].revision !== c.revision && (
                          <div className="nl-notice" role="status">
                            <p>
                              Latest target: {money(baseAmount(c))}. Your entry
                              is retained.
                            </p>
                            <button
                              type="button"
                              className="nl-secondary"
                              onClick={() => {
                                setDraft((p) => {
                                  const next = { ...p };
                                  delete next[c.id];
                                  return next;
                                });
                              }}
                            >
                              Use latest
                            </button>{" "}
                            <button
                              type="button"
                              className="nl-secondary"
                              onClick={() =>
                                setDraft((p) => ({
                                  ...p,
                                  [c.id]: editBalance(undefined, p[c.id].value, Math.round(baseAmount(c) * 100) / 100, c.revision),
                                }))
                              }
                            >
                              Keep my entry · reviewed
                            </button>
                          </div>
                        )}
                      <span className="nl-subtext">
                        {c.category_type === "accumulation"
                          ? "per year"
                          : "per month"}
                      </span>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="nl-footnote">
        Annual expenses build gradually and can carry large balances
        intentionally.{" "}
        <Link href="/new/budget/manage">
          Set up envelope purposes and balance targets →
        </Link>
        . Goal-linked contributions are managed through{" "}
        <Link href="/new/goals">goals →</Link>.
      </p>
      {changed.length > 0 && (
        <SaveBar
          title={`${changed.length} funding ${changed.length === 1 ? "target" : "targets"} changed`}
          description={
            invalid
              ? "Enter valid nonnegative amounts with up to two decimals."
              : `Planned monthly funding: ${money(total)}. Existing envelope balances stay the same.`
          }
          label="Save plan"
          save={save}
          saving={saving}
          disabled={invalid || !canEdit}
          discard={() => {
            setDraft({});
            setErrors({});
          }}
        />
      )}
    </>
  );
}
