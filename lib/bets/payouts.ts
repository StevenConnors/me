import type { BetResult, BetSide } from '@/lib/bets/schemas';

type PayoutWager = { name: string; side: BetSide; stakeCents: number };
export type Payment = { from: string; to: string; amountCents: number };

/** "Ken", "ken" and "Ken " are the same person; the first spelling is the one shown. */
export const personKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

export function sideTotal(wagers: readonly PayoutWager[], side: BetSide): number {
  return wagers.reduce((sum, wager) => sum + (wager.side === side ? wager.stakeCents : 0), 0);
}

/** Splits `amount` cents in proportion to `weights` so the parts add up exactly; leftover cents go to the largest remainders, earliest first. */
export function allocate(amount: number, weights: readonly number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total === 0) return weights.map(() => 0);
  const parts = weights.map((weight) => Math.floor((amount * weight) / total));
  const order = weights
    .map((weight, index) => ({ index, remainder: (amount * weight) % total }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  let left = amount - parts.reduce((sum, part) => sum + part, 0);
  for (const { index } of order) {
    if (left === 0) break;
    parts[index] += 1;
    left -= 1;
  }
  return parts;
}

/**
 * Even money: the smaller side's total is the matched pot. Each loser pays their
 * share of it and each winner receives theirs; unmatched stakes stay with their owners.
 */
export function settleBet(wagers: readonly PayoutWager[], result: BetResult): Payment[] {
  if (result === 'push') return [];
  const winners = wagers.filter((wager) => wager.side === result);
  const losers = wagers.filter((wager) => wager.side !== result);
  const matched = Math.min(sideTotal(winners, result), sideTotal(losers, result === 'over' ? 'under' : 'over'));
  if (matched === 0) return [];

  const names = new Map<string, string>();
  const net = new Map<string, number>();
  const add = (name: string, cents: number) => {
    const key = personKey(name);
    if (!names.has(key)) names.set(key, name.trim());
    net.set(key, (net.get(key) ?? 0) + cents);
  };
  allocate(matched, winners.map((wager) => wager.stakeCents)).forEach((cents, index) => add(winners[index].name, cents));
  allocate(matched, losers.map((wager) => wager.stakeCents)).forEach((cents, index) => add(losers[index].name, -cents));

  const byAmount = (a: { left: number }, b: { left: number }) => b.left - a.left;
  const people = Array.from(net, ([key, cents]) => ({ name: names.get(key) ?? key, cents }));
  const creditors = people.filter((person) => person.cents > 0).map((person) => ({ name: person.name, left: person.cents })).sort(byAmount);
  const debtors = people.filter((person) => person.cents < 0).map((person) => ({ name: person.name, left: -person.cents })).sort(byAmount);
  const payments: Payment[] = [];
  let creditorIndex = 0;
  let debtorIndex = 0;
  while (creditorIndex < creditors.length && debtorIndex < debtors.length) {
    const creditor = creditors[creditorIndex];
    const debtor = debtors[debtorIndex];
    const amountCents = Math.min(creditor.left, debtor.left);
    payments.push({ from: debtor.name, to: creditor.name, amountCents });
    creditor.left -= amountCents;
    debtor.left -= amountCents;
    if (creditor.left === 0) creditorIndex += 1;
    if (debtor.left === 0) debtorIndex += 1;
  }
  return payments;
}

export function formatDollars(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}
