import { addMonths, monthName } from "./schedule";
import type { DraftYearly, EatingOut, Experience, Focus, SetupAnswers, YearlyEvery } from "./types";

type Household = SetupAnswers["household"];
export interface CatalogItem {
  key: string;
  name: string;
  hint?: string;
  /** Words that mean the same thing, so a story or typed list never creates a duplicate row. */
  match: RegExp;
  /** Offered up front for this household; otherwise it is one tap away. */
  start?: (home: Household) => boolean;
}
export interface BillItem extends CatalogItem {
  /** Offered when someone is not sure what they pay. Rent and loans have no sensible guess. */
  typical?: (home: Household) => number;
}
export interface SpendingItem extends CatalogItem {
  guess: (home: Household, income: number) => number;
}
export interface YearlyItem extends CatalogItem {
  every: YearlyEvery;
  guess: (home: Household) => number;
  /** Month number when nearly everyone pays this at the same time of year. */
  month?: number;
}

export const experiences: { value: Experience; title: string; body: string }[] = [
  { value: "new", title: "I’m new to budgeting", body: "We’ll explain each step in plain words." },
  { value: "tracker", title: "I’ve used an app that tracks spending", body: "You know where money went. Now you’ll decide where it goes." },
  { value: "envelopes", title: "I’ve budgeted before", body: "We’ll skip the basics and move quickly." },
];
export const focuses: { value: Focus; title: string }[] = [
  { value: "stretch", title: "Stop running out before payday" },
  { value: "debt", title: "Pay off debt" },
  { value: "save", title: "Save for something" },
  { value: "see", title: "See where my money goes" },
  { value: "together", title: "Get on the same page with my partner" },
];

const tapped = (habit: string) => (home: Household) => home.habits.includes(habit);
/** A month of eating out per adult, by how often it really happens. */
const eatingOut: Record<EatingOut, number> = { rarely: 40, weekly: 100, often: 200, daily: 330 };
export const eatingOutChoices: { value: EatingOut; label: string }[] = [
  { value: "rarely", label: "Rarely" },
  { value: "weekly", label: "About once a week" },
  { value: "often", label: "A few times a week" },
  { value: "daily", label: "Most days" },
];
/** Taps instead of typing: each chip adds one envelope, and an untapped chip is never asked about again. */
export const habitChips: { key: string; label: string; when?: (home: Household) => boolean }[] = [
  { key: "streaming", label: "Streaming or app subscriptions" },
  { key: "car-payment", label: "A car payment", when: (h) => h.car !== false },
  { key: "student-loan", label: "Student loans" },
  { key: "loan", label: "Another loan or payment plan" },
  { key: "childcare", label: "Childcare", when: (h) => h.kids > 0 },
  { key: "kids", label: "Kids’ sports or activities", when: (h) => h.kids > 0 },
  { key: "baby", label: "A baby or toddler", when: (h) => h.kids > 0 },
  { key: "coffee", label: "Coffee runs" },
  { key: "shopping", label: "Online shopping" },
  { key: "gym", label: "Gym or fitness" },
  { key: "hobby", label: "A hobby I spend on" },
  { key: "medicine", label: "Regular medicine or doctor visits" },
  { key: "health", label: "I buy my own health insurance" },
  { key: "giving", label: "Giving to church or charity" },
  { key: "travel", label: "A trip or vacation" },
  { key: "memberships", label: "Amazon Prime, Costco, or similar" },
  { key: "side-work", label: "Side work or my own business" },
];
const habitItem: Record<string, string> = { "side-work": "taxes", travel: "vacation" };
/** Pre-tap chips that a story or statement already answered. */
export function habitsFrom(answers: SetupAnswers) {
  const rows = [...answers.bills, ...answers.spending, ...answers.yearly];
  return habitChips.filter(({ key }) => rows.some((row) => row.key === (habitItem[key] ?? key))).map(({ key }) => key);
}

