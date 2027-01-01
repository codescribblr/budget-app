import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  Banknote,
  Mail,
  PiggyBank,
  WalletCards,
  type LucideIcon,
  ShoppingBasket,
  Utensils,
  CarFront,
  Fuel,
  ShoppingBag,
  House,
  Zap,
  Clapperboard,
  HeartPulse,
  Wifi,
  PawPrint,
  Plane,
  Wrench,
  ShieldCheck,
  Brush,
  Gift,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { cents, parseMoney } from "@/lib/new-look";
import type { PlanRow } from "@/lib/envelope-plan-draft";
import type { EnvelopeAnalysis } from "@/lib/envelope-planning-history";

const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const precise = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
export const money = (value: number | null) =>
  value === null ? "—" : (cents(value) % 100 ? precise : dollars).format(value);
export const join = (
  ...parts: (string | false | undefined | null | number)[]
) => parts.filter(Boolean).join(" ");
export const name = (r: PlanRow) => r.draft.name.trim() || "Untitled envelope";
export const monthLabel = (
  month: string,
  style: "long" | "short" = "long",
  withYear = true,
) =>
  new Date(month + "-01T12:00:00").toLocaleDateString("en-US", {
    month: style,
    year: withYear ? "numeric" : undefined,
  });
export type Row = PlanRow & {
  analysis: EnvelopeAnalysis | null;
  available: number;
  funded: number;
};
export type TotalsProps = { budget: number | null; income: number };
export const gap = ({ budget, income }: TotalsProps) =>
  budget === null ? null : (cents(income) - cents(budget)) / 100;
export const gapTitle = (value: number | null) =>
  value === null
    ? "Check amounts"
    : value < 0
      ? "Over income"
      : value === 0
        ? "Fully budgeted"
        : "Left to budget";
export const gapAmount = (value: number | null) =>
  value === null ? "—" : money(Math.abs(value));

