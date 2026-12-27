import { extractDisplayName } from "@/lib/merchant-grouping";
import type { PayFrequency } from "@/lib/types";
import { billCatalog, newId, nextMonthNumber, spendingCatalog, yearlyCatalog } from "./catalog";
import { amountText } from "./plan";
import { addDays, daysBetween, isDate, nextDueDate, upcomingPayday } from "./schedule";
import type { SetupAnswers } from "./types";

/**
 * Reads a bank or card statement into suggested envelopes. It runs in the browser on a fixed list
 * of common merchants, so it needs no history, no AI, and nobody else's transactions. Only the
 * totals someone accepts are kept; the statement itself is never saved.
 */
export interface StatementLine {
  date: string;
  description: string;
  amount: number;
  transaction_type: "income" | "expense";
}
type List = "bills" | "spending" | "yearly";
export interface StatementGroup { list: List; key: string; name: string; amount: number; dueDay?: number; places: string[] }
export interface StatementIncome { name: string; amount: number; frequency: PayFrequency; nextDate: string; varies: boolean; sure: boolean }
export interface UnknownPlace { id: string; name: string; monthly: number; times: number; day: number; choice: string | null }
export interface StatementReading {
  from: string;
  to: string;
  days: number;
  count: number;
  income: StatementIncome[];
  groups: StatementGroup[];
  cards: string[];
  unknown: UnknownPlace[];
  /** Share of spending, by dollars, that matched a known merchant. */
  recognised: number;
}

