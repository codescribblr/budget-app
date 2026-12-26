import { describe, expect, it } from "vitest";
import { readOldBudget } from "../read";
import { monthIn, openOldBudget } from "../tables";
import { csv, file, household, us, ynabRegister, ynabZip, zip } from "./fixtures";

const open = async (...files: File[]) => { const opened = await openOldBudget(files); expect(opened).not.toBeNull(); return readOldBudget(opened!); };
const spent = (rows: { direction: string; amount: number; kind: string }[]) => Math.round(rows.filter((row) => row.kind === "spend").reduce((sum, row) => sum + (row.direction === "out" ? row.amount : -row.amount), 0) * 100) / 100;
const truth = household(), truthSpent = Math.round(-truth.filter((row) => row.group !== "Inflow").reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
const names = (budget: Awaited<ReturnType<typeof open>>, role: string) => [...budget.categories.values()].filter((item) => item.role === role).map((item) => item.name);

describe("YNAB", () => {
  it("reads both files from its zip and keeps every purchase", async () => {
    const budget = await open(ynabZip());
    expect(budget.app).toBe("ynab");
    expect(spent(budget.transactions)).toBe(truthSpent);
    expect(budget.transactions.filter((row) => row.kind === "income")).toHaveLength(truth.filter((row) => row.group === "Inflow").length);
    expect(budget.transactions.filter((row) => row.kind === "transfer")).toHaveLength(22);
    expect(budget.issues.filter((issue) => issue.kind === "left")).toHaveLength(3);
    expect(budget.plan.length).toBeGreaterThan(100);
    expect(names(budget, "transfer")).toEqual(["Rewards Visa"]);
    expect(names(budget, "income")).toEqual(["Ready to Assign"]);
  });
  it("works out balances from the starting ones", async () => {
    const budget = await open(ynabZip()), by = Object.fromEntries(budget.accounts.map((row) => [row.name, row]));
    const checking = 3000 + truth.filter((row) => !row.account).reduce((sum, row) => sum + row.amount, 0) - 7700;
    expect(by["Everyday Checking"]).toMatchObject({ type: "checking", balance: Math.round(checking * 100) / 100, closed: false });
    expect(by["Rainy Day Savings"]).toMatchObject({ type: "savings", balance: 4000, closed: false });
    expect(by["Rewards Visa"].type).toBe("card");
    expect(by["Rewards Visa"].balance).toBeGreaterThan(0);
  });
  it("joins a split purchase, and keeps a refund inside one apart", async () => {
    const part = (memo: string, category: string, amount: number, payee = "Big Store", date = "2026-08-02") => ({ date, payee, group: "Everyday", category, amount, memo });
    const budget = await open(ynabZip([part("Split (1/2) food", "Groceries", -40), part("Split (2/2) bags", "Household", -12.5), part("Split (1/2)", "Groceries", -30, "Mixed Store", "2026-08-03"), part("Split (2/2) returned", "Household", 10, "Mixed Store", "2026-08-03")]));
    const joined = budget.transactions.filter((row) => row.payee === "Big Store");
    expect(joined).toHaveLength(1);
    expect(joined[0]).toMatchObject({ amount: 52.5, direction: "out", memo: "food; bags" });
    expect(joined[0].parts.map((item) => item.amount)).toEqual([40, 12.5]);
    expect(budget.transactions.filter((row) => row.payee === "Mixed Store").map((row) => [row.direction, row.amount])).toEqual([["out", 30], ["in", 10]]);
  });
  it("gives the same row the same identity in a later export, and twins different ones", async () => {
    const twin = { date: "2026-08-09", payee: "Vending", group: "Everyday", category: "Restaurants", amount: -2 };
    const a = await open(ynabZip([twin, twin])), b = await open(ynabZip([twin, twin, { ...twin, date: "2026-08-10" }]));
    expect(new Set(a.transactions.map((row) => row.hash)).size).toBe(a.transactions.length);
    const later = new Set(b.transactions.map((row) => row.hash));
    expect(a.transactions.every((row) => later.has(row.hash))).toBe(true);
    expect(b.transactions.filter((row) => !a.transactions.some((old) => old.hash === row.hash))).toHaveLength(1);
  });
  it("reads tab files with comma decimals and day-first dates", async () => {
    const header = ["Account", "Flag", "Date", "Payee", "Category Group/Category", "Category Group", "Category", "Memo", "Outflow", "Inflow", "Cleared"];
    const rows = [["Konto", "", "25/08/2026", "Bäcker", "Alltag: Essen", "Alltag", "Essen", "", "1.234,50€", "0,00€", "Cleared"], ["Konto", "", "02/09/2026", "Markt", "Alltag: Essen", "Alltag", "Essen", "", "12,30€", "0,00€", "Cleared"]];
    const budget = await open(file("Register.tsv", csv([header, ...rows], "\t")));
    expect(budget.transactions.map((row) => [row.date, row.amount, row.direction])).toEqual([["2026-08-25", 1234.5, "out"], ["2026-09-02", 12.3, "out"]]);
  });
  it("lists rows it cannot read instead of dropping them", async () => {
    const [header, ...lines] = ynabRegister().split("\r\n");
    lines[10] = lines[10].replace(/\d\d\/\d\d\/\d{4}/, "sometime"); lines[12] = lines[12].replace(/\$[\d.]+,\$/, "abc,$");
    const budget = await open(file("Home - Register.csv", [header, ...lines].join("\n")));
    expect(budget.issues.filter((issue) => issue.kind === "fix").length).toBe(2);
    const good = await open(file("Home - Register.csv", ynabRegister()));
    expect(budget.transactions).toHaveLength(good.transactions.length - 2);
  });
  it("reads the older desktop version", async () => {
    const budget = await open(file("My Budget-Register.csv", csv([["Account", "Flag", "Check Number", "Date", "Payee", "Category", "Master Category", "Sub Category", "Memo", "Outflow", "Inflow", "Cleared", "Running Balance"], ["Checking", "", "", "08/02/2026", "Store", "Everyday Expenses:Groceries", "Everyday Expenses", "Groceries", "", "$20.00", "$0.00", "C", "$80.00"], ["Checking", "", "", "08/01/2026", "Work", "Income:Available next month", "Income", "Available next month", "", "$0.00", "$100.00", "C", "$100.00"]])));
    expect(budget.app).toBe("ynab");
    expect(names(budget, "spend")).toEqual(["Groceries"]);
    expect(names(budget, "income")).toEqual(["Available next month"]);
  });
});

describe("other apps", () => {
  const bank = (row: { amount: number }) => row.amount.toFixed(2), flipped = (row: { amount: number }) => (-row.amount).toFixed(2);
  const income = (row: { group: string; category: string }) => row.group === "Inflow" ? "Paychecks" : row.category;
  const cases: [string, string, () => File][] = [
    ["monarch", "transactions.csv", () => file("a.csv", csv([["Date", "Merchant", "Category", "Account", "Original Statement", "Notes", "Amount", "Tags"], ...truth.map((row) => [row.date, row.payee, income(row), row.account ?? "Checking (...1234)", row.payee.toUpperCase(), "", bank(row), ""])]))],
    ["copilot", "transactions.csv", () => file("a.csv", csv([["date", "name", "amount", "status", "category", "parent category", "excluded", "tags", "type", "account", "account mask", "note", "recurring"], ...truth.map((row) => [row.date, row.payee, flipped(row), "posted", income(row), row.group === "Inflow" ? "" : row.group, "false", "", row.amount > 0 ? "income" : "regular", row.account ?? "Checking", "1234", "", ""])]))],
    ["rocket", "transactions.csv", () => file("a.csv", csv([["Date", "Original Date", "Account Type", "Account Name", "Account Number", "Institution Name", "Name", "Custom Name", "Amount", "Description", "Category", "Note", "Ignored From", "Tax Deductible"], ...truth.map((row) => [row.date, row.date, row.account ? "Credit Card" : "Cash", row.account ?? "Checking", "1234", "Any Bank", row.payee.toUpperCase(), row.payee, flipped(row), row.payee.toUpperCase(), row.group === "Inflow" ? "Income" : row.category, "", "", ""])]))],
    ["simplifi", "transactions.csv", () => file("a.csv", csv([["Date", "Account", "Status", "Payee", "Category", "Tags", "Notes", "Amount"], ...truth.map((row) => [us(row.date), row.account ?? "Checking", "CLEARED", row.payee, income(row), "", "", bank(row)])]))],
    ["mint", "transactions.csv", () => file("a.csv", csv([["Date", "Description", "Original Description", "Amount", "Transaction Type", "Category", "Account Name", "Labels", "Notes"], ...truth.map((row) => [us(row.date), row.payee, row.payee.toUpperCase(), Math.abs(row.amount).toFixed(2), row.amount < 0 ? "debit" : "credit", income(row), row.account ?? "Checking", "", ""])]))],
    ["goodbudget", "history.csv", () => file("a.csv", csv([["Date", "Envelope", "Account", "Name", "Notes", "Amount", "Status", "Details"], ...truth.map((row) => [us(row.date), row.group === "Inflow" ? "[Available]" : row.category, row.account ?? "My Account", row.payee, "", bank(row), "", ""])]))],
    ["empower", "transactions.csv", () => file("a.csv", csv([["Date", "Account", "Description", "Category", "Tags", "Amount"], ...truth.map((row) => [row.date, row.account ?? "Checking - Ending in 1234", row.payee, income(row), "", bank(row)])]))],
    ["actual", "All accounts.csv", () => file("a.csv", csv([["Account", "Date", "Payee", "Notes", "Category", "Amount", "Split_Amount", "Cleared"], ...truth.map((row) => [row.account ?? "Checking", row.date, row.payee, "", row.group === "Inflow" ? "Income" : row.category, bank(row), "0", "Cleared"])]))],
    ["other", "ledger.csv", () => file("a.csv", csv([["Txn Ref", "Posted Date", "Title", "Budget Item", "Transaction Amount"], ...truth.map((row, index) => [index, row.date, row.payee, income(row), bank(row)])]))],
  ];
  it.each(cases)("reads %s", async (app, _name, make) => {
    const budget = await open(make());
    expect(budget.app).toBe(app);
    expect(spent(budget.transactions)).toBe(truthSpent);
    expect(budget.transactions).toHaveLength(truth.length);
    expect(budget.transactions.filter((row) => row.kind === "income" && row.direction === "in")).toHaveLength(truth.filter((row) => row.group === "Inflow").length);
    expect(budget.issues.filter((issue) => issue.kind !== "check")).toEqual([]);
  });
  it("trusts the rows over the app's usual sign", async () => {
    const make = cases.find(([app]) => app === "copilot")![2], text = await make().text(), [header, ...rows] = text.split("\r\n");
    const turned = rows.map((row) => { const cells = row.split(","); cells[2] = String(-Number(cells[2])); return cells.join(","); });
    const budget = await open(file("a.csv", [header, ...turned].join("\n")));
    expect(spent(budget.transactions)).toBe(truthSpent);
  });
  it("puts EveryDollar's monthly files together", async () => {
    const plan = (amount: number) => csv([["Group", "Item", "Planned", "Spent", "Remaining"], ["Housing", "Rent", "$1,450.00", "$1,450.00", "$0.00"], ["Food", "Groceries", `$${amount}.00`, "$480.00", "$20.00"], ["Income", "Paycheck 1", "$2,100.00", "$2,100.00", "$0.00"]]);
    const tracked = (month: string) => csv([["Group", "Item", "Type", "Date", "Merchant", "Amount", "Note"], ["Housing", "Rent", "Expense", `${month}/01/2026`, "Oak Street", "$1,450.00", ""], ["Food", "Groceries", "Expense", `${month}/03/2026`, "Market", "$480.00", "party"], ["Income", "Paycheck 1", "Income", `${month}/04/2026`, "Acme", "$2,100.00", ""]]);
    const budget = await open(file("EveryDollar-Budget-July-2026.csv", plan(450)), file("EveryDollar-Budget-August-2026.csv", plan(500)), file("EveryDollar-Transactions-July-2026.csv", tracked("07")), file("EveryDollar-Transactions-August-2026.csv", tracked("08")));
    expect(budget.app).toBe("everydollar");
    expect(budget.transactions.map((row) => [row.kind, row.direction])).toEqual([["spend", "out"], ["spend", "out"], ["income", "in"], ["spend", "out"], ["spend", "out"], ["income", "in"]]);
    expect(budget.plan.filter((line) => line.category === "food|groceries").map((line) => [line.month, line.planned])).toEqual([["2026-07", 450], ["2026-08", 500]]);
    expect(budget.accounts).toEqual([]);
  });
  it("divides Goodbudget's split purchases and skips envelope fills", async () => {
    const budget = await open(file("history.csv", csv([["Date", "Envelope", "Account", "Name", "Notes", "Amount", "Status", "Details"], ["09/01/2026", "", "My Account", "Big Store", "", "-52.50", "", "Groceries|-40.00||Household|-12.50"], ["09/02/2026", "Groceries", "My Account", "Market", "", "-9.00", "", ""], ["09/01/2026", "", "", "Fill Envelopes", "", "0.00", "", "Groceries|400.00||Gas|100.00"]])));
    expect(budget.transactions.find((row) => row.payee === "Big Store")!.parts.map((part) => part.amount)).toEqual([40, 12.5]);
    expect(budget.transactions).toHaveLength(2);
    expect(budget.issues).toHaveLength(1);
  });
  it("knows Goodbudget pay by its details, not its empty envelope", async () => {
    const header = ["Date", "Envelope", "Account", "Name", "Notes", "Check #", "Amount", "Status", "Details"];
    const budget = await open(file("history.csv", csv([header,
      ["09/01/2026", "", "Checking", "Acme Payroll", "", "", "2,000.00", "CLR", "[Available]|2,000.00"],
      ["09/15/2026", "", "Checking", "Acme Payroll", "", "", "1,800.00", "CLR", "Home: Rent|1,400.00||Living: Groceries|400.00"],
      ["09/02/2026", "Home: Rent", "Checking", "Oak Street", "", "", "-1,400.00", "CLR", ""],
      ["09/03/2026", "Living: Groceries", "[none]", "Corner Market", "", "", "-90.00", "", ""],
      ["09/04/2026", "", "Checking", "Corner Market", "", "", "12.00", "CLR", "Living: Groceries|12.00"],
      ["09/01/2026", "", "[none]", "September Budget", "", "", "500.00", "", "Living: Groceries|400.00||Home: Rent|100.00"]])));
    expect(budget.warnings).toEqual([]);
    expect(budget.transactions.filter((row) => row.payee === "Acme Payroll").map((row) => [row.kind, row.direction, row.amount])).toEqual([["income", "in", 2000], ["income", "in", 1800]]);
    // Money back for one envelope is still a refund.
    expect(budget.transactions.find((row) => row.amount === 12)).toMatchObject({ kind: "spend", direction: "in", parts: [{ category: "|living: groceries", amount: 12 }] });
    expect(budget.accounts.map((row) => row.name)).toEqual(["Checking"]);
    expect(budget.transactions).toHaveLength(5);
    expect(budget.issues.map((row) => row.message)).toEqual(["Money moved between envelopes, not a transaction"]);
  });
  it("reads Quicken's file with its categories", async () => {
    const budget = await open(file("quicken.qif", "!Account\nNJoint Checking\nTBank\n^\n!Type:Bank\nD8/1/2026\nT-60.00\nPFuel Stop\nLAuto:Fuel\n^\nD8/2/2026\nT-500.00\nPMove\nL[Savings]\n^\nD8/3/2026\nT1,800.00\nPAcme\nLSalary\n^\n"));
    expect(budget.app).toBe("quicken");
    expect(budget.transactions.map((row) => row.kind)).toEqual(["spend", "transfer", "income"]);
    expect(budget.categories.get("auto|fuel")).toMatchObject({ group: "Auto", name: "Fuel" });
  });
  it("reads a plain list of categories and amounts", async () => {
    const budget = await open(file("my budget.csv", "Category,Amount\nRent,1450\nGroceries,500\nTotal,1950\n"));
    expect(budget.transactions).toEqual([]);
    expect(budget.plan.map((line) => line.planned)).toEqual([1450, 500]);
  });
  it("leaves pending and loan-value rows out, and says so", async () => {
    const budget = await open(file("a.csv", csv([["Date", "Merchant", "Category", "Account", "Original Statement", "Notes", "Amount", "Tags", "Status"], ["2026-09-01", "Market", "Groceries", "Checking", "", "", "-20", "", "Pending"], ["2026-09-01", "Market", "Groceries", "Checking", "", "", "-21", "party, kids", "Posted"]])));
    expect(budget.transactions).toHaveLength(1);
    expect(budget.transactions[0].tags).toEqual(["party", "kids"]);
    expect(budget.issues.map((issue) => issue.message)).toEqual(["Still pending in Monarch"]);
  });
});

describe("files that are not a budget", () => {
  it("explains Actual's backup, an empty file and a web page", async () => {
    await expect(openOldBudget([file("backup.zip", zip({ "db.sqlite": "x", "metadata.json": "{}" }))])).rejects.toThrow("All accounts");
    await expect(openOldBudget([file("a.csv", "")])).rejects.toThrow("empty");
    await expect(openOldBudget([file("a.csv", "<!doctype html><p>Sign in</p>")])).rejects.toThrow("can’t read");
    expect(await openOldBudget([file("a.csv", "hello there\nnothing here\n")])).toBeNull();
  });
  it("uses the good file and names the other", async () => {
    const budget = await open(ynabZip(), file("notes.csv", "one,two\n1,2\n"));
    expect(budget.warnings[0]).toContain("notes.csv");
  });
});
it("reads months however they are written", () => {
  expect(["Sep 2026", "September-2026", "2026-09", "09/2026", "budget_2026_9.csv", "2026 Sep", "nothing"].map(monthIn)).toEqual(["2026-09", "2026-09", "2026-09", "2026-09", "2026-09", "2026-09", null]);
});
