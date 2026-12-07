import { describe, expect, it } from 'vitest';

import { allocate, formatDollars, settleBet } from '@/lib/bets/payouts';
import { parseStakeToCents } from '@/lib/bets/schemas';

const wager = (name: string, side: 'over' | 'under', dollars: number) => ({ name, side, stakeCents: dollars * 100 });

describe('parseStakeToCents', () => {
  it('stores stakes as whole cents and rejects zero, negatives and extra decimals', () => {
    expect(parseStakeToCents('20')).toBe(2000);
    expect(parseStakeToCents('12.5')).toBe(1250);
    expect(parseStakeToCents('$0.10')).toBe(10);
    for (const bad of ['0', '0.00', '-5', '1.005', 'abc', '', '1e3', '1000000']) expect(parseStakeToCents(bad), bad).toBeNull();
  });
});

describe('allocate', () => {
  it('splits cents in proportion so the parts add up exactly', () => {
    expect(allocate(1000, [1, 1, 1])).toEqual([334, 333, 333]);
    expect(allocate(10, [3, 3, 4])).toEqual([3, 3, 4]);
    expect(allocate(5, [0, 0])).toEqual([0, 0]);
  });
});

describe('settleBet', () => {
  it('pays even money on the matched pot and leaves unmatched stakes with their owners', () => {
    const payments = settleBet([wager('Yuji', 'over', 50), wager('Asha', 'under', 20), wager('Ken', 'under', 10)], 'under');
    expect(payments).toEqual([{ from: 'Yuji', to: 'Asha', amountCents: 2000 }, { from: 'Yuji', to: 'Ken', amountCents: 1000 }]);
  });

  it('splits the losing side across several losers without losing a cent', () => {
    const payments = settleBet([wager('Yuji', 'over', 10), wager('Asha', 'under', 1), wager('Ken', 'under', 1), wager('Mira', 'under', 1)], 'over');
    expect(payments.reduce((sum, payment) => sum + payment.amountCents, 0)).toBe(300);
    expect(payments.every((payment) => payment.to === 'Yuji' && payment.amountCents === 100)).toBe(true);
  });

  it('pays nothing on a push or when one side is empty', () => {
    expect(settleBet([wager('Yuji', 'over', 10), wager('Asha', 'under', 10)], 'push')).toEqual([]);
    expect(settleBet([wager('Yuji', 'over', 10), wager('Asha', 'over', 10)], 'over')).toEqual([]);
    expect(settleBet([wager('Yuji', 'over', 10)], 'under')).toEqual([]);
  });

  it('treats differently typed names as one person and never pays yourself', () => {
    const payments = settleBet([wager('Ken', 'over', 10), wager('ken ', 'under', 10), wager('Asha', 'under', 10)], 'over');
    expect(payments).toEqual([{ from: 'Asha', to: 'Ken', amountCents: 500 }]);
    expect(settleBet([wager('Ken', 'over', 10), wager('KEN', 'under', 10)], 'over')).toEqual([]);
  });
});

describe('formatDollars', () => {
  it('hides cents on whole-dollar amounts', () => {
    expect(formatDollars(2000)).toBe('$20');
    expect(formatDollars(1250)).toBe('$12.50');
  });
});