const rule = (list: List, key: string, words: string): [RegExp, List, string] => [new RegExp(`(?:^|[^A-Z])(?:${words})`, "i"), list, key];
/** First match wins, so narrow meanings come before broad ones. */
const merchants: [RegExp, List, string][] = [
  rule("yearly", "memberships", "AMAZON PRIME|PRIME MEMBERSHIP|COSTCO (?:ANNUAL|MEMBERSHIP)|SAMS? ?CLUB MEMBERSHIP|\\bAAA\\b"),
  rule("spending", "eating-out", "UBER ?\\*? ?EATS|DOORDASH|GRUBHUB|POSTMATES"),
  rule("spending", "gas", "COSTCO GAS|SAMS ?(?:CLUB)? FUEL|KROGER FUEL|MURPHY (?:USA|EXPRESS)|WAL-?MART FUEL"),
  rule("bills", "rent", "\\bRENT\\b|APARTMENT|\\bAPTS?\\b|PROPERTY MANAGEMENT|PROPERTY MGMT|BILT|RENTCAFE|APPFOLIO|BUILDIUM|LEASING"),
  rule("bills", "mortgage", "MORTGAGE|\\bMTG\\b|ROCKET MTG|MR COOPER|PENNYMAC|FREEDOM MTG|LOANCARE|NEWREZ|SHELLPOINT|HOME LOAN|FLAGSTAR|PROVIDENT FUND|LAKEVIEW LOAN|GUILD MTG|CARRINGTON|SELECT PORTFOLIO|CENLAR|DOVENMUEHLE"),
  rule("bills", "student-loan", "STUDENT ?L(?:OA)?N|NELNET|MOHELA|AIDVANTAGE|EDFINANCIAL|NAVIENT|DEPT (?:OF )?EDUCATION"),
  rule("bills", "car-payment", "AUTO (?:LOAN|FINANCE|PAY(?:MENT)?\\b)|TOYOTA (?:FINANCIAL|MOTOR CR)|HONDA (?:FINANCIAL|FIN)|FORD (?:MOTOR )?CREDIT|GM FINANCIAL|HYUNDAI MOTOR FIN|KIA (?:MOTORS )?FIN|NISSAN (?:MOTOR|AUTO)|ALLY (?:AUTO|FINANCIAL)|CARMAX AUTO|SANTANDER CONSUMER|WESTLAKE|CARVANA|EXETER FIN"),
  rule("bills", "car-insurance", "GEICO|PROGRESSIVE|STATE FARM|ALLSTATE|LIBERTY MUTUAL|\\bUSAA (?:P&C|INS)|FARMERS INS|NATIONWIDE|ESURANCE|ROOT INS|THE GENERAL|TRAVELERS|ERIE INS|AMICA|AUTO INS"),
  rule("bills", "home-insurance", "LEMONADE|RENTERS INS|HOMEOWNERS INS|ASSURANT"),
  rule("bills", "life-insurance", "LIFE INS|TERM LIFE|PRIMERICA|MUTUAL OF OMAHA|NEW YORK LIFE|NORTHWESTERN MU|BANNER LIFE|HAVEN LIFE|GLOBE LIFE"),
  rule("bills", "phone", "VERIZON|\\bVZW|AT ?& ?T(?! U-?VERSE)|\\bATT\\b|T-?MOBILE|MINT MOBILE|CRICKET|METRO BY|BOOST MOBILE|VISIBLE|GOOGLE ?\\*? ?FI|US CELLULAR|STRAIGHT TALK|TRACFONE|CONSUMER CELLULAR"),
  rule("bills", "internet", "COMCAST|XFINITY|SPECTRUM|COX COMM|CENTURYLINK|LUMEN|FRONTIER|OPTIMUM|GOOGLE FIBER|WINDSTREAM|EARTHLINK|STARLINK|HUGHESNET|MEDIACOM|SPARKLIGHT|U-?VERSE"),
  rule("bills", "electric", "ELECTRIC|DUKE ?ENERGY|\\bPG ?& ?E|PGANDE|CON ?ED|DOMINION|GEORGIA POWER|\\bFPL\\b|FLORIDA POWER|ENTERGY|XCEL|EVERSOURCE|AMEREN|COMED|\\bSCE\\b|SOUTHERN CAL EDISON|SDGE|DTE ENERGY|CONSUMERS ENERGY|ALABAMA POWER|APPALACHIAN POWER|\\bPSE&?G|RELIANT|TXU|POWER (?:CO|&|AND)|\\bENERGY\\b"),
  rule("bills", "heat", "NATURAL GAS|PIEDMONT NAT|ATMOS|NICOR|SPIRE|CENTERPOINT|SOCALGAS|COLUMBIA GAS|WASHINGTON GAS|PROPANE|AMERIGAS"),
  rule("bills", "water", "WATER|SEWER|WASTE MANAGEMENT|\\bWM\\.COM|REPUBLIC SERVICES|TRASH|SANITATION"),
  rule("bills", "utilities", "UTILIT(?:Y|IES)|CITY OF .* (?:UTIL|PAYMENT)"),
  rule("bills", "streaming", "NETFLIX|SPOTIFY|HULU|DISNEY ?(?:PLUS|\\+)|\\bHBO|\\bMAX\\.COM|PARAMOUNT|PEACOCK|YOUTUBE|APPLE ?(?:\\.COM|COM)?/?BILL|ITUNES|APPLE (?:MUSIC|TV)|AUDIBLE|KINDLE UNL|PANDORA|SIRIUS|CRUNCHYROLL|FUBO|SLING|ADOBE|MICROSOFT ?\\*|GOOGLE ?\\*|DROPBOX|ICLOUD|PATREON|NYTIMES|PLAYSTATION|\\bXBOX|NINTENDO|CHATGPT|OPENAI|CLAUDE\\.AI|ANTHROPIC|CANVA"),
  rule("bills", "childcare", "CHILD ?CARE|DAY ?CARE|KINDERCARE|BRIGHT HORIZONS|GODDARD SCHOOL|PRIMROSE|LEARNING CENTER|PRESCHOOL|MONTESSORI"),
  rule("bills", "gym", "PLANET FIT|ANYTIME FIT|\\bYMCA|LA FITNESS|GOLDS GYM|CROSSFIT|ORANGETHEORY|CRUNCH|24 HOUR FIT|LIFE ?TIME|\\bGYM\\b|PELOTON|FITNESS"),
  rule("bills", "health", "BLUE CROSS|\\bBCBS|AETNA|CIGNA|HUMANA|KAISER|UNITED ?HEALTH|HEALTHCARE\\.GOV|OSCAR HEALTH|AMBETTER|MOLINA"),
  rule("bills", "hoa", "\\bHOA\\b|HOMEOWNERS ASSOC"),
  rule("bills", "giving", "CHURCH|TITHE|PUSHPAY|TITHELY|TITHE\\.LY|MINISTR|CATHOLIC|COMPASSION|ST\\.? JUDE|WORLD VISION|RED CROSS|SALVATION ARMY"),
  rule("bills", "loan", "AFFIRM|KLARNA|AFTERPAY|SEZZLE|UPSTART|LENDING ?CLUB|PROSPER|SOFI (?:LOAN|LENDING)|ONEMAIN|BEST EGG|AVANT|PERSONAL LOAN|LOAN (?:PMT|PAYMENT)"),
  rule("yearly", "property-tax", "PROPERTY TAX|COUNTY TAX|TAX COLLECTOR"),
  rule("yearly", "taxes", "\\bIRS\\b|USATAXPYMT|DEPT OF REVENUE|FRANCHISE TAX"),
  rule("yearly", "registration", "\\bDMV\\b|MOTOR VEHICLE|\\bBMV\\b|REGISTRATION"),
  rule("yearly", "car-repairs", "AUTOZONE|O'?REILLY|ADVANCE AUTO|NAPA AUTO|JIFFY LUBE|VALVOLINE|TAKE 5|MIDAS|PEP BOYS|FIRESTONE|DISCOUNT TIRE|\\bTIRES?\\b|GOODYEAR|AUTO (?:REPAIR|SERVICE|CARE|PARTS)|MEINEKE|OIL CHANGE"),
  rule("yearly", "vet", "VETERINAR|ANIMAL HOSP|\\bVET\\b|BANFIELD"),
  rule("yearly", "dental", "DENTAL|DENTIST|ORTHODON|OPTICAL|EYE ?CARE|LENSCRAFTERS|WARBY|VISION (?:CENTER|WORKS)|1-?800 ?CONTACTS"),
  rule("yearly", "vacation", "AIRBNB|VRBO|MARRIOTT|HILTON|HYATT|HOLIDAY INN|HAMPTON INN|BEST WESTERN|EXPEDIA|BOOKING\\.COM|HOTELS?\\b|DELTA AIR|SOUTHWEST|UNITED (?:AIR|\\d)|AMERICAN AIR|SPIRIT AIR|JETBLUE|FRONTIER AIR|CARNIVAL|ROYAL CARIB|HERTZ|ENTERPRISE RENT"),
  rule("spending", "pets", "PETSMART|PETCO|CHEWY|PET SUPPLIES|TRACTOR SUPPLY|ROVER\\.COM"),
  rule("spending", "groceries", "KROGER|ALDI|PUBLIX|SAFEWAY|ALBERTSONS|TRADER JOE|WHOLE ?FOODS|\\bWHOLEFDS|FOOD LION|HARRIS TEETER|INGLES|\\bBI-?LO\\b|LIDL|SPROUTS|H-?E-?B\\b|MEIJER|HY-?VEE|WEGMANS|GIANT (?:EAGLE|FOOD)?|STOP ?& ?SHOP|SHOPRITE|WINCO|FOOD ?4 ?LESS|RALPHS|VONS|FRED MEYER|KING SOOPERS|SMITH'?S|FRYS|JEWEL|PIGGLY|WINN-?DIXIE|SAVE A LOT|GROCERY|SUPERMARKET|FOOD (?:MART|STORE|CITY)|MARKET BASKET|INSTACART|WAL-?MART|\\bWM SUPER|COSTCO|SAMS ?CLUB|BJS WHOLESALE|LOWES FOODS|FARMERS MARKET|HELLOFRESH"),
  rule("spending", "coffee", "STARBUCKS|DUNKIN|DUTCH BROS|PEETS|CARIBOU|TIM HORTONS|SCOOTERS|7 ?BREW|COFFEE|ESPRESSO|\\bCAFE\\b"),
  rule("spending", "gas", "SHELL|EXXON|MOBIL\\b|CHEVRON|TEXACO|\\bBP\\b|CIRCLE ?K|\\bQT\\b|QUIKTRIP|RACETRAC|SPEEDWAY|SUNOCO|MARATHON|VALERO|WAWA|SHEETZ|CASEYS|LOVES? (?:TRAVEL|#)|PILOT|FLYING J|CITGO|PHILLIPS 66|CONOCO|\\bARCO\\b|7-?ELEVEN|SPINX|\\bGULF\\b|KWIK TRIP|KUM & GO|BUC-?EE|FUEL|\\bGAS STATION|CHARGEPOINT|ELECTRIFY AM|TESLA SUPER"),
  rule("spending", "transit", "UBER|LYFT|TRANSIT|\\bMTA\\b|METRO ?CARD|\\bBART\\b|\\bCTA\\b|AMTRAK|PARKING|PARKMOBILE"),
  rule("spending", "eating-out", "MCDONALD|TACO BELL|WENDY'?S|BURGER|CHICK-?FIL|CHIPOTLE|SUBWAY|PIZZA|DOMINO|PAPA JOHN|LITTLE CAESAR|SONIC|ARBY|\\bKFC\\b|POPEYES|ZAXBY|BOJANGLES|COOK ?OUT|PANERA|PANDA EXPRESS|FIVE GUYS|WHATABURGER|IN-?N-?OUT|CULVER|CRACKER BARREL|WAFFLE HOUSE|\\bIHOP|DENNY|APPLEBEE|CHILI'?S|OLIVE GARDEN|TEXAS ROADHOUSE|OUTBACK|LONGHORN|RED LOBSTER|BUFFALO WILD|JERSEY MIKE|JIMMY JOHN|FIREHOUSE|DAIRY QUEEN|CULVERS|RESTAURANT|GRILL|\\bBBQ|BAR-?B|SUSHI|MEXICAN|TAQUERIA|TACOS|THAI|CHINESE|HIBACHI|RAMEN|DINER|KITCHEN|STEAK|WINGS|DELI\\b|BAKERY|ICE CREAM|CREAMERY|SMOOTHIE|\\bTST\\b|BREWERY|BREWING|\\bPUB\\b|TAVERN|BISTRO|CANTINA|CATERING|DONUT"),
  rule("spending", "medicine", "CVS|WALGREENS|RITE AID|PHARMACY|MEDICAL|HOSPITAL|CLINIC|URGENT CARE|HEALTH SYSTEM|LABCORP|QUEST DIAG|PHYSICIANS|PEDIATRIC|DERMATOL|FAMILY PRACTICE|COUNSELING|THERAPY|\\bDR\\b"),
  rule("spending", "personal", "GREAT CLIPS|SUPERCUTS|SPORT CLIPS|SALON|BARBER|\\bNAILS?\\b|\\bSPA\\b|ULTA|SEPHORA|SALLY BEAUTY|HAIR"),
  rule("spending", "clothes", "OLD NAVY|\\bGAP\\b|T\\.?J\\.? ?MAXX|MARSHALLS|ROSS (?:STORE|DRESS)|BURLINGTON|KOHL|MACY|NORDSTROM|\\bH ?& ?M\\b|ZARA|NIKE|ADIDAS|FOOT LOCKER|\\bDSW\\b|SHOE|CARTER'?S|CHILDREN'?S PLACE|GOODWILL|PLATO'?S|AMERICAN EAGLE|SHEIN|LULULEMON|CLOTHING|BOUTIQUE|JCPENNEY"),
  rule("spending", "household", "DOLLAR (?:TREE|GENERAL)|DOLLARTREE|FAMILY DOLLAR|BED BATH|HOME ?GOODS|IKEA|FIVE BELOW|BIG LOTS|BATH & BODY"),
  rule("yearly", "home-repairs", "HOME ?DEPOT|LOWE'?S|ACE HARDWARE|MENARDS|HARDWARE|PLUMB|HVAC|ROOFING|PEST CONTROL|ORKIN|TERMINIX"),
  rule("spending", "kids", "\\bDANCE|GYMNASTICS|LITTLE LEAGUE|SOCCER|SCHOOL|CHUCK E|SKATE|TRAMPOLINE|SWIM|SCOUTS|KARATE|MARTIAL ARTS"),
  rule("spending", "fun", "\\bAMC\\b|REGAL|CINEMA|THEATRE|THEATER|TICKETMASTER|STUBHUB|BOWL|GOLF|STEAM ?(?:GAMES|PURCHASE)|FANDANGO|MUSEUM|\\bZOO\\b|TOPGOLF|DAVE & BUSTER|\\bLIQUOR|WINE|ARCADE|EVENTBRITE"),
  rule("spending", "shopping", "AMAZON|\\bAMZN|TARGET|\\bEBAY|ETSY|WALMART\\.COM|BEST ?BUY|TEMU|ALIEXPRESS|HOBBY LOBBY|MICHAELS|JOANN|BARNES & NOBLE|SHOPIFY|PAYPAL"),
];
/** What a common company sells, from the bank's text. Null for everyone else. */
export function knownPlace(description: string) {
  const found = merchants.find(([pattern]) => pattern.test(description));
  return found ? { list: found[1], key: found[2] } : null;
}
const cardIssuers = /(CHASE|CITI|AMEX|AMERICAN EXPRESS|DISCOVER|CAPITAL ONE|BARCLAYS?|SYNCHRONY|\bSYF\b|BANK OF AMERICA|\bBOFA\b|WELLS FARGO|U\.?S\.? BANK|APPLE CARD|CREDIT ONE|COMENITY|MERRICK|TARGET CARD|BREAD)/i;
export const cardPayment = /CREDIT ?C(?:AR|R)D|CARD ?(?:ONLINE|AUTO|PAYMENT|PYMT|PMT|SRVC)|\bCRD\b|\bE-?PAY\b|\bSYF PAYMN?T|CARDMEMBER SERV|(?:CHASE|CITI|AMEX|DISCOVER|CAPITAL ONE|BARCLAY|AMERICAN EXPRESS|APPLE CARD|SYNCHRONY).*(?:PAYMENT|PYMT|PMT|AUTOPAY|PAYMNT)|PAYMENT.*THANK YOU/i;
export const ownMoney = /TRANSFER (?:TO|FROM)|ONLINE TRANSFER|\bXFER\b|\bTFR\b|TO SAVINGS|FROM SAVINGS|WEALTHFRONT|VANGUARD|FIDELITY|SCHWAB|ROBINHOOD|ACORNS|COINBASE|BETTERMENT|E\*?TRADE|BROKERAGE/i;
export const payroll = /PAYROLL|DIR(?:ECT)? ?DEP|SALARY|\bPAY ?CHECK|\bWAGES?\b|\bADP\b|GUSTO|PAYCHEX|PAYLOCITY|PAYCOM|\bUKG\b|INTUIT.*PAY|\bSSA\b|SOC SEC|PENSION|\bVA BENEF|UNEMPLOY/i;
export const notIncome = /REFUND|RETURN|REVERSAL|INTEREST|CASH ?BACK|REWARD|CREDIT ADJ|DISPUTE/i;
const personal = /ZELLE|VENMO|CASH ?APP|PAYPAL (?:INST|TRANSFER)|CHECK #?\d*|\bATM\b|WITHDRAWAL/i;

