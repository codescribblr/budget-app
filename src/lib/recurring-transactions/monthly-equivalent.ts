/** What a repeating amount averages out to in one month. */
export function toMonthlyEquivalent(amount: number, frequency: string, interval: number) {
  const safeInterval = interval > 0 ? interval : 1;
  switch (frequency) {
    case 'daily':
      return (amount * 30) / safeInterval;
    case 'weekly':
      return (amount * (52 / 12)) / safeInterval;
    case 'biweekly':
      return (amount * (26 / 12)) / safeInterval;
    case 'monthly':
      return amount / safeInterval;
    case 'bimonthly':
      return (amount * (6 / 12)) / safeInterval;
    case 'quarterly':
      return (amount * (4 / 12)) / safeInterval;
    case 'yearly':
      return amount / (12 * safeInterval);
    default:
      return amount;
  }
}