const badges: [RegExp, LucideIcon, number][] = [
  [/grocer|food|supermarket/i, ShoppingBasket, 0],
  [/eat|restaur|dining|coffee/i, Utensils, 1],
  [/gas(?!.*electric)|fuel/i, Fuel, 2],
  [/rent|mortgage|housing|house|property/i, House, 5],
  [/repair|maintenance|improvement|garden|yard/i, Wrench, 3],
  [/internet|phone|cell|mobile|wireless/i, Wifi, 2],
  [/utilities|electric|power|water|energy/i, Zap, 3],
  [/car |auto|transport|vehicle/i, CarFront, 2],
  [/gift|giving|christmas|charit|tith|donat/i, Gift, 7],
  [/travel|vacation|holiday|flight|trip/i, Plane, 0],
  [
    /health|medical|doctor|dental|vision|gym|fitness|prescription/i,
    HeartPulse,
    7,
  ],
  [/pet |veterinar|dog|cat /i, PawPrint, 1],
  [/entertain|tv|music|movie|stream|subscription/i, Clapperboard, 6],
  [/emerg|reserve|insur|saving|fund|tax/i, ShieldCheck, 0],
  [/shop|clothes|clothing|personal/i, ShoppingBag, 4],
  [/class|hobb|school|education|art/i, Brush, 4],
];
export function Badge({ row }: { row: Row }) {
  const match = badges.find(([pattern]) => pattern.test(name(row)));
  const Icon = match?.[1] ?? Mail;
  return (
    <span
      aria-hidden
      className={"badge tint" + (match?.[2] ?? Math.abs(row.id) % 8)}
    >
      <Icon />
    </span>
  );
}
export function IconButton({
  label,
  icon: Icon,
  className,
  ...props
}: ComponentProps<"button"> & { label: string; icon: LucideIcon }) {
  return (
    <button
      type="button"
      className={join("iconbtn", className)}
      aria-label={label}
      title={label}
      {...props}
    >
      <Icon size={17} />
    </button>
  );
}
export function MoneyField({
  label,
  amount,
  onEdit,
  problem,
  disabled,
  onFocus,
  onBlur,
}: {
  label: string;
  amount: string;
  onEdit: (v: string) => void;
  problem?: string;
  disabled?: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const [focus, setFocus] = useState(false),
    value = parseMoney(amount);
  const invalid = !!problem || value === null || value < 0;
  return (
    <label
      className={join("currency", invalid && "invalid")}
      onClick={(ev) => ev.stopPropagation()}
    >
      <span className="unit-small">Monthly</span>
      <span aria-hidden>$</span>
      <input
        aria-label={label}
        inputMode="decimal"
        autoComplete="off"
        disabled={disabled}
        value={focus || invalid ? amount : money(value).slice(1)}
        aria-invalid={invalid}
        onChange={(ev) => {
          const raw = ev.currentTarget.value;
          onEdit(
            /^\$?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?$/.test(raw)
              ? raw.replace(/[$,]/g, "")
              : raw,
          );
        }}
        onFocus={(ev) => {
          setFocus(true);
          onFocus?.();
          const el = ev.currentTarget;
          requestAnimationFrame(() => {
            if (el === document.activeElement) el.select();
          });
        }}
        onBlur={() => {
          setFocus(false);
          onBlur?.();
        }}
        onKeyDown={(ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            ev.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}
export function PlannerDialog({
  title,
  close,
  busy = false,
  children,
  sheet = false,
}: {
  title: string;
  close: () => void;
  busy?: boolean;
  children: ReactNode;
  sheet?: boolean;
}) {
  const previous = useRef<HTMLElement | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        showCloseButton={!sheet && !busy}
        className={join("nl-planner planner-dialog", sheet && "mobile-panel")}
        onOpenAutoFocus={(event) => {
          previous.current = document.activeElement as HTMLElement | null;
          if (sheet) {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus({ preventScroll: true });
          }
        }}
        onCloseAutoFocus={(event) => {
          if (previous.current?.isConnected) {
            event.preventDefault();
            previous.current.focus({ preventScroll: true });
          }
        }}
      >
        <DialogTitle className={sheet ? "sr-only" : "dialog-title"}>
          {title}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {sheet
            ? "Review this envelope’s plan, activity and details."
            : "Review your budget before making changes."}
        </DialogDescription>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function Summary(props: TotalsProps) {
  const anchor = useRef<HTMLDivElement>(null),
    holder = useRef<HTMLDivElement>(null),
    card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const shell = holder.current!,
      box = card.current!;
    let compact = false,
      frame = 0;
    function refresh() {
      frame = 0;
      const pin = anchor.current!.getBoundingClientRect().top <= 0;
      if (pin === compact) return;
      if (pin) {
        shell.style.height = box.offsetHeight + "px";
        shell.classList.add("condensed");
      } else {
        shell.classList.remove("condensed");
        shell.style.height = "";
      }
      compact = pin;
    }
    const scroll = () => {
      if (!frame) frame = requestAnimationFrame(refresh);
    };
    function measure() {
      if (compact) {
        shell.classList.remove("condensed");
        shell.style.height = "";
        compact = false;
      }
      refresh();
    }
    refresh();
    window.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", scroll);
      window.removeEventListener("resize", measure);
      cancelAnimationFrame(frame);
    };
  }, []);
  const diff = gap(props),
    { income, budget } = props;
  const pct = budget == null || income <= 0 ? null : (budget / income) * 100;
  return (
    <>
      <div className="pin-anchor" ref={anchor} />
      <div className="pin-shell" ref={holder}>
        <section
          ref={card}
          className={join("summary", diff !== null && diff < 0 && "excess")}
          aria-label="Monthly plan summary"
          data-tour="envelope-summary"
        >
          <div className="stat">
            <div>
              <WalletCards />
              Monthly budget
            </div>
            <strong>{money(budget)}</strong>
          </div>
          <div className="stat">
            <div>
              <Banknote />
              Projected income
            </div>
            <strong>{money(income)}</strong>
          </div>
          <div className="stat remaining" aria-live="polite" aria-atomic="true">
            <div>
              <PiggyBank />
              {gapTitle(diff)}
            </div>
            <strong>{gapAmount(diff)}</strong>
          </div>
          <div className="ratio">
            <div>
              <span>Income budgeted</span>
              <b>
                {pct == null
                  ? "—"
                  : (pct > 100 && pct < 100.05
                      ? ">100"
                      : pct < 100 && pct > 99.95
                        ? "<100"
                        : pct.toLocaleString("en-US", {
                            maximumFractionDigits: 1,
                          })) + "%"}
              </b>
            </div>
            <div className="track">
              <span
                style={{
                  width:
                    (pct == null
                      ? diff !== null && diff < 0
                        ? 100
                        : 0
                      : Math.min(100, pct)) + "%",
                }}
              />
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
export function Totals(props: TotalsProps) {
  const diff = gap(props);
  return (
    <dl className="totals">
      <div>
        <dt>Total monthly budget</dt>
        <dd>{money(props.budget)}</dd>
      </div>
      <div>
        <dt>Projected income</dt>
        <dd>{money(props.income)}</dd>
      </div>
      <div className={diff != null && diff < 0 ? "negative" : "positive"}>
        <dt>{gapTitle(diff)}</dt>
        <dd>{gapAmount(diff)}</dd>
      </div>
    </dl>
  );
}