/** Banks disagree about which sign means spending. Purchases and card payments on the income side mean this file is reversed. */
function fixDirection(lines: StatementLine[]) {
  let asSpending = 0, asIncome = 0;
  for (const line of lines) {
    const text = line.description.toUpperCase(), spending = line.transaction_type === "expense";
    if (notIncome.test(text) || /THANK YOU/.test(text)) continue;
    if (payroll.test(text)) { if (spending) asIncome += 3; else asSpending += 3; }
    else if (cardPayment.test(text) || merchants.some(([pattern]) => pattern.test(text))) { if (spending) asSpending++; else asIncome++; }
  }
  return asIncome > asSpending ? lines.map((line) => ({ ...line, transaction_type: line.transaction_type === "income" ? "expense" as const : "income" as const })) : lines;
}

export const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor((sorted.length - 1) / 2)]; };
const round = (value: number) => Math.round(value * 100) / 100;
const dayOf = (date: string) => Number(date.slice(8, 10));

/** Keep people's names and check numbers readable, and shorten long bank wording. */
function placeName(description: string) {
  const text = description.replace(/\b[A-Z0-9]*\d{5,}[A-Z0-9]*\b/gi, " ").replace(/\s+/g, " ").trim();
  const plain = (/[a-z]/.test(text) ? text : text.toLowerCase().replace(/(^|[\s-])[a-z]/g, (letter) => letter.toUpperCase())).slice(0, 40).trim();
  if (personal.test(text)) return plain;
  const short = extractDisplayName(text).slice(0, 40);
  return short.length > 2 ? short : plain;
}
function payFrequency(dates: string[]): { frequency: PayFrequency; sure: boolean } {
  const gaps = dates.slice(1).map((date, index) => daysBetween(dates[index], date)).filter((gap) => gap > 2);
  if (!gaps.length) return { frequency: "monthly", sure: false };
  const gap = median(gaps);
  if (gap <= 9) return { frequency: "weekly", sure: gaps.length >= 2 };
  if (gap <= 18) {
    // The 4th and the 18th are often exactly 14 days apart, but over a few months the average drifts past 15.
    const close = gaps.filter((value) => value <= 20), average = close.reduce((sum, value) => sum + value, 0) / close.length;
    return { frequency: average <= 14.6 ? "bi-weekly" : "semi-monthly", sure: gaps.length >= 2 };
  }
  return { frequency: "monthly", sure: gaps.length >= 1 && gap <= 33 };
}