export const billCatalog: BillItem[] = [
  { key: "rent", name: "Rent", match: /\brent\b(?!er)/i, start: (h) => h.home === "rent" },
  { key: "mortgage", name: "Mortgage", match: /mortgage|house payment/i, start: (h) => h.home === "own" },
  { key: "electric", name: "Electricity", match: /electric|power bill|\bpower\b|light bill/i, typical: (h) => 110 + h.kids * 15, start: (h) => h.home !== "free" },
  { key: "water", name: "Water & trash", match: /water|trash|sewer/i, typical: () => 70, start: (h) => h.home === "own" },
  { key: "heat", name: "Natural gas or heating", match: /natural gas|heating|gas bill|propane/i, typical: () => 70 },
  { key: "utilities", name: "Utilities", match: /utilit/i, typical: () => 220 },
  { key: "internet", name: "Internet", match: /internet|wi-?fi|cable/i, typical: () => 70, start: (h) => h.home !== "free" },
  { key: "phone", name: "Cell phone", match: /phone|mobile|cell/i, typical: (h) => (h.adults === 2 ? 120 : 65), start: () => true },
  { key: "car-insurance", name: "Car insurance", hint: "Pay it every 6 months? Skip it here; it’s on a later step.", match: /(car|auto|vehicle) insurance/i, typical: (h) => (h.adults === 2 ? 220 : 140), start: (h) => h.car === true },
  { key: "car-payment", name: "Car payment", match: /(car|auto|truck|vehicle) (payment|loan|note)/i, start: tapped("car-payment") },
  { key: "streaming", name: "Subscriptions", hint: "Streaming, music, apps", match: /subscription|streaming|netflix|spotify|hulu/i, typical: () => 35, start: tapped("streaming") },
  { key: "childcare", name: "Childcare", match: /child ?care|day ?care|preschool|babysit/i, start: tapped("childcare") },
  { key: "student-loan", name: "Student loan", match: /student loan/i, start: tapped("student-loan") },
  { key: "loan", name: "Loan payment", match: /\bloan\b|payment plan|affirm|klarna|afterpay/i, start: tapped("loan") },
  { key: "health", name: "Health insurance", hint: "Only if it isn’t taken out of your paycheck", match: /health insurance/i, start: tapped("health") },
  { key: "home-insurance", name: "Home or renters insurance", hint: "Only if it isn’t part of your mortgage payment", match: /(home|renters?|homeowners?)('?s)? insurance/i, typical: (h) => (h.home === "own" ? 150 : 18) },
  { key: "life-insurance", name: "Life insurance", match: /life insurance/i },
  { key: "gym", name: "Gym", match: /\bgym\b|fitness/i, typical: () => 35, start: tapped("gym") },
  { key: "hoa", name: "HOA dues", match: /\bhoa\b/i },
  { key: "giving", name: "Giving", hint: "Tithe or regular donations", match: /tith|giving|donat|church/i, start: tapped("giving") },
];

const people = (h: Household) => (h.adults ?? 1) + h.kids;
/** Rounded to easy numbers and kept inside a sensible range. These are guesses, and labelled that way. */
const share = (income: number, percent: number, low: number, high: number) =>
  Math.round(Math.min(high, Math.max(low, income * percent)) / 10) * 10;
export const spendingCatalog: SpendingItem[] = [
  { key: "groceries", name: "Groceries", match: /grocer|food shopping/i, start: () => true,
    guess: (h) => (h.adults === 2 ? 600 : 350) + h.kids * 200 },
  { key: "gas", name: "Gas", match: /^gas$|\bgas(oline)?\b(?! bill)|\bfuel\b/i, start: (h) => h.car !== false, guess: (h) => (h.adults === 2 ? 220 : 130) },
  { key: "transit", name: "Bus, train & rides", match: /transit|\bbus\b|train|subway|uber|lyft/i, start: (h) => h.car === false, guess: () => 90 },
  { key: "eating-out", name: "Eating out", match: /eat(ing)? out|restaurant|dining|takeout|take-out|fast food/i, start: () => true,
    guess: (h, income) => h.eatingOut ? eatingOut[h.eatingOut] * (h.adults ?? 1) + h.kids * 10 : share(income, 0.035, 60, 300) },
  { key: "household", name: "Household supplies", hint: "Cleaning, paper goods, toiletries", match: /household|toiletr|supplies/i, start: () => true,
    guess: (h) => 30 + people(h) * 15 },
  { key: "fun", name: "Fun money", hint: "Yours to spend, no questions asked", match: /\bfun\b|entertainment|spending money/i, start: () => true,
    guess: (h, income) => share(income, 0.025, 40, 250) },
  { key: "clothes", name: "Clothes & shoes", match: /cloth|shoes/i, start: () => true, guess: (h) => 20 + people(h) * 20 },
  { key: "medicine", name: "Medicine & copays", match: /medic|copay|pharmac|prescription|doctor/i, start: tapped("medicine"), guess: (h) => 20 + people(h) * 10 },
  { key: "personal", name: "Haircuts & personal care", match: /hair|personal care|salon|barber|beauty/i, start: () => true, guess: (h) => 20 + people(h) * 10 },
  { key: "kids", name: "Kids’ activities", match: /\bkids?\b|children|activities|sports|lunches/i, start: tapped("kids"), guess: (h) => Math.max(1, h.kids) * 40 },
  { key: "pets", name: "Pet food & care", match: /\bpets?\b|\bdog|\bcat\b|\bvet\b/i, start: (h) => h.pets === true, guess: () => 60 },
  { key: "coffee", name: "Coffee", match: /coffee|starbucks/i, start: tapped("coffee"), guess: () => 40 },
  { key: "baby", name: "Diapers & baby", match: /diaper|baby|formula/i, start: tapped("baby"), guess: () => 90 },
  { key: "hobby", name: "Hobbies", match: /hobb/i, start: tapped("hobby"), guess: () => 50 },
  { key: "shopping", name: "Shopping", hint: "Amazon, Target, and everything else", match: /shopping|amazon(?! prime)/i, start: tapped("shopping"), guess: () => 80 },
];

export const yearlyCatalog: YearlyItem[] = [
  { key: "holidays", name: "Christmas & holidays", match: /christmas|holiday/i, start: () => true, every: "year", month: 12, guess: (h) => 200 + people(h) * 100 },
  { key: "birthdays", name: "Birthdays & gifts", match: /birthday|\bgifts?\b|present/i, start: () => true, every: "year", guess: (h) => 100 + people(h) * 50 },
  { key: "car-repairs", name: "Car repairs & tires", hint: "Not if, but when", match: /car (repair|maintenance)|tires|oil change|auto repair/i, start: (h) => h.car === true, every: "year", guess: (h) => (h.adults === 2 ? 900 : 600) },
  { key: "car-insurance-yearly", name: "Car insurance", hint: "Only if you pay every few months", match: /(car|auto|vehicle) insurance/i, every: "half", guess: () => 700 },
  { key: "registration", name: "Car registration", match: /registration|license plate|inspection|\btags\b/i, start: (h) => h.car === true, every: "year", guess: () => 100 },
  { key: "school", name: "Back to school", match: /back.to.school|school supplies|school clothes/i, start: (h) => h.kids > 0, every: "year", month: 8, guess: (h) => h.kids * 150 },
  { key: "vacation", name: "Vacation & travel", match: /vacation|travel|\btrip\b/i, start: tapped("travel"), every: "year", guess: (h) => people(h) * 300 },
  { key: "dental", name: "Dentist & eye doctor", match: /dent|glasses|contacts|vision|eye doctor/i, every: "year", guess: (h) => people(h) * 100 },
  { key: "home-repairs", name: "Home repairs", match: /home (repair|maintenance)|appliance/i, start: (h) => h.home === "own", every: "year", guess: () => 1200 },
  { key: "property-tax", name: "Property tax", hint: "Only if it isn’t part of your mortgage payment", match: /property tax/i, every: "year", guess: () => 2400 },
  { key: "vet", name: "Vet visits", match: /\bvet\b|veterinar/i, start: (h) => h.pets === true, every: "year", guess: () => 250 },
  { key: "memberships", name: "Yearly memberships", hint: "Amazon Prime, Costco, AAA", match: /membership|amazon prime|costco|annual fee|yearly sub/i, start: tapped("memberships"), every: "year", guess: () => 140 },
  { key: "taxes", name: "Taxes I owe", hint: "For side work or self-employment", match: /tax(es)? (i|we) owe|self.employ|quarterly tax|estimated tax/i, start: tapped("side-work"), every: "quarter", guess: () => 600 },
];
export const everyMonths: Record<YearlyEvery, number> = { year: 12, half: 6, quarter: 3 };
export const everyLabels: { value: YearlyEvery; label: string }[] = [
  { value: "year", label: "Once a year" },
  { value: "half", label: "Every 6 months" },
  { value: "quarter", label: "Every 3 months" },
];

export const findCatalog = <T extends CatalogItem>(catalog: T[], name: string) => catalog.find((item) => item.match.test(name));
/** The next time a given calendar month comes around. This month counts as already underway. */
export function nextMonthNumber(month: number, today: string) {
  return addMonths(today.slice(0, 7), (month - Number(today.slice(5, 7)) + 12) % 12 || 12);
}

let counter = 0;
/** Row IDs only have to be unique inside one person's draft. */
export const newId = () => `r${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Fill a step's suggested rows the first time it opens. Rows from a story are kept and never doubled. */
export function seedStep(answers: SetupAnswers, step: "bills" | "spending" | "yearly", income: number, today: string): SetupAnswers {
  if (answers.seeded.includes(step)) return answers;
  const seeded = [...answers.seeded, step];
  const home = answers.household;
  const has = (rows: { key?: string; name: string }[], item: CatalogItem) =>
    rows.some((row) => row.key === item.key || item.match.test(row.name));
  if (step === "bills") {
    const utilities = answers.bills.some((bill) => /utilit/i.test(bill.name));
    const added = billCatalog
      .filter((item) => item.start?.(home) && !has(answers.bills, item) && !has(answers.yearly, item))
      .filter((item) => !(utilities && ["electric", "water"].includes(item.key)))
      .map((item) => ({ id: newId(), key: item.key, name: item.name, amount: "", dueDay: "", origin: "you" as const }));
    const order = (row: { key?: string; name: string }) => {
      const index = billCatalog.findIndex((item) => item.key === row.key || item.match.test(row.name));
      return index < 0 ? billCatalog.length : index;
    };
    return { ...answers, seeded, bills: [...answers.bills, ...added].sort((a, b) => order(a) - order(b)) };
  }
  if (step === "spending") {
    const added = spendingCatalog
      .filter((item) => item.start?.(home) && !has(answers.spending, item))
      .map((item) => ({ id: newId(), key: item.key, name: item.name, amount: String(item.guess(home, income)), origin: "guess" as const }));
    return { ...answers, seeded, spending: [...answers.spending, ...added] };
  }
  const added = yearlyCatalog
    .filter((item) => item.start?.(home) && !has(answers.yearly, item))
    .map((item) => yearlyRow(item, home, today));
  return { ...answers, seeded, yearly: [...answers.yearly, ...added] };
}
export function yearlyRow(item: YearlyItem, home: Household, today: string): DraftYearly {
  return { id: newId(), key: item.key, name: item.name, amount: String(item.guess(home)), every: item.every,
    nextMonth: item.month ? nextMonthNumber(item.month, today) : "", origin: "guess" };
}

export interface Gap {
  key: string;
  question: string;
  list: "bills" | "spending" | "yearly";
  item: string;
}
/** Everyday things people forget, asked only when nothing they told us already covers it. */
export function findGaps(answers: SetupAnswers): Gap[] {
  const { household: home } = answers;
  // A suggested row left blank has not answered anything yet.
  const names = [...answers.bills, ...answers.spending, ...answers.yearly].filter((row) => row.amount.trim()).map((row) => row.name).join(" | ");
  const covers = (pattern: RegExp) => pattern.test(names);
  const gaps: (Gap | false)[] = [
    home.home === "rent" && !covers(/\brent\b(?!er)/i) && { key: "rent", question: "Do you pay rent?", list: "bills", item: "rent" },
    home.home === "own" && !covers(/mortgage|house payment/i) && { key: "mortgage", question: "Do you have a mortgage payment?", list: "bills", item: "mortgage" },
    home.home !== "free" && !covers(/electric|power|utilit|light bill/i) && { key: "electric", question: "Do you pay for electricity?", list: "bills", item: "electric" },
    !covers(/grocer|food/i) && { key: "groceries", question: "Do you buy groceries?", list: "spending", item: "groceries" },
    home.car === true && !covers(/\bgas(oline)?\b|fuel|charging/i) && { key: "gas", question: "Do you buy gas for your car?", list: "spending", item: "gas" },
    home.car === true && !covers(/(car|auto|vehicle) insurance/i) && { key: "car-insurance", question: "Do you pay for car insurance? Many people pay every six months and forget.", list: "yearly", item: "car-insurance-yearly" },
    home.car === true && !covers(/(car|auto|truck|vehicle) (payment|loan|note)/i) && { key: "car-payment", question: "Do you have a car payment?", list: "bills", item: "car-payment" },
    home.kids > 0 && !covers(/child ?care|day ?care|preschool|babysit/i) && { key: "childcare", question: "Do you pay for childcare?", list: "bills", item: "childcare" },
    home.home === "own" && !covers(/property tax/i) && { key: "property-tax", question: "Do you pay property tax yourself, outside your mortgage payment?", list: "yearly", item: "property-tax" },
    home.home === "own" && !covers(/(home|homeowners?)('?s)? (or renters )?insurance/i) && { key: "home-insurance", question: "Do you pay home insurance yourself, outside your mortgage payment?", list: "bills", item: "home-insurance" },
    !covers(/phone|mobile|cell/i) && { key: "phone", question: "Do you pay a phone bill?", list: "bills", item: "phone" },
    answers.income.some((row) => row.varies) && !covers(/tax/i) && { key: "taxes", question: "Do you have to set money aside for taxes on your income?", list: "yearly", item: "taxes" },
    !covers(/dent|glasses|vision|medic|copay|doctor/i) && { key: "dental", question: "Do you see a dentist or eye doctor?", list: "yearly", item: "dental" },
    !covers(/student loan/i) && { key: "student-loan", question: "Do you have student loans?", list: "bills", item: "student-loan" },
    !covers(/membership|prime|costco/i) && { key: "memberships", question: "Do you pay for any yearly memberships, like Amazon Prime or Costco?", list: "yearly", item: "memberships" },
    !covers(/tith|giving|donat|church/i) && { key: "giving", question: "Do you give to a church or charity regularly?", list: "bills", item: "giving" },
    !covers(/vacation|travel|trip/i) && { key: "vacation", question: "Do you want to save for a trip this year?", list: "yearly", item: "vacation" },
  ];
  const asked = home.habitsAsked ? habitChips.map((chip) => habitItem[chip.key] ?? chip.key) : [];
  return gaps.filter((gap): gap is Gap => !!gap && !answers.gapsDismissed.includes(gap.key) && !asked.includes(gap.key)).slice(0, 6);
}
export function addGap(answers: SetupAnswers, gap: Gap, income: number, today: string): { answers: SetupAnswers; rowId: string } {
  const home = answers.household;
  if (gap.list === "bills") {
    const item = billCatalog.find((row) => row.key === gap.item)!;
    const blank = answers.bills.find((entry) => entry.key === item.key);
    if (blank) return { rowId: blank.id, answers };
    const row = { id: newId(), key: item.key, name: item.name, amount: "", dueDay: "", origin: "you" as const };
    return { rowId: row.id, answers: { ...answers, bills: [...answers.bills, row] } };
  }
  if (gap.list === "spending") {
    const item = spendingCatalog.find((row) => row.key === gap.item)!;
    const row = { id: newId(), key: item.key, name: item.name, amount: String(item.guess(home, income)), origin: "guess" as const };
    return { rowId: row.id, answers: { ...answers, spending: [...answers.spending, row] } };
  }
  const row = yearlyRow(yearlyCatalog.find((entry) => entry.key === gap.item)!, home, today);
  return { rowId: row.id, answers: { ...answers, yearly: [...answers.yearly, row] } };
}
const needs: Record<string, (home: Household) => boolean> = {
  ...Object.fromEntries(["pets", "vet"].map((key) => [key, (h: Household) => h.pets !== false])),
  ...Object.fromEntries(["childcare", "kids", "baby", "school"].map((key) => [key, (h: Household) => h.kids > 0])),
  ...Object.fromEntries(["gas", "car-payment", "car-insurance", "car-insurance-yearly", "car-repairs", "registration"].map((key) => [key, (h: Household) => h.car !== false])),
  ...Object.fromEntries(["mortgage", "hoa", "property-tax", "home-repairs"].map((key) => [key, (h: Household) => h.home !== "rent" && h.home !== "free"])),
  rent: (h) => h.home !== "own",
};
/** Leave out suggestions that cannot apply, such as vet visits for a home without pets. */
export const fitsHome = (item: CatalogItem, home: Household) => needs[item.key]?.(home) ?? true;
/** Friendly month choices for the next two years. */
export function monthOptions(today: string) {
  return Array.from({ length: 24 }, (_, index) => {
    const value = addMonths(today.slice(0, 7), index);
    return { value, label: `${monthName(value)} ${value.slice(0, 4)}` };
  });
}
