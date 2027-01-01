"use client";
import { revealPopupFeedback } from "@/components/new-look/use-popup-viewport";

import { useEffect, useRef, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { Mail, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { adjustmentPreview, transferPreview } from "@/lib/envelope-money";
import type { EnvelopeTab } from "@/lib/envelope-navigation";
import { moneyCommandErrorMessage } from "@/lib/money-command-errors";
import { cents, money, ordinaryEnvelopes } from "@/lib/new-look";
import type { Category } from "@/lib/types";
import { useBudget, type BudgetData } from "./budget-context";
import { EnvelopeActivity } from "./envelope-activity";
import { NativeSelect } from "./native-select";
import { useMoneyCommand } from "./use-money-command";
import "./envelope-money-dialog.css";

interface Props {
  /** Null opens a standalone transfer, independent of the selected envelope. */
  categoryId: number | null;
  initialTab?: EnvelopeTab;
  onTabChange?: (tab: EnvelopeTab) => void;
  onClose: () => void;
}

export function EnvelopeMoneyDialog(props: Props) {
  const { data } = useBudget();
  if (!data) return null;
  return (
    <MoneyEditor
      key={`${data.userId}:${data.identity.activeAccountId}:${props.categoryId}`}
      {...props}
      data={data}
    />
  );
}

function snapshot(data: BudgetData) {
  return {
    revisions: new Map(data.categories.map((c) => [c.id, c.revision])),
    savings: cents(data.summary.current_savings),
  };
}

function MoneyEditor({
  categoryId,
  initialTab = "adjust",
  onTabChange,
  onClose,
  data: latest,
}: Props & { data: BudgetData }) {
  const { canEdit, refresh, error: budgetError, refreshing, online } = useBudget();
  // On a lost response the live budget may already include this change. Keep
  // showing the reviewed preview instead of applying the amount a second time.
  const [submitted, setSubmitted] = useState<BudgetData | null>(null);
  const command = useMoneyCommand(latest.identity.activeAccountId);
  const [saving, setSaving] = useState(false);
  const locked = saving || command.uncertain;
  const data = locked && submitted ? submitted : latest;
  const envelopes = ordinaryEnvelopes(data.categories);
  const savings = data.summary.current_savings;
  const category = envelopes.find((c) => c.id === categoryId);
  const globalMove = categoryId === null;
  const short = !!category && category.current_balance < 0;
  const [reviewed, setReviewed] = useState(() => snapshot(data));
  const [tab, setTab] = useState<EnvelopeTab>(initialTab);
  const mode = globalMove ? "transfer" : tab;
  const [balance, setBalance] = useState(() =>
    !category || short ? "0.00" : Number(category.current_balance).toFixed(2),
  );
  const [amount, setAmount] = useState(() =>
    short ? Math.abs(category.current_balance).toFixed(2) : "",
  );
  const [into, setInto] = useState(true);
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [error, setError] = useState("");
  const busy = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const disabled = locked || !canEdit;
  const activity = mode === "activity";
  const adjust = mode === "adjust";
  const funded =
    data.funding.categories.find((f) => f.categoryId === categoryId)?.fundedAmount ?? 0;
  const spent = category ? (data.spending[category.id] ?? 0) : 0;

  // Dashboard and goal links also keep their selected tab in navigation state.
  const linkedTab = onTabChange ? initialTab : null;
  useEffect(() => {
    if (!locked && linkedTab) setTab(linkedTab);
  }, [linkedTab, locked]);

  const from = !globalMove && !into ? category : envelopes.find((c) => String(c.id) === fromId);
  const to = !globalMove && into ? category : envelopes.find((c) => String(c.id) === toId);
  const edit = category && adjustmentPreview(category, balance, savings);
  const move = transferPreview(from, to, amount);
  const request = activity ? null : adjust ? edit?.request : move.request;
  const missing = !globalMove && !category;
  const involved = adjust ? [category] : [from, to];
  const conflict =
    involved.some((c) => c && reviewed.revisions.get(c.id) !== c.revision) ||
    (adjust && reviewed.savings !== cents(savings));
  const allowed = canEdit && !saving && (command.uncertain || (!!request && !conflict && !missing));

  function changeTab(value: string) {
    if (locked) return;
    setError("");
    setTab(value as EnvelopeTab);
    onTabChange?.(value as EnvelopeTab);
  }

  async function save() {
    if (busy.current || !allowed || (!command.uncertain && !request)) return;
    busy.current = true;
    if (!command.uncertain) setSubmitted(data);
    setSaving(true);
    setError("");
    let saved = false;
    try {
      if (command.uncertain) await command.retry();
      else if (request) await command.run(request.url, request.body, request.method);
      saved = true;
      toast.success(adjust ? "Envelope balance adjusted." : "Money moved between envelopes.");
    } catch (err) {
      setError(moneyCommandErrorMessage(err));
    } finally {
      try {
        await refresh();
      } catch {
        toast.error("Couldn’t refresh your balances. Reload before making another change.");
      }
      if (saved) onClose();
      else {
        busy.current = false;
        setSaving(false);
      }
    }
  }

  const fields = (
    <div className="nl-form">
      {adjust && edit ? (
        <>
          <div>
            <div className="nl-adjust-label">
              <label htmlFor="nl-desired-balance">New envelope balance</label>
              {edit.balance !== 0 && (
                <button
                  type="button"
                  className="nl-text-button"
                  disabled={disabled}
                  onClick={() => setBalance("0.00")}
                >
                  Set balance to $0
                </button>
              )}
            </div>
            <div className="nl-adjust-input">
              <span aria-hidden="true">$</span>
              <input
                id="nl-desired-balance"
                ref={input}
                value={balance}
                inputMode="text"
                autoComplete="off"
                disabled={disabled}
                aria-invalid={edit.balance === null}
                aria-describedby="nl-adjust-help"
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setBalance(event.target.value)}
              />
            </div>
          </div>
          <p id="nl-adjust-help" className={edit.balance === null ? "nl-error" : ""}>
            {edit.change === null
              ? "Enter a balance under $100 million with up to two decimal places."
              : edit.change === 0
                ? "Enter a different balance to make an adjustment."
                : edit.change > 0
                  ? `This takes ${money(edit.change)} from Available to save.`
                  : `This returns ${money(-edit.change)} to Available to save.`}
          </p>
          <div className="nl-dialog-summary" aria-live="polite">
            <Result label="Envelope after adjustment" value={edit.balance} />
            <Result label="Available to save now" value={savings} />
            <Result label="Available to save after" value={edit.after} />
          </div>
          {edit.after !== null && edit.after < 0 && !!edit.change && (
            <div className="nl-money-warning" role="status">
              <TriangleAlert size={17} aria-hidden="true" />
              Available to save will be below zero. You can still apply this adjustment.
            </div>
          )}
          <small>Monthly funding and budgets stay the same.</small>
        </>
      ) : (
        <>
          {category && (!short || !into) && (
            <label>
              Direction
              <NativeSelect
                value={into ? "in" : "out"}
                disabled={disabled}
                onChange={(event) => setInto(event.target.value === "in")}
              >
                <option value="in">Move money into this envelope</option>
                <option value="out" disabled={category.current_balance <= 0}>
                  Move money out of this envelope
                </option>
              </NativeSelect>
            </label>
          )}
          {(globalMove || into) && (
            <EnvelopeSelect
              label="From envelope"
              value={fromId}
              change={setFromId}
              disabled={disabled}
              options={envelopes.filter(
                (c) => c.id !== to?.id && (c.current_balance > 0 || c === from),
              )}
            />
          )}
          {(globalMove || !into) && (
            <EnvelopeSelect
              label="To envelope"
              value={toId}
              change={setToId}
              disabled={disabled}
              options={envelopes.filter((c) => c.id !== from?.id)}
            />
          )}
          <label>
            Amount
            <input
              inputMode="decimal"
              value={amount}
              disabled={disabled}
              placeholder="0.00"
              aria-invalid={!!amount && (move.exceeds || !move.amount || move.amount < 0)}
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
          {move.exceeds && from ? (
            <p className="nl-error" role="alert">
              Only {money(Math.max(0, from.current_balance))} is available to move.
            </p>
          ) : amount && !(move.amount && move.amount > 0) ? (
            <p className="nl-error" role="alert">
              Enter a positive amount under $100 million with up to two decimal places.
            </p>
          ) : null}
          <div className="nl-dialog-summary" aria-live="polite">
            {from && <Result label={from.name + " after"} value={move.fromAfter} />}
            {to && <Result label={to.name + " after"} value={move.toAfter} />}
            <Result label="Available to save after" value={savings} />
          </div>
          <small>
            Moving money changes both envelope balances. Available to save, funding and budgets stay
            the same.
          </small>
        </>
      )}
      {conflict && !locked && (
        <div className="nl-notice" role="status">
          <strong>Balances changed while you were here.</strong>
          <p>We kept your entry and updated the preview. Check the amounts before continuing.</p>
          <button
            type="button"
            className="nl-secondary"
            onClick={() => {
              setReviewed(snapshot(data));
              setError("");
            }}
          >
            I reviewed the balances
          </button>
        </div>
      )}
      {online === false ? (
        <p className="nl-notice">Reconnect before changing these balances.</p>
      ) : budgetError ? (
        <div className="nl-notice" role="alert">
          <p>We couldn’t refresh your balances. Your entries are still here.</p>
          <button
            type="button"
            className="nl-secondary"
            disabled={refreshing}
            aria-busy={refreshing}
            onClick={() => void refresh().catch(() => {})}
          >
            {refreshing ? "Refreshing…" : "Retry refresh"}
          </button>
        </div>
      ) : !canEdit ? (
        <p className="nl-notice">You have view-only access to this budget.</p>
      ) : (
        involved.some((c) => c && !c.revision) && (
          <p className="nl-notice">Refresh your budget before changing these balances.</p>
        )
      )}
    </div>
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy.current) onClose();
      }}
    >
      <DialogContent
        className="new-look nl-envelope-dialog nl-money-editor sm:max-w-lg"
        showCloseButton={!saving}
        onOpenAutoFocus={(event) => {
          opener.current = document.activeElement as HTMLElement | null;
          if (adjust && input.current && canEdit) {
            event.preventDefault();
            input.current.focus({ preventScroll: true });
          }
        }}
        onCloseAutoFocus={(event) => {
          if (opener.current?.isConnected) {
            event.preventDefault();
            opener.current.focus({ preventScroll: true });
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {activity
              ? "Envelope activity"
              : short
                ? "Cover shortfall"
                : adjust
                  ? "Adjust balance"
                  : "Move money"}
          </DialogTitle>
          {category ? (
            <DialogDescription className="nl-money-heading">
              <Mail aria-hidden="true" />
              <span>
                <b>{category.name}</b>Available now
              </span>
              <strong className={short ? "nl-negative" : ""}>
                {money(category.current_balance)}
              </strong>
            </DialogDescription>
          ) : (
            <DialogDescription>
              {globalMove
                ? "Choose the envelopes and amount to transfer."
                : "This envelope is no longer available."}
            </DialogDescription>
          )}
        </DialogHeader>
        {globalMove ? (
          <div className="nl-money-scroll">{fields}</div>
        ) : (
          category && (
            <Tabs.Root className="nl-envelope-review" value={mode} onValueChange={changeTab}>
              <Tabs.List className="nl-tabs nl-envelope-tabs" aria-label="Manage balance">
                <Tabs.Trigger value="transfer" disabled={locked} aria-label="Move money">
                  Move
                </Tabs.Trigger>
                <Tabs.Trigger value="adjust" disabled={locked}>
                  Adjust
                </Tabs.Trigger>
                <Tabs.Trigger value="activity" disabled={locked}>
                  Activity
                </Tabs.Trigger>
              </Tabs.List>
              <Tabs.Content value="transfer" className="nl-money-scroll">
                {mode === "transfer" && fields}
              </Tabs.Content>
              <Tabs.Content value="adjust" className="nl-money-scroll">
                {adjust && fields}
              </Tabs.Content>
              <Tabs.Content value="activity" className="nl-money-scroll">
                <div className="nl-envelope-month">
                  <div>
                    <span>Funded this month</span>
                    <strong>{money(funded)}</strong>
                  </div>
                  <div>
                    <span>Spent this month</span>
                    <strong>{money(spent)}</strong>
                  </div>
                </div>
                <EnvelopeActivity
                  variant="page"
                  categoryId={category.id}
                  currentBalance={category.current_balance}
                  funded={funded}
                  spent={spent}
                />
              </Tabs.Content>
            </Tabs.Root>
          )
        )}
        {error && (
          <p className="nl-error" role="alert" ref={revealPopupFeedback}>
            {error}
          </p>
        )}
        <div className="nl-form-actions">
          <button type="button" className="nl-secondary" disabled={saving} onClick={onClose}>
            {activity || missing ? "Close" : "Cancel"}
          </button>
          {((!activity && !missing) || command.uncertain) && (
            <button
              type="button"
              className="nl-primary"
              disabled={!allowed}
              aria-busy={saving}
              onClick={save}
              title={adjust ? "Save balance adjustment" : "Move money"}
            >
              {saving
                ? command.uncertain
                  ? "Checking…"
                  : "Saving…"
                : command.uncertain
                  ? "Check change outcome"
                  : adjust
                    ? "Apply adjustment"
                    : "Move money"}
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Result({ label, value }: { label: string; value: number | null }) {
  return (
    <div>
      <span>{label}</span>
      <strong className={value !== null && value < 0 ? "nl-negative" : ""}>
        {value === null ? "—" : money(value)}
      </strong>
    </div>
  );
}

function EnvelopeSelect({
  label,
  value,
  change,
  options,
  disabled,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  options: Category[];
  disabled: boolean;
}) {
  const missing = !!value && !options.some((c) => String(c.id) === value);
  return (
    <label>
      {label}
      <NativeSelect
        value={value}
        disabled={disabled}
        onChange={(event) => change(event.target.value)}
      >
        <option value="">Choose an envelope</option>
        {missing && (
          <option value={value} disabled>
            Envelope no longer available
          </option>
        )}
        {options.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name} · {money(c.current_balance)}
          </option>
        ))}
      </NativeSelect>
      {!options.length && <small>No eligible envelopes are available.</small>}
    </label>
  );
}
