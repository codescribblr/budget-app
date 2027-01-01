import { describe, expect, it } from "vitest";
import { propertyFacts } from "../property-facts";
const entered = {
  bedrooms: 3,
  bathrooms: 2,
  square_footage: 1650,
  property_type: "Single Family" as const,
  current_value: 385000,
};
describe("property facts on file", () => {
  it("lists every fact and points out what differs from the person's own details", () => {
    expect(
      propertyFacts(
        {
          propertyType: "Single Family",
          bedrooms: 3,
          bathrooms: 2.5,
          squareFootage: 1820,
          lotSize: 10890,
          yearBuilt: 1998,
          county: "Travis",
          lastSalePrice: 310000,
          lastSaleDate: "2018-06-01T00:00:00.000Z",
        },
        entered,
      ),
    ).toEqual([
      { label: "Type", value: "Single Family" },
      { label: "Beds", value: "3" },
      { label: "Baths", value: "2.5", note: "You entered 2" },
      { label: "Square feet", value: "1,820", note: "You entered 1,650" },
      { label: "Lot size", value: "10,890 sq ft", note: "0.25 acres" },
      { label: "Year built", value: "1998" },
      { label: "County", value: "Travis" },
      {
        label: "Last sale",
        value: "$310,000.00 · Jun 2018",
        note: "Your value is $75,000.00 higher",
      },
    ]);
  });
  it("leaves out anything missing or unreadable", () => {
    expect(propertyFacts(null, entered)).toEqual([]);
    expect(
      propertyFacts(
        { bedrooms: null, yearBuilt: "unknown", county: "", lastSaleDate: "soon" },
        entered,
      ),
    ).toEqual([]);
  });
});
