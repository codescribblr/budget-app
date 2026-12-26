/**
 * One reader for every amount in an import. Banks write the same number many ways:
 * $1,234.56  (1,234.56)  1,234.56-  - $12.00  45.20 CR  1.234,56  1 234,56  USD 12.00
 */
export interface Money {
  value: number;
  /** Set when the text itself says which way the money went, such as "45.20 CR". */
  direction: "in" | "out" | null;
}
export type DecimalMark = "." | ",";

const currencies = /(?:US|CA|AU|NZ|C|A)?\$|[€£¥₹₩₱₺]|\b(?:USD|CAD|EUR|GBP|AUD|NZD|MXN|CHF|JPY|INR|SEK|NOK|DKK|PLN|BRL|ZAR|SGD|HKD|PHP)\b/gi;

/** Returns null when the text is not an amount, so callers can tell "$0.00" from "Total". */
export function parseMoney(text: string | null | undefined, decimal?: DecimalMark): Money | null {
  if (!text) return null;
  let rest = text.replace(/[\u2212\u2012-\u2015]/g, "-").replace(/[\u00a0\u2007\u2009\u202f]/g, " ").replace(/^["'\s]+|["'\s*]+$/g, "");
  if (!/\d/.test(rest)) return null;
  let direction: Money["direction"] = null;
  rest = rest.replace(/^(CR|DR|DB)\b\.?|\b(CR|DR|DB)\.?$|(?<=\d)\s*(CR|DR|DB)\.?$/i, (match) => { direction = /CR/i.test(match) ? "in" : "out"; return ""; });
  rest = rest.replace(currencies, "").trim();
  let negative = false;
  if (/^[+-]?\s*\(.*\)$/.test(rest)) { negative = true; rest = rest.replace(/[()]/g, ""); }
  rest = rest.trim();
  if (/^-|-$/.test(rest)) negative = true;
  rest = rest.replace(/^[+-]\s*|\s*[+-]$/g, "").replace(/['\s]/g, "");
  if (!/^(?:\d[\d.,]*|[.,]\d+)$/.test(rest)) return null;
  const plain = plainNumber(rest, decimal);
  if (plain === null) return null;
  const value = Number(plain);
  if (!Number.isFinite(value)) return null;
  return { value: negative && value !== 0 ? -value : value, direction };
}

/** Null when the separators make no sense, as in "12..34". Dropping them would turn it into $1,234. */
function plainNumber(text: string, decimal?: DecimalMark): string | null {
  const dot = text.lastIndexOf("."), comma = text.lastIndexOf(",");
  let mark: DecimalMark | null = decimal ?? null;
  if (!mark) {
    if (dot >= 0 && comma >= 0) mark = dot > comma ? "." : ",";
    else if (comma >= 0) mark = text.indexOf(",") === comma && text.length - comma - 1 !== 3 ? "," : ".";
    else mark = text.indexOf(".") === dot ? "." : ",";
  }
  const groups = text.split(mark === "." ? "." : ",")[0].split(mark === "." ? "," : ".").slice(1);
  if (/[.,]{2}/.test(text) || groups.some((group, index) => group.length !== 3 && (group.length !== 2 || index === groups.length - 1))) return null;
  const cleaned = mark === "." ? text.replace(/,/g, "") : text.replace(/\./g, "").replace(/,/g, ".");
  return cleaned.replace(/\.$/, "");
}

/** Signed amount, or zero when the text is not one. */
export const parseAmount = (text: string | null | undefined, decimal?: DecimalMark) => parseMoney(text, decimal)?.value ?? 0;

/**
 * "1.234" is a thousand in one file and a dollar and change in another. The rest of the column
 * says which. Only a comma-decimal column needs an override; everything else reads correctly alone.
 */
export function commaDecimals(values: (string | null | undefined)[]): DecimalMark | undefined {
  let comma = 0, dot = 0;
  for (const value of values) {
    const text = value?.replace(/[^\d.,]/g, "") ?? "";
    if (/,\d{1,2}$/.test(text)) comma++;
    else if (/\.\d{1,2}$/.test(text)) dot++;
  }
  return comma > dot ? "," : undefined;
}
