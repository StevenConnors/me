import type { Hand } from './engine';

export const ranks = '23456789TJQKA';
export const deckCards = ranks.split('').flatMap(rank => ['c', 'd', 'h', 's'].map(suit => rank + suit));
const labels = [
  'High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight',
  'Flush', 'Full house', 'Four of a kind', 'Straight flush',
];

function combinations(cards: string[], count: number): string[][] {
  if (count === 0) return [[]];
  const result: string[][] = [];
  for (let i = 0; i <= cards.length - count; i++) {
    for (const rest of combinations(cards.slice(i + 1), count - 1)) {
      result.push([cards[i], ...rest]);
    }
  }
  return result;
}

// Compare category first, then the ranks of matching groups and kickers.
function score(cards: string[]): number[] {
  const counts = new Map<number, number>();
  for (const card of cards) {
    const rank = ranks.indexOf(card[0]) + 2;
    counts.set(rank, (counts.get(rank) ?? 0) + 1);
  }
  const groups = Array.from(counts).sort(([a, n], [b, m]) => m - n || b - a);
  const values = groups.map(([rank]) => rank);
  const [first, second] = values;
  const flush = cards.every(card => card[1] === cards[0][1]);
  if (values.length === 5) {
    const wheel = first === 14 && second === 5;
    if (wheel || first - values[4] === 4) return [flush ? 8 : 4, wheel ? 5 : first];
    return [flush ? 5 : 0, ...values];
  }
  const highestCount = groups[0][1];
  const hasSecondPair = groups[1][1] === 2;
  if (highestCount === 4) return [7, ...values];
  if (highestCount === 3) return [hasSecondPair ? 6 : 3, ...values];
  return [hasSecondPair ? 2 : 1, ...values];
}

function compare(a: number[], b: number[]) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function stronger(a: number[], b: number[]) {
  return compare(a, b) >= 0 ? a : b;
}

function bestHand(hole: string[], board: string[], omaha: boolean) {
  if (!omaha) return combinations([...hole, ...board], 5).map(score).reduce(stronger);
  const triples = combinations(board, 3);
  const hands = combinations(hole, 2).flatMap(pair => triples.map(triple => [...pair, ...triple]));
  return hands.map(score).reduce(stronger);
}

// Check every matching suit and accept a tie for the player's best five.
export function omahaBountyCards(hole: string[], board: string[], pair: string) {
  const best = bestHand(hole, board, true);
  for (const cards of combinations(hole, 2)) {
    const ranks = cards.map(card => card[0]);
    if (!ranks.includes(pair[0]) || !ranks.includes(pair[2])) continue;
    if (compare(bestHand(cards, board, true), best) === 0) {
      return cards.map(card => hole.indexOf(card));
    }
  }
}

function winningSeats(eligible: number[], scores: number[][]) {
  const best = eligible.map(seat => scores[seat]).reduce(stronger);
  return eligible.filter(seat => compare(scores[seat], best) === 0);
}

function completions(unseen: string[], count: number) {
  if (count <= 2) return combinations(unseen, count);
  // Preflop has over a million runouts. Sample without replacement within each board.
  return Array.from({length: 1500}, () => {
    for (let i = 0; i < count; i++) {
      const j = i + Math.floor(Math.random() * (unseen.length - i));
      [unseen[i], unseen[j]] = [unseen[j], unseen[i]];
    }
    return unseen.slice(0, count);
  });
}

// Main-pot equity uses public information only, never the actual deck,
// discards or folded hands. Each board contributes equally and ties split.
export function equity(hand: Hand) {
  const live = hand.players.flatMap((player, i) => player.folded ? [] : [i]);
  const visible = new Set([...hand.boards.flat(), ...live.flatMap(i => hand.players[i].cards)]);
  const unseen = deckCards.filter(card => !visible.has(card));
  const shares = hand.players.map(() => 0);
  for (const board of hand.boards) {
    const outcomes = completions(unseen, 5 - board.length);
    for (const rest of outcomes) {
      const full = board.concat(rest);
      const scores = hand.players.map(p => p.folded ? [] : bestHand(p.cards, full, hand.variant === 'omaha'));
      const winners = winningSeats(live, scores);
      for (const seat of winners) shares[seat] += 1 / (outcomes.length * winners.length * hand.boards.length);
    }
  }
  return shares.map(share => Math.round(share * 1000) / 10);
}

function award(hand: Hand, payout: Hand['awards'][number]) {
  if (payout.amount === 0) return;
  hand.players[payout.seat].stack += payout.amount;
  hand.awards.push(payout);
}

export function settle(hand: Hand) {
  hand.street = 'done';
  hand.actor = -1;
  const { players, boards, dealer } = hand;
  // Clockwise order also determines who gets remainder chips on a tie.
  const live = players.map((_, i) => (dealer + 1 + i) % players.length)
    .filter(seat => !players[seat].folded);
  if (live.length === 1) {
    const amount = players.reduce((sum, player) => sum + player.paid, 0);
    award(hand, { seat: live[0], board: 0, amount, label: 'Uncontested' });
    return;
  }

  const scores = boards.map(board =>
    players.map(player => bestHand(player.cards, board, hand.variant === 'omaha'))
  );
  // Only a live player's cap changes eligibility. Folded money contributes
  // to each tier without creating extra splits or extra odd chips.
  const caps = Array.from(new Set(live.map(seat => players[seat].paid))).sort((a, b) => a - b);
  let previous = 0;
  for (const cap of caps) {
    const eligible = live.filter(seat => players[seat].paid >= cap);
    const contributors = players.filter(player => player.paid > previous);
    const pot = contributors.reduce((sum, player) => sum + (Math.min(cap, player.paid) - previous), 0);
    previous = cap;
    if (eligible.length === 1) {
      const seat = eligible[0];
      const matched = Math.max(...players.filter((_, i) => i !== seat).map(player => player.paid));
      const excess = Math.max(0, cap - matched);
      award(hand, { seat, amount: pot - excess, board: 0, label: 'Uncontested' });
      award(hand, { seat, amount: excess, board: 0, label: 'Uncalled' });
      continue;
    }
    scores.forEach((boardScores, board) => {
      const share = Math.floor(pot / boards.length) + (board === 0 ? pot % boards.length : 0);
      const winners = winningSeats(eligible, boardScores);
      winners.forEach((seat, i) => {
        const amount = Math.floor(share / winners.length) + (i < share % winners.length ? 1 : 0);
        award(hand, { seat, amount, board, label: labels[boardScores[seat][0]] });
      });
    });
  }
}
