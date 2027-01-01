/**
 * The tax and Social Security rules the retirement estimate uses. docs/RETIREMENT.md lists the sources.
 * Check the 2027 figures every January.
 */
export const RULES_YEAR = 2027;

/** IRS Publication 590-B (2025), Appendix B, Table III (Uniform Lifetime), from age 72. The last one covers 120 and over. */
const LIFETIME = [
  27.4, 26.5, 25.5, 24.6, 23.7, 22.9, 22.0, 21.1, 20.2, 19.4, 18.5, 17.7, 16.8, 16.0, 15.2, 14.4, 13.7, 12.9, 12.2, 11.5, 10.8, 10.1, 9.5, 8.9,
  8.4, 7.8, 7.3, 6.8, 6.4, 6.0, 5.6, 5.2, 4.9, 4.6, 4.3, 4.1, 3.9, 3.7, 3.5, 3.4, 3.3, 3.1, 3.0, 2.9, 2.8, 2.7, 2.5, 2.3, 2.0,
];

/** When withdrawals from pre-tax accounts become required. 26 CFR 1.401(a)(9)-2(b)(2); 1959 follows the 2024 proposed rule. */
export const requiredWithdrawalAge = (birthYear: number) => (birthYear >= 1960 ? 75 : birthYear >= 1951 ? 73 : 72);

/** What has to come out this year. `balance` is the value at the end of last year, and `age` the age reached this year. */
export function requiredWithdrawal(balance: number, age: number, birthYear: number) {
  if (balance <= 0 || age < requiredWithdrawalAge(birthYear)) return 0;
  return balance / LIFETIME[Math.min(age, 120) - 72];
}

/** IRS Topic 558: an extra 10% on pre-tax money taken out before 59½. The year somebody turns 60 is the first that's surely clear of it. */
export const EARLY_WITHDRAWAL_TAX = 10;
export const earlyWithdrawal = (age: number) => age < 60;

/** The most of a Social Security benefit that federal tax can count. */
export const TAXABLE_SOCIAL_SECURITY = 0.85;

/** Full retirement age in months. 20 CFR 404.409. */
export function fullRetirementMonths(birthYear: number) {
  if (birthYear >= 1960) return 67 * 12;
  if (birthYear >= 1955) return 66 * 12 + (birthYear - 1954) * 2;
  if (birthYear >= 1943) return 66 * 12;
  return birthYear >= 1938 ? 65 * 12 + (birthYear - 1937) * 2 : 65 * 12;
}

export const EARLIEST_CLAIM = 62;
export const LATEST_CLAIM = 70;

/** The share of the full benefit somebody gets by starting at this age. 20 CFR 404.410 (early) and 404.313 (late). */
export function claimingShare(birthYear: number, age: number) {
  const months = Math.min(Math.max(age, EARLIEST_CLAIM), LATEST_CLAIM) * 12 - fullRetirementMonths(birthYear);
  if (months >= 0) return 1 + (months * 2) / 300;
  const early = -months;
  return 1 - (Math.min(early, 36) * 5) / 900 - (Math.max(0, early - 36) * 5) / 1200;
}

/** Federal Register, 91 FR 67380 (October 26, 2026), for 2027. */
const MOST_PAY_COUNTED = 192_300;
const BENDS = [1_340, 8_077] as const;

/**
 * A rough yearly benefit at full retirement age, in today's dollars. Social Security averages the best 35 years of pay,
 * so this takes today's pay as typical, starting at 22. Fewer than 35 years bring the average down.
 */
export function estimateSocialSecurity(yearlyPay: number, stopWorkingAge: number) {
  const years = Math.min(35, Math.max(0, stopWorkingAge - 22));
  const monthly = Math.floor((Math.min(Math.max(0, yearlyPay), MOST_PAY_COUNTED) / 12) * (years / 35));
  const benefit = 0.9 * Math.min(monthly, BENDS[0]) + 0.32 * Math.max(0, Math.min(monthly, BENDS[1]) - BENDS[0]) + 0.15 * Math.max(0, monthly - BENDS[1]);
  return (Math.floor(benefit * 10 + 1e-9) / 10) * 12;
}

/** 2026 Trustees Report: what the retirement fund could pay after it runs short at the end of 2032, if nothing changes. */
export const REDUCED_SOCIAL_SECURITY = { share: 78, from: 2033 } as const;
