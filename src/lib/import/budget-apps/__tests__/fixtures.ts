import { deflateRawSync } from "node:zlib";

/** Invented households. Nothing here comes from anyone's real budget. */
export const today = "2026-09-20";
const cell = (value: string | number) => /[",\n\t]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value);
export const csv = (rows: (string | number)[][], mark = ",") => rows.map((row) => row.map(cell).join(mark)).join("\r\n");
export const file = (name: string, body: string | Uint8Array, day = today) => new File([body as BlobPart], name, { lastModified: new Date(`${day}T12:00:00`).getTime() });

function crc32(bytes: Uint8Array) {
  let crc = ~0;
  for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
  return ~crc >>> 0;
}
export function zip(entries: Record<string, string>) {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const raw = Buffer.from(text), body = deflateRawSync(raw), label = Buffer.from(name), local = Buffer.alloc(30), record = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8); local.writeUInt32LE(crc32(raw), 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(label.length, 26);
    record.writeUInt32LE(0x02014b50, 0); record.writeUInt16LE(20, 4); record.writeUInt16LE(20, 6); record.writeUInt16LE(8, 10); record.writeUInt32LE(crc32(raw), 16); record.writeUInt32LE(body.length, 20); record.writeUInt32LE(raw.length, 24); record.writeUInt16LE(label.length, 28); record.writeUInt32LE(offset, 42);
    parts.push(local, label, body); central.push(record, label);
    offset += local.length + label.length + body.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22), count = Object.keys(entries).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, directory, end]));
}

export const months = ["2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
const short = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const us = (date: string) => `${date.slice(5, 7)}/${date.slice(8)}/${date.slice(0, 4)}`;
export interface Entry { date: string; payee: string; group: string; category: string; amount: number; account?: string; memo?: string; flag?: string }
/** A year of ordinary life: negative is spent. */
export function household(): Entry[] {
  const rows: Entry[] = [], add = (date: string, payee: string, group: string, category: string, amount: number, more: Partial<Entry> = {}) => { if (date <= today) rows.push({ date, payee, group, category, amount, ...more }); };
  months.forEach((month, index) => {
    add(`${month}-01`, "Oak Street Apartments", "Bills", "🏠 Rent", -1450);
    add(`${month}-09`, "City Power", "Bills", "Electric", -(108 + index % 4 * 6));
    add(`${month}-14`, "Streamly", "Bills", "Netflix", -15.49, { account: "Rewards Visa" });
    add(`${month}-18`, "Tunebox", "Bills", "Spotify", -11.99, { account: "Rewards Visa" });
    for (const [week, day] of ["03", "10", "17", "24"].entries()) add(`${month}-${day}`, "Corner Market", "Everyday", "Groceries", -(118 + week * 4 + index), { account: "Rewards Visa" });
    for (const day of ["06", "20"]) add(`${month}-${day}`, "Gas Depot", "Everyday", "Fuel", -41, { account: "Rewards Visa" });
    for (const day of ["05", "12", "19"]) add(`${month}-${day}`, "Taco Place", "Everyday", "Restaurants", -32, { account: "Rewards Visa" });
    add(`${month}-08`, "Bean Bar", "Everyday", "Takeout", -22, { account: "Rewards Visa" });
    add(`${month}-04`, "Acme Payroll", "Inflow", "Ready to Assign", 2100);
    add(`${month}-18`, "Acme Payroll", "Inflow", "Ready to Assign", 2100);
  });
  add("2025-12-12", "Toy Barn", "True Expenses", "Christmas", -410);
  add("2025-12-18", "Gift Shop", "True Expenses", "Christmas", -230);
  add("2025-11-07", "Shield Auto", "True Expenses", "Auto insurance", -612);
  add("2026-05-07", "Shield Auto", "True Expenses", "Auto insurance", -630);
  add("2025-10-15", "Ski Rentals", "Fun", "Ski trips", -20);
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

const registerHeader = ["Account", "Flag", "Date", "Payee", "Category Group/Category", "Category Group", "Category", "Memo", "Outflow", "Inflow", "Cleared"];
const money = (value: number) => `$${value.toFixed(2)}`;
export const registerRow = (row: Entry, date = us) => [row.account ?? "Everyday Checking", row.flag ?? "", date(row.date), row.payee, row.category ? `${row.group}: ${row.category}` : "", row.group, row.category, row.memo ?? "", money(Math.max(0, -row.amount)), money(Math.max(0, row.amount)), "Cleared"];
export const ynabRegister = (extra: Entry[] = []) => csv([registerHeader,
  ...[{ date: "2025-10-01", payee: "Starting Balance", group: "Inflow", category: "Ready to Assign", amount: 3000 }, { date: "2025-10-01", payee: "Starting Balance", group: "", category: "", amount: -200, account: "Rewards Visa" }, { date: "2025-10-01", payee: "Starting Balance", group: "Inflow", category: "Ready to Assign", amount: 4000, account: "Rainy Day Savings" },
    ...household(), ...months.slice(0, 11).flatMap((month): Entry[] => [{ date: `${month}-28`, payee: "Transfer : Rewards Visa", group: "", category: "", amount: -700 }, { date: `${month}-28`, payee: "Transfer : Everyday Checking", group: "", category: "", amount: 700, account: "Rewards Visa" }]), ...extra].map((row) => registerRow(row))]);
const planned: [string, string, number, number][] = [["Bills", "🏠 Rent", 1450, 0], ["Bills", "Electric", 120, 12], ["Bills", "Netflix", 16, 0], ["Bills", "Spotify", 12, 0], ["Everyday", "Groceries", 400, 85], ["Everyday", "Fuel", 85, 44], ["Everyday", "Restaurants", 60, -36], ["Everyday", "Takeout", 25, 3],
  ["True Expenses", "Christmas", 50, 450], ["True Expenses", "Auto insurance", 105, 420], ["Fun", "Ski trips", 0, 0], ["Fun", "Pottery", 0, 0], ["Savings Goals", "Emergency fund", 100, 4000], ["Savings Goals", "New laptop", 40, 360], ["Credit Card Payments", "Rewards Visa", 0, 800]];
export const ynabPlan = () => csv([["Month", "Category Group/Category", "Category Group", "Category", "Assigned", "Activity", "Available"],
  ...months.flatMap((month) => planned.map(([group, name, amount, available]) => [`${short[+month.slice(5) - 1]} ${month.slice(0, 4)}`, `${group}: ${name}`, group, name, money(amount), money(0), available < 0 ? `-$${-available}.00` : money(available)]))]);
export const ynabZip = (extra: Entry[] = []) => file("YNAB Export - Home as of 2026-09-20.zip", zip({ "Home as of 2026-09-20 1200 - Register.csv": `\uFEFF${ynabRegister(extra)}`, "Home as of 2026-09-20 1200 - Plan.csv": `\uFEFF${ynabPlan()}` }));
