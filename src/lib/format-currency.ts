// Reuse only the fixed US dollar formatting rules. Every amount is formatted anew.
let dollars: Intl.NumberFormat | undefined;

export function formatCurrency(amount: number): string {
  dollars ??= new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  return dollars.format(amount);
}
