import { describe, expect, it } from "vitest";
import { readList } from "../list";

const today = "2026-06-10";
describe("a pasted list of categories", () => {
  it("sorts lines into bills, spending and once-in-a-while costs", () => {
    const list = readList("Rent 1,450 due 1\nGroceries: $600\nGifts 500 yearly\nQuarterly taxes 650\nWater 80 every 3 months\nPet insurance 40 due on the 9th", today);
    expect(list.bills.map((row) => [row.name, row.amount, row.dueDay])).toEqual([["Rent", "1450", "1"], ["Pet insurance", "40", "9"]]);
    expect(list.spending.map((row) => [row.name, row.amount])).toEqual([["Groceries", "600"]]);
    expect(list.yearly.map((row) => [row.name, row.amount, row.every])).toEqual([["Gifts", "500", "year"], ["Quarterly taxes", "650", "quarter"], ["Water", "80", "quarter"]]);
  });
  it("reads spreadsheet rows and reports lines without an amount", () => {
    const list = readList("Electric\t120.50\nFun money\t$75\nHousehold", today);
    expect(list.bills[0]).toMatchObject({ name: "Electric", amount: "120.50" });
    expect(list.spending[0]).toMatchObject({ name: "Fun money", amount: "75" });
    expect(list.missed).toEqual(["Household"]);
  });
});
