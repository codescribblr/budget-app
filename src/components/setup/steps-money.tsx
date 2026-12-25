"use client";
import { billCatalog, everyLabels, findCatalog, fitsHome, monthOptions, newId, spendingCatalog, yearlyCatalog, yearlyRow, findGaps, addGap } from "@/lib/setup/catalog";
import { payFrequencies } from "@/lib/income-planning";
import { monthlyIncome, parseAmount, yearlyPace } from "@/lib/setup/plan";
import { addDays, addMonths, isDate, longDate } from "@/lib/setup/schedule";
import type { DraftAccount, DraftBill, DraftCard, DraftIncome, DraftSpending, DraftYearly, SetupAnswers } from "@/lib/setup/types";
import { AddChips, Choices, DaySelect, Field, Money, Note, OriginTag, RemoveRow, StepHead } from "./controls";
import type { StepProps } from "./setup-flow";
import styles from "./setup.module.css";

const whole = (value: number) => `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const bad = (value: string) => value.trim() !== "" && parseAmount(value) === null;
/** Typing in a row makes it the person's own answer. */
const edit = <T extends { id: string }>(rows: T[], id: string, patch: Partial<T>) => rows.map((row) => row.id === id ? { ...row, ...patch, origin: "you" as const, check: false } : row);
const drop = <T extends { id: string }>(rows: T[], id: string) => rows.filter((row) => row.id !== id);

export const newAccount = (type: DraftAccount["type"]): DraftAccount => ({ id: newId(), name: type === "savings" ? "Savings" : type === "cash" ? "Cash" : "Checking", type, balance: "", purpose: type === "savings" ? "emergency" : "everyday" });
export function AccountsStep({ answers, update }: StepProps) {
  const set = (id: string, patch: Partial<DraftAccount>) => update({ accounts: edit(answers.accounts, id, patch) });
  const add = (type: DraftAccount["type"]) => update({ accounts: [...answers.accounts, newAccount(type)] });
  return (
    <>
      <StepHead title="How much do you have" accent="right now?" lead="Open your bank app and type today’s balance for each account you use. A close number is fine." />
      <div className={styles.rows}>
        {answers.accounts.map((account) => (
          <section key={account.id} className={styles.card} data-check={account.check || undefined} aria-label={account.name || "Account"}>
            <div className={styles.cardTop}><h2>{account.name || "Account"}</h2><OriginTag origin={account.origin} check={account.check} />
              {answers.accounts.length > 1 && <RemoveRow name={account.name} onClick={() => update({ accounts: drop(answers.accounts, account.id) })} />}</div>
            <div className={styles.grid}>
              <Field label="Name"><input value={account.name} maxLength={60} onChange={(event) => set(account.id, { name: event.target.value })} /></Field>
              <Field label="Balance today"><Money value={account.balance} invalid={bad(account.balance)} onChange={(balance) => set(account.id, { balance })} /></Field>
            </div>
            {account.type === "savings" && (
              <>
                <Choices legend="What is this money for?" columns={3} value={account.purpose} onChange={(purpose) => set(account.id, { purpose })}
                  options={[{ value: "emergency", title: "Emergencies" }, { value: "other", title: "Something specific" }, { value: "everyday", title: "Bills and spending" }]} />
                {account.purpose === "other" && <Field label="What are you saving it for?"><input value={account.goal ?? ""} maxLength={60} placeholder="Vacation, a car, a house" onChange={(event) => set(account.id, { goal: event.target.value })} /></Field>}
                {account.purpose !== "everyday" && <p className={styles.fine}>We’ll keep this in its own envelope, so it’s never mixed in with money for bills.</p>}
              </>
            )}
          </section>
        ))}
      </div>
      <div className={styles.add} role="group" aria-label="Add another account">
        <span>Any others?</span>
        <button type="button" onClick={() => add("checking")}>+ Checking</button><button type="button" onClick={() => add("savings")}>+ Savings</button><button type="button" onClick={() => add("cash")}>+ Cash</button>
      </div>
      <p className={styles.fine}>Skip retirement accounts and investments. This is about money you can spend. Credit cards are next.</p>
    </>
  );
}

const newCard = (): DraftCard => ({ id: newId(), name: "", owed: "", limit: "", payoff: null, payment: "", dueDay: "" });
export const estimatePayment = (owed: string) => Math.max(25, Math.ceil((parseAmount(owed) ?? 0) * 0.025));
export function CardsStep({ answers, update }: StepProps) {
  const set = (id: string, patch: Partial<DraftCard>) => update({ cards: edit(answers.cards, id, patch) });
  const uses = answers.noCards ? "no" : answers.cards.length ? "yes" : null;
  return (
    <>
      <StepHead title="Do you use" accent="credit cards?" lead="Money you already owe isn’t money you can spend, so we count it from the start." />
      <Choices legend="Do you use any credit cards?" hideLegend columns={2} value={uses} options={[{ value: "yes", title: "Yes" }, { value: "no", title: "No" }]}
        onChange={(value) => update(value === "no" ? { noCards: true } : { noCards: false, cards: answers.cards.length ? answers.cards : [newCard()] })} />
      {uses === "yes" && (
        <>
          <div className={styles.rows}>
            {answers.cards.map((card) => (
              <section key={card.id} className={styles.card} data-check={card.check || undefined} aria-label={card.name || "Credit card"}>
                <div className={styles.cardTop}><h2>{card.name || "Credit card"}</h2><OriginTag origin={card.origin} check={card.check} />
                  {answers.cards.length > 1 && <RemoveRow name={card.name} onClick={() => update({ cards: drop(answers.cards, card.id) })} />}</div>
                <div className={styles.grid}>
                  <Field label="Card name"><input value={card.name} maxLength={60} placeholder="Visa, Target card" onChange={(event) => set(card.id, { name: event.target.value })} /></Field>
                  <Field label="What you owe on it today"><Money value={card.owed} invalid={bad(card.owed)} onChange={(owed) => set(card.id, { owed })} /></Field>
                </div>
                <Choices legend="How do you pay it?" columns={2} value={card.payoff} onChange={(payoff) => set(card.id, { payoff })}
                  options={[{ value: "full", title: "I pay it all off every month" }, { value: "carry", title: "I pay part and still owe some" }]} />
                {card.payoff === "carry" && (
                  <>
                    <div className={styles.grid}>
                      <Field label="Smallest payment due each month" hint={!card.payment.trim() && <button type="button" className={styles.quiet} onClick={() => set(card.id, { payment: String(estimatePayment(card.owed)) })}>Not sure? Use about ${estimatePayment(card.owed)}</button>}>
                        <Money value={card.payment} invalid={bad(card.payment)} onChange={(payment) => set(card.id, { payment })} /></Field>
                      <Field label="Payment due on the"><DaySelect label="Payment due day" value={card.dueDay} onChange={(dueDay) => set(card.id, { dueDay })} /></Field>
                    </div>
                    <Note>We’ll make an envelope for paying this down. While you do, try to buy everyday things with your debit card, so the balance only goes one way.</Note>
                  </>
                )}
                {card.payoff === "full" && <Note>Good. We’ll set aside what you owe today, so that bill is already covered. Keep using the card; just record each purchase in its envelope.</Note>}
                <Field label="Credit limit (optional)"><Money value={card.limit} invalid={bad(card.limit)} onChange={(limit) => set(card.id, { limit })} /></Field>
              </section>
            ))}
          </div>
          <div className={styles.add}><button type="button" data-custom onClick={() => update({ cards: [...answers.cards, newCard()] })}>+ Another card</button></div>
        </>
      )}
    </>
  );
}

export const newIncome = (name = "Paycheck"): DraftIncome => ({ id: newId(), name, amount: "", frequency: "bi-weekly", nextDate: "", varies: false });
export function IncomeStep({ answers, update, today }: StepProps) {
  const set = (id: string, patch: Partial<DraftIncome>) => update({ income: edit(answers.income, id, patch) });
  const total = monthlyIncome(answers.income);
  const biweekly = answers.income.some((row) => row.frequency === "bi-weekly" && parseAmount(row.amount));
  return (
    <>
      <StepHead title="What do you" accent="bring home?" lead="Use the amount that lands in your bank, after taxes. Include regular child support, benefits or side work." />
      <div className={styles.rows}>
        {answers.income.map((income) => (
          <section key={income.id} className={styles.card} data-check={income.check || undefined} aria-label={income.name || "Income"}>
            <div className={styles.cardTop}><h2>{income.name || "Income"}</h2><OriginTag origin={income.origin} check={income.check} />
              {answers.income.length > 1 && <RemoveRow name={income.name} onClick={() => update({ income: drop(answers.income, income.id) })} />}</div>
            <div className={styles.grid}>
              <Field label="What is it?"><input value={income.name} maxLength={60} onChange={(event) => set(income.id, { name: event.target.value })} /></Field>
              <Field label="How often does it come?"><select value={income.frequency} onChange={(event) => set(income.id, { frequency: event.target.value as DraftIncome["frequency"] })}>
                {payFrequencies.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></Field>
              <Field label={income.varies ? "A low but normal amount" : "How much each time?"} hint={income.varies ? "Look at your last few and use one of the smaller ones." : undefined}><Money value={income.amount} invalid={bad(income.amount)} onChange={(amount) => set(income.id, { amount })} /></Field>
              <Field label="Next payday" hint={isDate(income.nextDate) && income.nextDate >= today ? longDate(income.nextDate) : "Tells us what today’s money has to cover."}><input type="date" value={income.nextDate} min={today} max={addDays(today, 370)} onChange={(event) => set(income.id, { nextDate: event.target.value })} /></Field>
            </div>
            <label className={styles.tick}><input type="checkbox" checked={income.varies} onChange={(event) => set(income.id, { varies: event.target.checked })} /><span>The amount changes from one payday to the next</span></label>
          </section>
        ))}
      </div>
      <div className={styles.add}><button type="button" data-custom onClick={() => update({ income: [...answers.income, newIncome(answers.household.adults === 2 && answers.income.length === 1 ? "Partner’s paycheck" : "Other income")] })}>
        + {answers.household.adults === 2 && answers.income.length === 1 ? "My partner’s income" : "Another income"}</button></div>
      {total > 0 && <Note tone="good" title={`We’ll plan with ${whole(total)} a month.`}>
        {biweekly ? "That’s two paychecks. Twice a year you’ll get a third one in a month, and it’ll be extra." : answers.income.some((row) => row.varies) ? "When a better month comes, the extra is yours to put where you need it most." : "Next we’ll decide where it goes."}</Note>}
    </>
  );
}

const Head = ({ kind, columns }: { kind: string; columns: string[] }) => <div className={styles.rowHead} data-kind={kind} aria-hidden>{columns.map((column) => <span key={column}>{column}</span>)}</div>;
export function BillsStep({ answers, update }: StepProps) {
  const set = (id: string, patch: Partial<DraftBill>) => update({ bills: edit(answers.bills, id, patch) });
  const add = (key?: string) => {
    const item = billCatalog.find((row) => row.key === key);
    update({ bills: [...answers.bills, { id: newId(), ...(item ? { key: item.key } : {}), name: item?.name ?? "", amount: "", dueDay: "" }] });
  };
  return (
    <>
      <StepHead title="Which bills come" accent="every month?" lead="Fill in the ones you pay and leave the rest blank. If a bill changes, use a higher month." />
      <div className={styles.rows}>
        <Head kind="bills" columns={["Bill", "Amount", "Due on the"]} />
        {answers.bills.map((bill) => {
          const item = billCatalog.find((row) => row.key === bill.key), guess = item?.typical?.(answers.household);
          return (
            <div key={bill.id} className={styles.row} data-kind="bills" data-check={bill.check || undefined} role="group" aria-label={bill.name || "New bill"}>
              <div className={styles.name}><input aria-label="Bill name" placeholder="Bill name" maxLength={60} value={bill.name} onChange={(event) => set(bill.id, { name: event.target.value })} />
                <span className={styles.meta}><OriginTag origin={bill.origin} check={bill.check} />{item?.hint && !bill.amount && <small>{item.hint}</small>}
                  {!bill.amount.trim() && guess && <button type="button" onClick={() => update({ bills: answers.bills.map((row) => row.id === bill.id ? { ...row, amount: String(guess), origin: "guess" } : row) })}>Not sure? Use ${guess}</button>}</span></div>
              <div className={styles.cell}><span data-label>Amount</span><Money label={`${bill.name || "Bill"} amount`} value={bill.amount} invalid={bad(bill.amount)} onChange={(amount) => set(bill.id, { amount })} /></div>
              <div className={styles.cell}><span data-label>Due on the</span><DaySelect label={`${bill.name || "Bill"} due day`} value={bill.dueDay} onChange={(dueDay) => update({ bills: answers.bills.map((row) => row.id === bill.id ? { ...row, dueDay } : row) })} /></div>
              <RemoveRow name={bill.name} onClick={() => update({ bills: drop(answers.bills, bill.id) })} />
            </div>
          );
        })}
      </div>
      <AddChips label="Add another" options={billCatalog.filter((item) => fitsHome(item, answers.household) && !answers.bills.some((row) => row.key === item.key))} onAdd={add} onCustom={() => add()} />
    </>
  );
}
export function SpendingStep({ answers, update, plan }: StepProps) {
  const set = (id: string, patch: Partial<DraftSpending>) => update({ spending: edit(answers.spending, id, patch) });
  const income = plan.income;
  const add = (key?: string) => {
    const item = spendingCatalog.find((row) => row.key === key);
    update({ spending: [...answers.spending, item ? { id: newId(), key: item.key, name: item.name, amount: String(item.guess(answers.household, income)), origin: "guess" } : { id: newId(), name: "", amount: "" }] });
  };
  return (
    <>
      <StepHead title="And day-to-day" accent="spending?" lead={answers.statementRead ? "These start from your statement, with our guesses filling the gaps." : "We’ve filled in starting guesses for a household like yours. Hardly anyone knows these numbers at first. After a month of using the app, you will."} />
      <div className={styles.rows}>
        <Head kind="spending" columns={["Envelope", "Each month"]} />
        {answers.spending.map((row) => {
          const item = spendingCatalog.find((entry) => entry.key === row.key);
          return (
            <div key={row.id} className={styles.row} data-kind="spending" data-check={row.check || undefined} role="group" aria-label={row.name || "New envelope"}>
              <div className={styles.name}><input aria-label="Envelope name" placeholder="Envelope name" maxLength={60} value={row.name} onChange={(event) => set(row.id, { name: event.target.value })} />
                <span className={styles.meta}><OriginTag origin={row.origin} check={row.check} />{item?.hint && <small>{item.hint}</small>}</span></div>
              <div className={styles.cell}><Money label={`${row.name || "Envelope"} each month`} value={row.amount} invalid={bad(row.amount)} onChange={(amount) => set(row.id, { amount })} /></div>
              <RemoveRow name={row.name} onClick={() => update({ spending: drop(answers.spending, row.id) })} />
            </div>
          );
        })}
      </div>
      <AddChips label="Add another" options={spendingCatalog.filter((item) => fitsHome(item, answers.household) && !answers.spending.some((row) => row.key === item.key))} onAdd={add} onCustom={() => add()} />
    </>
  );
}
export function YearlyStep({ answers, update, today }: StepProps) {
  const set = (id: string, patch: Partial<DraftYearly>) => update({ yearly: edit(answers.yearly, id, patch) });
  const add = (key?: string) => {
    const item = yearlyCatalog.find((row) => row.key === key);
    update({ yearly: [...answers.yearly, item ? yearlyRow(item, answers.household, today) : { id: newId(), name: "", amount: "", every: "year", nextMonth: "" }] });
  };
  const months = monthOptions(today);
  return (
    <>
      <StepHead title="What sneaks up on you" accent="once in a while?" lead="These are the costs that break most budgets. Saving a little each month means the money is there when they come." />
      <div className={styles.rows}>
        <Head kind="yearly" columns={["What for", "Total cost", "How often", "Next due"]} />
        {answers.yearly.map((row) => {
          const item = yearlyCatalog.find((entry) => entry.key === row.key), pace = (parseAmount(row.amount) ?? 0) > 0 ? yearlyPace(row, today) : null;
          return (
            <div key={row.id} className={styles.row} data-kind="yearly" data-check={row.check || undefined} role="group" aria-label={row.name || "New cost"}>
              <div className={styles.name}><input aria-label="Name" placeholder="What is it for?" maxLength={60} value={row.name} onChange={(event) => set(row.id, { name: event.target.value })} />
                <span className={styles.meta}><OriginTag origin={row.origin} check={row.check} />{pace ? <small>${pace.monthly} a month{pace.catchUp && pace.monthly > pace.usual ? " to be ready in time" : ""}</small> : item?.hint && <small>{item.hint}</small>}</span></div>
              <div className={styles.cell}><span data-label>Total cost</span><Money label={`${row.name || "Cost"} total`} value={row.amount} invalid={bad(row.amount)} onChange={(amount) => set(row.id, { amount })} /></div>
              <div className={styles.cell}><span data-label>How often</span><select aria-label={`${row.name || "Cost"} how often`} value={row.every} onChange={(event) => update({ yearly: answers.yearly.map((entry) => entry.id === row.id ? { ...entry, every: event.target.value as DraftYearly["every"] } : entry) })}>
                {everyLabels.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></div>
              <div className={styles.cell}><span data-label>Next due</span><select aria-label={`${row.name || "Cost"} next due`} value={row.nextMonth} onChange={(event) => update({ yearly: answers.yearly.map((entry) => entry.id === row.id ? { ...entry, nextMonth: event.target.value } : entry) })}>
                <option value="">No set date</option>{months.map((month) => <option key={month.value} value={month.value}>{month.label}</option>)}</select></div>
              <RemoveRow name={row.name} onClick={() => update({ yearly: drop(answers.yearly, row.id) })} />
            </div>
          );
        })}
      </div>
      <AddChips label="Add another" options={yearlyCatalog.filter((item) => fitsHome(item, answers.household) && !answers.yearly.some((row) => row.key === item.key) && !(item.key === "car-insurance-yearly" && answers.bills.some((row) => row.key === "car-insurance" && row.amount.trim())))} onAdd={add} onCustom={() => add()} />
    </>
  );
}

export function GapsStep({ answers, update, replace, plan, today }: StepProps) {
  const gaps = findGaps(answers);
  // Rows added here stay on screen for their amount, even though their question is answered.
  const added = answers.gapsDismissed.filter((key) => key.startsWith("+")).map((key) => key.slice(1));
  const rows = [...answers.bills.map((row) => ({ row, list: "bills" as const })), ...answers.spending.map((row) => ({ row, list: "spending" as const })), ...answers.yearly.map((row) => ({ row, list: "yearly" as const }))].filter(({ row }) => added.includes(row.id));
  const setAmount = (list: "bills" | "spending" | "yearly", id: string, amount: string) =>
    update(list === "bills" ? { bills: edit(answers.bills, id, { amount }) } : list === "spending" ? { spending: edit(answers.spending, id, { amount }) } : { yearly: edit(answers.yearly, id, { amount }) });
  return (
    <>
      <StepHead title="Did we" accent="miss anything?" lead="These are the ones people usually remember a month too late." />
      <div className={styles.rows}>
        {rows.map(({ row, list }) => (
          <div key={row.id} className={styles.row} data-kind="spending" role="group" aria-label={row.name}>
            <div className={styles.name}><strong>{row.name}</strong><span className={styles.meta}>{list === "yearly" ? `Total cost, ${everyLabels.find((option) => option.value === (row as DraftYearly).every)?.label.toLowerCase()}` : "Each month"}<OriginTag origin={row.origin} /></span></div>
            <div className={styles.cell}><Money label={`${row.name} amount`} value={row.amount} invalid={bad(row.amount)} onChange={(amount) => setAmount(list, row.id, amount)} /></div>
            <RemoveRow name={row.name} onClick={() => update(list === "bills" ? { bills: drop(answers.bills, row.id) } : list === "spending" ? { spending: drop(answers.spending, row.id) } : { yearly: drop(answers.yearly, row.id) })} />
          </div>
        ))}
        {gaps.map((gap) => (
          <div key={gap.key} className={styles.card} role="group" aria-label={gap.question}>
            <div className={styles.cardTop}><span>{gap.question}</span></div>
            <div style={{ display: "flex", gap: 10 }}>
              <button type="button" className={`${styles.secondary} ${styles.small}`} onClick={() => { const next = addGap(answers, gap, plan.income, today); replace({ ...next.answers, gapsDismissed: [...answers.gapsDismissed, gap.key, `+${next.rowId}`].slice(-40) }); }}>Yes, add it</button>
              <button type="button" className={`${styles.secondary} ${styles.small}`} onClick={() => update({ gapsDismissed: [...answers.gapsDismissed, gap.key].slice(-40) })}>No</button>
            </div>
          </div>
        ))}
        {!gaps.length && <Note tone="good">That’s everything we’d check. Let’s look at your plan.</Note>}
      </div>
    </>
  );
}

/** Reads a pasted category list: one per line, ending in an amount. No AI involved. */
export function readList(text: string, today: string): Pick<SetupAnswers, "bills" | "spending" | "yearly"> & { missed: string[] } {
  const result = { bills: [] as DraftBill[], spending: [] as DraftSpending[], yearly: [] as DraftYearly[], missed: [] as string[] };
  for (const raw of text.split(/\n+/)) {
    const line = raw.trim();
    if (!line) continue;
    const yearly = /(?:\/|per |a |every )\s*(?:yr|year)\b|\byearly\b|\bannual(?:ly)?\b/i.test(line);
    const due = line.match(/(?:due|on)(?: on)?(?: the)? (\d{1,2})(?:st|nd|rd|th)?\b/i)?.[1] ?? "";
    const match = line.replace(/(?:due|on)(?: on)?(?: the)? \d{1,2}(?:st|nd|rd|th)?\b/i, "").match(/^(.*?)[\s:,;|=\t-]*\$?\s*(\d[\d,]*(?:\.\d{1,2})?)(?!.*\d)/);
    const name = match?.[1].replace(/[\s:,;|=\t$-]+$/, "").trim(), amount = match?.[2].replace(/,/g, "");
    if (!name || !amount || parseAmount(amount) === null) { result.missed.push(line.slice(0, 60)); continue; }
    if (yearly) { const item = findCatalog(yearlyCatalog, name); result.yearly.push({ id: newId(), ...(item ? { key: item.key } : {}), name: name.slice(0, 60), amount, every: "year", nextMonth: item?.month ? addMonths(today.slice(0, 7), (item.month - Number(today.slice(5, 7)) + 12) % 12 || 12) : "" }); continue; }
    const bill = findCatalog(billCatalog, name), spending = findCatalog(spendingCatalog, name);
    if (due || (bill && !spending)) result.bills.push({ id: newId(), ...(bill ? { key: bill.key } : {}), name: name.slice(0, 60), amount, dueDay: Number(due) >= 1 && Number(due) <= 31 ? String(Number(due)) : "" });
    else result.spending.push({ id: newId(), ...(spending ? { key: spending.key } : {}), name: name.slice(0, 60), amount });
  }
  return result;
}
export function ListStep({ answers, update, today }: StepProps) {
  const read = readList(answers.story, today), count = read.bills.length + read.spending.length + read.yearly.length;
  return (
    <>
      <StepHead title="Paste your" accent="categories" lead="One per line with a monthly amount. Add “due 15” for bills or “yearly” for once-a-year costs. Copying from a spreadsheet works too." />
      <label className="sr-only" htmlFor="setup-list">Your categories and amounts</label>
      <textarea id="setup-list" style={{ minHeight: 260, fontFamily: "var(--font-geist-mono, monospace)", fontSize: 15 }} value={answers.story} maxLength={3900} placeholder={"Rent 1450 due 1\nElectric 120 due 18\nGroceries 600\nRestaurants 150\nCar insurance 1200 yearly"} onChange={(event) => update({ story: event.target.value })} />
      {count > 0 && <Note tone="good" title={`${count} ${count === 1 ? "envelope" : "envelopes"} read`}>{[...read.bills, ...read.spending, ...read.yearly].slice(0, 12).map((row) => row.name).join(", ")}{count > 12 ? ", and more" : ""}</Note>}
      {read.missed.length > 0 && <Note tone="warn" title="These lines need an amount">{read.missed.slice(0, 5).join(" · ")}</Note>}
    </>
  );
}
