/** VIN checks that need no outside service. Rules: 49 CFR 565.15. */
const VALUES: Record<string, number> = {
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8,
  J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
  S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
};
const WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
const YEAR_CODES = "ABCDEFGHJKLMNPRSTVWXY123456789";

export const normalizeVin = (value: string) =>
  value.toUpperCase().replace(/[\s.\-–—]/g, "");

function checkDigitMatches(vin: string) {
  const sum = [...vin].reduce(
    (total, c, i) => total + (VALUES[c] ?? Number(c)) * WEIGHTS[i],
    0,
  );
  return vin[8] === (sum % 11 === 10 ? "X" : String(sum % 11));
}

/** Year codes repeat every 30 years. Returns null whenever two years are possible. */
function modelYear(vin: string, today: Date) {
  const code = YEAR_CODES.indexOf(vin[9]);
  if (code < 0) return null;
  const newest = today.getFullYear() + 1;
  const early = 1980 + code;
  const late = early + 30;
  if (/[A-Z]/.test(vin[6])) return late <= newest ? late : null;
  return late > newest ? early : null;
}

export interface VinCheck {
  vin: string | null;
  /** Stops the save. */
  error?: string;
  /** Worth a second look, but still saves. */
  warning?: string;
  year?: number;
}

export function checkVin(value: string, today = new Date()): VinCheck {
  const vin = normalizeVin(value);
  if (!vin) return { vin: null };
  const fail = (error: string) => ({ vin, error });
  if (!/^[A-Z0-9]+$/.test(vin))
    return fail("A VIN has only letters and numbers.");
  if (vin.length > 17)
    return fail(`That’s ${vin.length} characters. A VIN has 17.`);
  if (vin.length < 5) return fail("That’s too short to be a VIN.");
  if (vin.length > 13 && vin.length < 17)
    return fail(`That’s ${vin.length} characters. A VIN has 17, so some are missing.`);
  if (vin.length < 17)
    return {
      vin,
      warning: `That’s ${vin.length} characters. Only vehicles from before 1981 have a VIN shorter than 17.`,
    };
  if (/[IOQ]/.test(vin))
    return fail("A VIN never uses the letters I, O or Q. Check for a 1 or a 0.");
  if (!checkDigitMatches(vin))
    return {
      vin,
      warning:
        "This VIN doesn’t pass its built-in check, which usually means a typo. Some imported vehicles don’t follow that rule, so you can still save it.",
    };
  return { vin, year: modelYear(vin, today) ?? undefined };
}