/** Twice-a-month pay keeps its own two days, like the 1st and 15th. A payday that fell on a weekend is outvoted by the others. */
function twiceMonthly(dates: string[], today: string): string | null {
  const months = new Map<string, number[]>();
  for (const date of dates) months.set(date.slice(0, 7), [...months.get(date.slice(0, 7)) ?? [], Number(date.slice(8))]);
  const pairs = [...months.values()].filter((days) => days.length === 2).map((days) => [...days].sort((a, b) => a - b));
  if (!pairs.length) return null;
  const days = [0, 1].map((at) => { const day = Math.round(median(pairs.map((pair) => pair[at]))); return day >= 28 ? 31 : day; });
  return days.map((day) => nextDueDate(day, addDays(today, 1))).sort()[0];
}
/** Turn repeated deposits into paychecks. A single deposit counts only when something says it is pay. */
export function findPay(deposits: { name: string; lines: Pick<StatementLine, "date" | "amount">[]; sure: boolean }[], today: string): StatementIncome[] {
  return deposits.filter((entry) => entry.sure || entry.lines.length >= 2).map((entry) => {
    const amounts = entry.lines.map((line) => line.amount), dates = [...new Set(entry.lines.map((line) => line.date))];
    const { frequency, sure } = payFrequency(dates);
    const varies = Math.max(...amounts) > Math.min(...amounts) * 1.15;
    return { name: entry.name, amount: round(varies ? Math.min(...amounts) : median(amounts)), frequency, varies,
      nextDate: sure ? (frequency === "semi-monthly" ? twiceMonthly(dates, today) : null) ?? upcomingPayday(dates[dates.length - 1], frequency, today) ?? "" : "", sure };
  }).filter((entry) => entry.amount >= 50).sort((a, b) => b.amount - a.amount).slice(0, 4);
}

