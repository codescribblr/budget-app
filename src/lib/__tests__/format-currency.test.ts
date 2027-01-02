import { expect, it } from 'vitest';
import { money } from '../new-look';
import { formatCurrency } from '../utils';

it('keeps the exact USD display for each amount in both interfaces', () => {
  const expected = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  for (const amount of [0, -0, -1.25, 1200000.9, 0.001, 1.995, 0, -9.8]) {
    expect(money(amount)).toBe(expected.format(amount));
    expect(formatCurrency(amount)).toBe(expected.format(amount));
  }
});
