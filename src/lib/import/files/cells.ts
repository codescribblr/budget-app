import { isoDate } from "./dates";

export interface Sheet { name: string; rows: string[][] }

/** Excel stores a date as a count of days. Read as text it would be 45597. */
export function serialDate(serial: number, from1904 = false): string | null {
  const days = Math.floor(serial) + (from1904 ? 1462 : 0);
  if (days < 1 || days > 80_000) return null;
  const date = new Date(Date.UTC(1899, 11, 30) + days * 86_400_000);
  return isoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}
/** Formats 14–22 and their neighbors are Excel's built-in dates; custom ones spell out d, m or y. */
export function isDateFormat(id: number, code?: string) {
  if (code === undefined) return (id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58);
  const plain = code.replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g, "").split(";")[0].toLowerCase();
  return /[dy]/.test(plain) || /m{3,}/.test(plain);
}
/** 0.1 + 0.2 style noise would change an amount's text, and with it the duplicate check. */
export const numberText = (value: number) => Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