export function readStatement(input: StatementLine[], today: string): StatementReading | null {
  const lines = fixDirection(input.filter((line) => isDate(line.date) && line.date <= today && Number.isFinite(line.amount) && line.amount > 0))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (lines.length < 3) return null;
  const from = lines[0].date, to = lines[lines.length - 1].date;
  // Statements for January and June say nothing about the months between them, so those are not averaged in.
  const missing = lines.slice(1).reduce((sum, line, index) => { const gap = daysBetween(lines[index].date, line.date); return gap > 35 ? sum + gap - 1 : sum; }, 0);
  const days = daysBetween(from, to) + 1 - missing;
  // A partial month is never stretched into a full one; that would invent spending.
  const months = Math.max(1, days / (365 / 12));
  const cycles = Math.max(1, Math.round(months));
  const groups = new Map<string, { list: List; key: string; lines: StatementLine[]; places: Map<string, number> }>();
  const deposits = new Map<string, { name: string; lines: StatementLine[]; payroll: boolean }>();
  const unknown = new Map<string, StatementLine[]>();
  const cards = new Set<string>();
  let known = 0, spent = 0;

  for (const line of lines) {
    const text = line.description.toUpperCase();
    if (line.transaction_type === "income") {
      if (ownMoney.test(text) || notIncome.test(text) || cardPayment.test(text) || (personal.test(text) && !payroll.test(text))) continue;
      const name = placeName(line.description), id = name.toLowerCase().split(" ").slice(0, 2).join(" ");
      const entry = deposits.get(id) ?? { name, lines: [] as StatementLine[], payroll: false };
      entry.lines.push(line); entry.payroll ||= payroll.test(text);
      deposits.set(id, entry);
      continue;
    }
    if (cardPayment.test(text)) { const issuer = text.match(cardIssuers)?.[1]; if (issuer) cards.add(cardName(issuer)); continue; }
    if (ownMoney.test(text)) continue;
    spent += line.amount;
    const match = merchants.find(([pattern]) => pattern.test(text));
    const name = placeName(line.description);
    if (!match) { unknown.set(name, [...(unknown.get(name) ?? []), line]); continue; }
    known += line.amount;
    const [, list, key] = match, id = `${list}:${key}`;
    const entry = groups.get(id) ?? { list, key, lines: [] as StatementLine[], places: new Map<string, number>() };
    entry.lines.push(line); entry.places.set(name, (entry.places.get(name) ?? 0) + line.amount);
    groups.set(id, entry);
  }

  const result: StatementGroup[] = [...groups.values()].map(({ list, key, lines: found, places }) => {
    const total = found.reduce((sum, line) => sum + line.amount, 0);
    const names = [...places.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name).slice(0, 3);
    const label = (list === "bills" ? billCatalog : list === "spending" ? spendingCatalog : yearlyCatalog).find((item) => item.key === key)?.name ?? names[0];
    // One insurance charge in a long statement is a six-month premium, not a monthly bill.
    if (key === "car-insurance" && found.length === 1 && days >= 80)
      return { list: "yearly", key: "car-insurance-yearly", name: "Car insurance", amount: Math.ceil(total), places: names };
    if (list === "yearly") return { list, key, name: label, amount: Math.ceil(total * Math.max(1, key === "memberships" || key === "registration" || key === "property-tax" ? 1 : 12 / Math.max(12, months))), places: names };
    if (list === "bills") {
      const main = [...places.entries()].sort((a, b) => b[1] - a[1])[0][0];
      return { list, key, name: label, amount: found.length <= cycles && places.size === 1 ? round(median(found.map((line) => line.amount))) : Math.ceil(total / cycles),
        dueDay: median(found.filter((line) => placeName(line.description) === main).map((line) => dayOf(line.date))), places: names };
    }
    return { list, key, name: label, amount: Math.max(5, Math.ceil(total / months / 5) * 5), places: names };
  });
  const order = (group: StatementGroup) => ["bills", "spending", "yearly"].indexOf(group.list) * 1e7 - group.amount;
  result.sort((a, b) => order(a) - order(b));

  const income = findPay([...deposits.values()].map((entry) => ({ ...entry, sure: entry.payroll, name: entry.payroll ? "Paycheck" : entry.name })), today);

  const places = [...unknown.entries()].map(([name, found], index) => {
    const total = found.reduce((sum, line) => sum + line.amount, 0);
    return { id: `u${index}`, name, monthly: Math.ceil(total / months), times: found.length, day: median(found.map((line) => dayOf(line.date))), choice: null };
  }).sort((a, b) => b.monthly - a.monthly);
  return { from, to, days, count: lines.length, income, groups: result, cards: [...cards], unknown: places.filter((place) => place.monthly >= 25).slice(0, 6),
    recognised: spent > 0 ? known / spent : 0 };
}
function cardName(issuer: string) {
  const text = issuer.toUpperCase();
  const known: Record<string, string> = { CITI: "Citi", AMEX: "American Express", "AMERICAN EXPRESS": "American Express", SYF: "Synchrony", BOFA: "Bank of America", "APPLE CARD": "Apple", "TARGET CARD": "Target" };
  const name = known[text] ?? text.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
  return `${name} card`;
}

