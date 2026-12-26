import { describe, expect, it } from "vitest";
import { dateOrder, parseStatementDate } from "../dates";
import { commaDecimals, parseAmount, parseMoney } from "../money";
import { decodeText } from "../text";

describe("amounts", () => {
  it.each([
    ["1234.56", 1234.56], ["$1,234.56", 1234.56], ["-45.20", -45.2], ["(45.20)", -45.2], ["$(1,045.20)", -1045.2], ["($4.56)", -4.56],
    ["45.20-", -45.2], ["- $12.00", -12], ["+ $50.00", 50], ["-$8.90", -8.9], ["$-8.90", -8.9], ["\u221245.20", -45.2], ["1,234", 1234], ["1,234,567.89", 1234567.89],
    ["1.234,56", 1234.56], ["-12,50", -12.5], ["1 234,56", 1234.56], ["1\u00a0234,56", 1234.56], ["1'234.50", 1234.5], ["USD 12.00", 12], ["12.00 USD", 12], ["€45,20", 45.2],
    ["US$ 9.99", 9.99], ['"7.00"', 7], [".50", 0.5], ["5.", 5], ["12.34*", 12.34], ["0.00", 0],
  ])("reads %s", (text, value) => expect(parseMoney(text)?.value).toBe(value));
  it.each(["", "Total", "11/01/2024", "2024-11-01", "12%", "abc 12", "555-0134", "Check 1234", null, undefined])("does not call %s an amount", (text) => {
    expect(parseMoney(text)).toBeNull();
    expect(parseAmount(text)).toBe(0);
  });
  it.each([["45.20 CR", "in"], ["45.20CR", "in"], ["CR 45.20", "in"], ["45.20 DR", "out"], ["45.20", null]])("notices credit and debit marks in %s", (text, direction) =>
    expect(parseMoney(text)).toEqual({ value: 45.2, direction }));
  it("uses the rest of the column to read 1.234", () => {
    expect(commaDecimals(["12,50", "1.234", "8,00"])).toBe(",");
    expect(parseAmount("1.234", ",")).toBe(1234);
    expect(commaDecimals(["12.50", "1,234", "8.00"])).toBeUndefined();
    expect(parseAmount("1.234")).toBe(1.234);
  });
});

describe("dates", () => {
  it.each([
    ["11/01/2024", "2024-11-01"], ["1/5/24", "2024-01-05"], ["11-01-2024", "2024-11-01"], ["2024-11-01", "2024-11-01"], ["2024/11/01", "2024-11-01"], ["20241101", "2024-11-01"],
    ["2024-11-01T23:30:00Z", "2024-11-01"], ["2024-11-01 08:15:00", "2024-11-01"], ["11/01/2024 11:59 PM", "2024-11-01"], ["Nov 1, 2024", "2024-11-01"], ["November 1, 2024", "2024-11-01"],
    ["1 Nov 2024", "2024-11-01"], ["01-Nov-24", "2024-11-01"], ["Sept 3, 2024", "2024-09-03"], ["Fri, Nov 1, 2024", "2024-11-01"], ["11/ 1'24", "2024-11-01"], ["01.11.2024", "2024-11-01"],
    ["25/12/2024", "2024-12-25"], ["1/1/99", "1999-01-01"], ["20241101120000[0:GMT]", "2024-11-01"], ["20241101000000.000[-5:EST]", "2024-11-01"],
  ])("reads %s", (text, date) => expect(parseStatementDate(text)).toBe(date));
  it.each(["", "Total", "CHECK 1234", "TST* CAFE 12", "02/30/2024", "13/13/2024", "45.20", "Beginning balance as of 11/01/2024", null])("does not call %s a date", (text) => expect(parseStatementDate(text)).toBeNull());
  it("settles day and month order from the whole column", () => {
    expect(dateOrder(["03/04/2024", "25/04/2024"])).toBe("dmy");
    expect(dateOrder(["03/04/2024", "04/25/2024"])).toBe("mdy");
    expect(dateOrder(["03/04/2024"])).toBeUndefined();
    expect(parseStatementDate("03/04/2024", "dmy")).toBe("2024-04-03");
    expect(parseStatementDate("03/04/2024")).toBe("2024-03-04");
  });
});

describe("text encodings", () => {
  const utf16 = (text: string, big = false) => Uint8Array.from([...text].flatMap((letter) => { const code = letter.charCodeAt(0); return big ? [code >> 8, code & 255] : [code & 255, code >> 8]; }));
  it("reads UTF-8 with a byte order mark", () => expect(decodeText(new TextEncoder().encode("\ufeffDate,Café"))).toBe("Date,Café"));
  it("reads older Windows text", () => expect(decodeText(Uint8Array.from([0x43, 0x61, 0x66, 0xe9]))).toBe("Café"));
  it("reads UTF-16 with and without a mark", () => {
    expect(decodeText(Uint8Array.from([0xff, 0xfe, ...utf16("Date\tAmount")]))).toBe("Date\tAmount");
    expect(decodeText(Uint8Array.from([0xfe, 0xff, ...utf16("Date\tAmount", true)]))).toBe("Date\tAmount");
    expect(decodeText(utf16("Date\tAmount"))).toBe("Date\tAmount");
  });
});
