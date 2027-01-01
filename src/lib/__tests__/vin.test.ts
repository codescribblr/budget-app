import { describe, expect, it } from "vitest";
import { checkVin } from "../vin";
const today = new Date(2026, 5, 1);
describe("vehicle identification numbers", () => {
  it("cleans up a pasted VIN and reads its model year", () => {
    expect(checkVin(" 5yjsa1e27-hf000337 ", today)).toEqual({
      vin: "5YJSA1E27HF000337",
      year: 2017,
    });
  });
  it("leaves the year out when the code could mean two different years", () => {
    // Year code M with a number in position 7 is a 1991 car or a 2021 motorcycle.
    expect(checkVin("1HGBH41JXMN109186", today)).toEqual({
      vin: "1HGBH41JXMN109186",
      year: undefined,
    });
  });
  it("treats an empty field as no VIN", () => {
    expect(checkVin("  ", today)).toEqual({ vin: null });
  });
  it.each([
    ["1HGBH41JXMN10918", "some are missing"],
    ["1HGBH41JXMN1091866", "18 characters"],
    ["1HGBH41JXMNIO9186", "I, O or Q"],
    ["1HGBH41JXMN10918!", "only letters and numbers"],
    ["123", "too short"],
  ])("stops %s", (value, message) => {
    expect(checkVin(value, today).error).toContain(message);
  });
  it("warns about a likely typo and an old short number without stopping the save", () => {
    const typo = checkVin("5YJSA1E27HF000373", today);
    expect(typo.error).toBeUndefined();
    expect(typo.warning).toContain("typo");
    expect(typo.year).toBeUndefined();
    const old = checkVin("7R02C123456", today);
    expect(old.error).toBeUndefined();
    expect(old.warning).toContain("before 1981");
  });
});