/** Homes someone can give a place setup did not recognise. */
export const placeChoices = [
  ...["rent", "mortgage", "childcare", "car-payment", "loan", "giving"].map((key) => ({ value: `bills:${key}`, label: billCatalog.find((item) => item.key === key)!.name })),
  ...["groceries", "eating-out", "gas", "shopping", "fun", "kids", "medicine", "personal"].map((key) => ({ value: `spending:${key}`, label: spendingCatalog.find((item) => item.key === key)!.name })),
  { value: "skip", label: "Leave it out" },
];

/** Put accepted totals into the form. Anything already typed or said in words stays as it is. */
/** A balance some files carry with them, such as a QuickBooks download. */
export interface StatementAccount { label: string; kind: "bank" | "card"; savings: boolean; balance: number; date: string | null }
/** An older balance would be wrong today, so it is not worth filling in. */
const isCurrent = (date: string | null, today: string) => !!date && isDate(date) && Math.abs(daysBetween(date, today)) <= 3;
function mergeBalances(answers: SetupAnswers, found: StatementAccount[], today: string) {
  const accounts = [...answers.accounts], cards = [...answers.cards], same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  for (const item of found) {
    if (!isCurrent(item.date, today)) continue;
    const name = item.label.slice(0, 60);
    if (item.kind === "card") {
      const owed = amountText(Math.max(0, item.balance)), at = cards.findIndex((card) => same(card.name, name) || (!card.name.trim() && !card.owed.trim()));
      if (at < 0) cards.push({ id: newId(), name, owed, limit: "", payoff: null, payment: "", dueDay: "", origin: "statement" });
      else if (!cards[at].owed.trim() || cards[at].origin === "statement") cards[at] = { ...cards[at], name, owed, origin: "statement" };
      continue;
    }
    const type = item.savings ? "savings" as const : "checking" as const, balance = amountText(item.balance);
    const at = accounts.findIndex((account) => same(account.name, name) || (account.type === type && !account.balance.trim()));
    if (at < 0) accounts.push({ id: newId(), name, type, balance, purpose: item.savings ? "emergency" : "everyday", origin: "statement" });
    else if (!accounts[at].balance.trim() || accounts[at].origin === "statement") accounts[at] = { ...accounts[at], name, balance, origin: "statement" };
  }
  return { accounts, cards };
}
export function mergeStatement(answers: SetupAnswers, reading: StatementReading, places: UnknownPlace[], today: string, balances: StatementAccount[] = []): SetupAnswers {
  const kept = <T extends { origin?: string }>(list: T[]) => list.filter((row) => row.origin !== "statement");
  const origin = "statement" as const;
  const groups = reading.groups.map((group) => ({ ...group }));
  for (const place of places) {
    if (!place.choice || place.choice === "skip") continue;
    const [list, key] = place.choice.split(":") as [List, string];
    const existing = groups.find((group) => group.key === key);
    if (existing) { existing.amount += place.monthly; continue; }
    const catalog = list === "bills" ? billCatalog : spendingCatalog;
    groups.push({ list, key, name: catalog.find((item) => item.key === key)!.name, amount: place.monthly, dueDay: list === "bills" ? place.day : undefined, places: [place.name] });
  }
  const bills = kept(answers.bills), spending = kept(answers.spending), yearly = kept(answers.yearly), income = kept(answers.income), cards = kept(answers.cards);
  const open = (rows: { key?: string; amount: string }[], key: string) => !rows.some((row) => row.key === key && row.amount.trim());
  const without = <T extends { key?: string; amount: string }>(rows: T[], list: List) => rows.filter((row) => row.amount.trim() || !groups.some((group) => group.list === list && group.key === row.key));
  const next: SetupAnswers = {
    ...answers, statementRead: true, household: { ...answers.household },
    bills: [...without(bills, "bills"), ...groups.filter((group) => group.list === "bills" && open(bills, group.key))
      .map((group) => ({ id: newId(), key: group.key, name: group.name, amount: amountText(group.amount), dueDay: group.dueDay ? String(group.dueDay) : "", origin }))],
    spending: [...without(spending, "spending"), ...groups.filter((group) => group.list === "spending" && open(spending, group.key))
      .map((group) => ({ id: newId(), key: group.key, name: group.name, amount: amountText(group.amount), origin }))],
    yearly: [...without(yearly, "yearly"), ...groups.filter((group) => group.list === "yearly" && open(yearly, group.key)).map((group) => {
      const item = yearlyCatalog.find((entry) => entry.key === group.key)!;
      return { id: newId(), key: group.key, name: group.name, amount: amountText(group.amount), every: item.every, nextMonth: item.month ? nextMonthNumber(item.month, today) : "", origin };
    })],
    income: income.some((row) => row.amount.trim()) ? income : reading.income.map((row) => ({
      id: newId(), name: row.name, amount: amountText(row.amount), frequency: row.frequency, nextDate: row.nextDate, varies: row.varies, origin, ...(row.sure ? {} : { check: true }),
    })),
    cards: [...cards, ...reading.cards.filter((name) => !cards.some((card) => card.name.toLowerCase().includes(name.split(" ")[0].toLowerCase())))
      .map((name) => ({ id: newId(), name, owed: "", limit: "", payoff: null, payment: "", dueDay: "", origin }))],
  };
  Object.assign(next, mergeBalances(next, balances, today));
  if (next.cards.length) next.noCards = false;
  const has = (...keys: string[]) => groups.some((group) => keys.includes(group.key));
  const home = next.household;
  if (home.home === null && has("mortgage")) home.home = "own";
  else if (home.home === null && has("rent")) home.home = "rent";
  if (home.car === null && has("gas", "car-insurance", "car-insurance-yearly", "car-payment", "car-repairs")) home.car = true;
  if (home.pets === null && has("pets", "vet")) home.pets = true;
  return next;
}
/** A sentence for the review screen, so nobody mistakes a short file for a full month. */
export const statementRange = (reading: StatementReading) => reading.days < 25 ? "short" : reading.days > 45 ? "long" : "month";
