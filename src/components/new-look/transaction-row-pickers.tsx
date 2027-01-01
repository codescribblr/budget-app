"use client";
import { useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Check, ChevronDown, Loader2 } from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { money } from "@/lib/new-look";
import {
  filterCategoriesForTransactionSelect,
  sortCategoriesForTransactionSelect,
} from "@/lib/transaction-categories";
import type { Category, TransactionWithSplits } from "@/lib/types";
import type { UsualEnvelopes } from "@/lib/usual-envelopes";
import { useBudget } from "./budget-context";
import { SkeletonLine } from "./home-skeleton";
import { TransactionFlowAmount } from "./transaction-flow-amount";

interface Option {
  value: string;
  name: string;
  detail?: string;
  note?: string;
  short?: boolean;
}
interface Group {
  heading?: string;
  options: Option[];
}
const merchantOf = (t: TransactionWithSplits) =>
  t.merchant_name || t.description;

/** One click opens the list, one more saves. The list waits for `loading`, so an
 * option never moves under somebody's finger. */
function RowPicker({
  transaction,
  what,
  current,
  shown,
  missing,
  groups,
  loading,
  saving,
  disabled,
  footer,
  onOpen,
  onChoose,
}: {
  transaction: TransactionWithSplits;
  what: "envelope" | "account";
  current: string | null;
  shown: string;
  missing: boolean;
  groups: Group[];
  loading?: boolean;
  saving: boolean;
  disabled: boolean;
  footer?: (close: () => void) => ReactNode;
  onOpen?: () => void;
  onChoose: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const merchant = merchantOf(transaction);
  return (
    <Popover
      open={open && !disabled}
      onOpenChange={(next) => {
        if (next) onOpen?.();
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`nl-tx-picker ${missing ? "nl-tx-needs" : ""}`}
          disabled={disabled || saving}
          aria-busy={saving}
          aria-label={
            missing
              ? `Choose ${what} for ${merchant}`
              : `Change ${what} for ${merchant}, now ${shown}`
          }
          onPointerEnter={open ? undefined : onOpen}
          onFocus={open ? undefined : onOpen}
        >
          <span>{shown}</span>
          {saving ? (
            <Loader2 size={13} className="animate-spin" aria-hidden="true" />
          ) : (
            <ChevronDown size={13} aria-hidden="true" />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="nl-envelope-picker-popover"
        align="start"
        collisionPadding={12}
        aria-label={`${what === "envelope" ? "Envelope" : "Account"} for ${merchant}`}
        onOpenAutoFocus={(event) => {
          // On a phone the keyboard would cover the options.
          if (window.matchMedia("(pointer: coarse)").matches)
            event.preventDefault();
        }}
      >
        <div className="nl-envelope-picker-title">
          <strong>{merchant}</strong>
          <TransactionFlowAmount
            amount={transaction.total_amount}
            transactionType={transaction.transaction_type}
          />
        </div>
        <Command label={`Choose ${what}`}>
          <CommandInput
            placeholder={`Find an ${what}…`}
            aria-label={`Find an ${what}`}
          />
          <CommandList
            aria-label={what === "envelope" ? "Envelopes" : "Accounts"}
            aria-busy={loading}
          >
            {loading ? (
              <div className="nl-tx-picker-loading" role="status">
                <span className="sr-only">Loading envelopes</span>
                {[150, 190, 120, 170].map((width) => (
                  <SkeletonLine key={width} width={width} height={14} />
                ))}
              </div>
            ) : (
              <>
                <CommandEmpty>No match.</CommandEmpty>
                {groups.map((group, i) => (
                  <CommandGroup key={i} heading={group.heading}>
                    {group.options.map((option) => (
                      <CommandItem
                        key={option.value}
                        value={`${i}:${option.value}`}
                        keywords={[option.name]}
                        onSelect={() => {
                          setOpen(false);
                          if (option.value !== current) onChoose(option.value);
                        }}
                      >
                        <span className="nl-envelope-option-label">
                          {option.name}
                          {option.note && <small>{option.note}</small>}
                        </span>
                        {option.detail && (
                          <span
                            className="nl-tx-picker-left"
                            data-short={option.short}
                          >
                            {option.detail}
                          </span>
                        )}
                        {option.value === current && (
                          <Check size={16} aria-label="Current" />
                        )}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                ))}
              </>
            )}
          </CommandList>
        </Command>
        {footer && (
          <div className="nl-envelope-picker-footer">
            <div>{footer(() => setOpen(false))}</div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

const NONE = "none";
// Long enough for most answers. After that the list opens without them.
const USUAL_WAIT = 600;

export function EnvelopePicker({
  transaction,
  categories,
  saving,
  disabled,
  href,
  loadUsual,
  onChoose,
  onSplit,
}: {
  transaction: TransactionWithSplits;
  categories: Category[];
  /** The name being saved. */
  saving?: string;
  disabled: boolean;
  /** The current envelope's own page. */
  href?: string;
  loadUsual: (id: number) => Promise<UsualEnvelopes | null>;
  onChoose: (category: Category | null) => void;
  onSplit: () => void;
}) {
  const { data } = useBudget();
  const split = transaction.splits[0];
  const [usual, setUsual] = useState<UsualEnvelopes | null | undefined>();
  const asked = useRef(false);
  // An answer that came too late for this opening is there for the next one.
  const late = useRef<UsualEnvelopes | null>(null);
  function ask() {
    if (usual === null && late.current) setUsual(late.current);
    if (asked.current) return;
    asked.current = true;
    const answer = loadUsual(transaction.id);
    void answer.then((value) => (late.current = value));
    void Promise.race([
      answer,
      new Promise<null>((done) => setTimeout(() => done(null), USUAL_WAIT)),
    ]).then(setUsual);
  }
  const moneyLeft = new Map(
    data!.categories.map((c) => [c.id, Number(c.current_balance)]),
  );
  const options = sortCategoriesForTransactionSelect(
    filterCategoriesForTransactionSelect(categories, {
      includeCategoryId: split?.category_id,
    }),
  );
  const option = (category: Category, times?: number): Option => {
    const left = moneyLeft.get(category.id);
    const counts =
      !category.is_system && !category.is_archived && left !== undefined;
    return {
      value: String(category.id),
      name: category.name,
      note: times
        ? `${times} of ${usual!.outOf} ${usual!.outOf === 1 ? "time" : "times"} in the last year`
        : category.is_archived
          ? "Archived"
          : undefined,
      detail: counts
        ? left < 0
          ? `${money(-left)} over`
          : `${money(left)} left`
        : undefined,
      short: counts && left < 0,
    };
  };
  const often = (usual?.envelopes ?? []).flatMap(({ categoryId, times }) => {
    const category = options.find((c) => c.id === categoryId && !c.is_archived);
    return category ? [option(category, times)] : [];
  });
  const groups: Group[] = [
    ...(often.length
      ? [{ heading: "Usually for this merchant", options: often }]
      : []),
    {
      heading: often.length ? "All envelopes" : undefined,
      options: [
        ...options.map((c) => option(c)),
        ...(split ? [{ value: NONE, name: "No envelope" }] : []),
      ],
    },
  ];
  return (
    <RowPicker
      transaction={transaction}
      what="envelope"
      current={split ? String(split.category_id) : null}
      shown={saving ?? split?.category_name ?? "Choose envelope"}
      missing={!split && !saving}
      groups={groups}
      loading={usual === undefined}
      saving={saving !== undefined}
      disabled={disabled}
      onOpen={ask}
      onChoose={(value) =>
        onChoose(
          value === NONE ? null : options.find((c) => String(c.id) === value)!,
        )
      }
      footer={(close) => (
        <>
          <button
            type="button"
            onClick={() => {
              close();
              onSplit();
            }}
          >
            Split between envelopes
          </button>
          {href && <Link href={href}>Open {split!.category_name}</Link>}
        </>
      )}
    />
  );
}

export function AccountPicker({
  transaction,
  saving,
  disabled,
  onChoose,
}: {
  transaction: TransactionWithSplits;
  saving?: string;
  disabled: boolean;
  onChoose: (place: {
    account_id: number | null;
    credit_card_id: number | null;
    name: string;
  }) => void;
}) {
  const { data } = useBudget();
  const groups: Group[] = [
    {
      heading: "Bank accounts",
      options: data!.accounts.map((a) => ({
        value: `account-${a.id}`,
        name: a.name,
      })),
    },
    {
      heading: "Credit cards",
      options: data!.cards.map((c) => ({
        value: `card-${c.id}`,
        name: c.name,
      })),
    },
  ].filter((group) => group.options.length);
  return (
    <RowPicker
      transaction={transaction}
      what="account"
      current={null}
      shown={saving ?? "Choose account"}
      missing={!saving}
      groups={groups}
      saving={saving !== undefined}
      disabled={disabled}
      onChoose={(value) => {
        const id = Number(value.split("-")[1]);
        onChoose({
          account_id: value.startsWith("account-") ? id : null,
          credit_card_id: value.startsWith("card-") ? id : null,
          name: groups
            .flatMap((group) => group.options)
            .find((o) => o.value === value)!.name,
        });
      }}
    />
  );
}
