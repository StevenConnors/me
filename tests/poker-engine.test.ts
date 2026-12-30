// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { deal, limits, play, runStreet, type Hand, type Variant } from '@/lib/poker/engine';

function call(hand: Hand) {
  return play(hand, hand.actor, { kind: 'call' });
}

function raise(hand: Hand, to: number) {
  return play(hand, hand.actor, { kind: 'raise', to });
}

function checkThrough(hand: Hand, target: Hand['street'] = 'done') {
  for (let i = 0; i < 40 && hand.street !== target; i++) hand = call(hand);
  expect(hand.street).toBe(target);
  return hand;
}

function river(variant: Variant, holes: string[], ...boards: string[]) {
  const hand = checkThrough(deal(holes.map(() => 100), 0, variant), 'river');
  hand.boards = boards.map(board => board.split(' '));
  holes.forEach((cards, seat) => { hand.players[seat].cards = cards.split(' '); });
  return hand;
}

describe('dealing and turns', () => {
  it('rejects invalid tables and chip amounts', () => {
    for (const stacks of [[1], Array(9).fill(10), [0, 2], [-1, 3], [1.5, 3], [NaN, 2], [Number.MAX_SAFE_INTEGER, 1]]) {
      expect(() => deal(stacks, 0, 'holdem')).toThrow();
    }
    for (const dealer of [-1, 0.5, 2]) expect(() => deal([10, 10], dealer, 'holdem')).toThrow();
    // @ts-expect-error exercise invalid runtime input
    expect(() => deal([10, 10], 0, 'stud')).toThrow();
  });

  it.each(['holdem', 'omaha', 'bomb', 'double', 'pineapple'] as const)('deals one deck and survives JSON for %s', variant => {
    let hand = deal([20, 20, 20, 20, 20, 20, 20, 20], 6, variant);
    const dealt = hand.players.flatMap(player => player.cards);
    expect(dealt).toHaveLength(8 * (variant === 'omaha' ? 4 : variant === 'pineapple' ? 3 : 2));
    while (hand.street === 'discard') hand = play(hand, hand.actor, { kind: 'discard', index: 0 });
    const done = checkThrough(JSON.parse(JSON.stringify(hand)));
    const cards = [...dealt, ...done.boards.flat()];
    expect(new Set(cards).size).toBe(cards.length);
    for (const card of cards) expect(card).toMatch(/^[2-9TJQKA][cdhs]$/);
    expect(done.actor).toBe(-1);
    expect(done.players.reduce((sum, p) => sum + p.stack, 0)).toBe(160);
    expect(limits(done)).toEqual({ call: 0, min: 0, max: 0 });
    expect(() => call(done)).toThrow();
  });

  it('posts the button small blind heads-up and preserves the big blind option', () => {
    const hand = deal([50, 40], 1, 'holdem');
    expect(hand).toMatchObject({ dealer: 1, actor: 1, street: 'preflop', boards: [[]], awards: [] });
    expect(hand.players).toMatchObject([{ stack: 48, bet: 2, paid: 2 }, { stack: 39, bet: 1, paid: 1 }]);
    expect(limits(hand)).toEqual({ call: 1, min: 4, max: 40 });
    const copy = JSON.stringify(hand);
    expect(() => play(hand, 0, { kind: 'fold' })).toThrow();
    expect(() => play(hand, 1, { kind: 'discard', index: 1 })).toThrow();
    for (const to of [2, 3, 4.5, 41, NaN]) expect(() => raise(hand, to)).toThrow();
    const option = call(hand);
    expect(JSON.stringify(hand)).toBe(copy);
    expect(option.actor).toBe(0);
    expect(limits(option)).toEqual({ call: 0, min: 4, max: 50 });
    const flop = call(option);
    expect(flop).toMatchObject({ actor: 0, street: 'flop' });
    expect(flop.boards[0]).toHaveLength(3);
    expect(flop.players.map(p => [p.bet, p.paid])).toEqual([[0, 2], [0, 2]]);
    expect(limits(flop)).toEqual({ call: 0, min: 2, max: 48 });
  });

  it('ends on folds without exposing extra cards or charging another blind', () => {
    const hand = deal([20, 20, 20, 20], 2, 'holdem');
    expect(hand.actor).toBe(1);
    const raised = raise(hand, 8);
    const folded = play(raised, 2, { kind: 'fold' });
    expect(folded.players[2].folded).toBe(true);
    const done = play(play(folded, 3, { kind: 'fold' }), 0, { kind: 'fold' });
    expect(done).toMatchObject({ actor: -1, street: 'done', boards: [[]] });
    expect(done.players.map(p => p.stack)).toEqual([18, 23, 20, 19]);
    expect(done.awards).toMatchObject([{ seat: 1, amount: 11, board: 0 }]);
  });

  it('skips a folded button and shares the flop after all-in Pineapple discards', () => {
    let hand = deal([20,1,2], 0, 'pineappleFlop', {pauseAllIn:true});
    hand = play(hand, 0, {kind:'fold'});
    expect(hand.street).toBe('discard');
    const flop = hand.boards[0].slice();
    expect(flop).toHaveLength(3);
    for (const seat of [1,2]) {
      expect(hand.actor).toBe(seat);
      expect(() => call(hand)).toThrow();
      hand = play(hand, seat, {kind:'discard', index:1});
    }
    expect(hand.actor).toBe(-1);
    expect(hand.players.map(player => player.cards.length)).toEqual([3,2,2]);
    runStreet(hand,true);
    runStreet(hand);
    expect(hand.boards.map(board => board.slice(0,3))).toEqual([flop,flop]);
    expect(hand.street).toBe('done');
    expect(hand.players.reduce((sum,player) => sum + player.stack, 0)).toBe(23);
  });

  it('requires one pre-bet Pineapple discard even from blind all-ins', () => {
    let hand = deal([20, 1, 20], 0, 'pineapple');
    expect(hand.street).toBe('discard');
    expect(limits(hand)).toEqual({ call: 0, min: 0, max: 0 });
    expect(() => call(hand)).toThrow();
    for (const index of [-1, 1.2, 3]) {
      expect(() => play(hand, hand.actor, { kind: 'discard', index })).toThrow();
    }
    const kept = hand.players.map(p => [p.cards[0], p.cards[2]]);
    for (let i = 0; i < 3; i++) hand = play(hand, hand.actor, { kind: 'discard', index: 1 });
    expect(hand.players.map(p => p.cards)).toEqual(kept);
    expect(hand).toMatchObject({ actor: 0, street: 'preflop' });
    expect(limits(hand).call).toBe(2);
  });

  it.each(['bomb', 'double'] as const)('starts %s with antes and flop action left of the button', variant => {
    const hand = deal([25, 8, 30], 0, variant);
    expect(hand).toMatchObject({ street: 'flop', actor: 2 });
    expect(hand.players.map(p => [p.bet, p.paid, p.stack])).toEqual([[0, 10, 15], [0, 8, 0], [0, 10, 20]]);
    expect(hand.boards.map(b => b.length)).toEqual(variant === 'double' ? [3, 3] : [3]);
    expect(limits(hand)).toEqual({ call: 0, min: 2, max: 20 });
  });
});

describe('betting bounds', () => {
  it('caps Omaha at the pot after calling and keeps the last full increment', () => {
    const hand = deal([100, 100, 100], 0, 'omaha');
    expect(limits(hand)).toEqual({ call: 2, min: 4, max: 7 });
    expect(() => raise(hand, 8)).toThrow();
    const raised = raise(hand, 7);
    expect(limits(raised)).toEqual({ call: 6, min: 12, max: 23 });
    const flop = call(call(raised));
    expect(limits(flop)).toEqual({ call: 0, min: 2, max: 21 });
  });

  it('allows a short all-in but only reopens after a cumulative full raise', () => {
    const hand = deal([100, 12, 18, 100], 0, 'holdem');
    const opened = call(raise(hand, 10));
    expect(limits(opened)).toEqual({ call: 9, min: 12, max: 12 });
    const short = raise(opened, 12);
    const locked = call(short);
    expect(limits(locked)).toEqual({ call: 2, min: 0, max: 0 });
    expect(() => raise(locked, 20)).toThrow();
    expect(call(call(locked)).street).toBe('flop');
    expect(limits(raise(short, 18))).toEqual({ call: 8, min: 26, max: 100 });
  });

  it('keeps a full blind multiway but skips needless action heads-up', () => {
    const hand = deal([50, 50, 1], 0, 'holdem');
    expect(limits(hand)).toEqual({ call: 2, min: 4, max: 50 });
    expect(play(hand, 0, { kind: 'fold' }).street).toBe('done');
    expect(deal([10, 1], 0, 'holdem').street).toBe('done');
    expect(deal([1, 2], 0, 'holdem').street).toBe('done');
    expect(deal([9, 5], 0, 'double').boards.map(b => b.length)).toEqual([5, 5]);
  });

  it('caps the final call, prevents a dry raise and returns unmatched chips', () => {
    const hand = raise(deal([100, 7], 0, 'holdem'), 60);
    expect(limits(hand)).toEqual({ call: 5, min: 0, max: 0 });
    expect(() => raise(hand, 61)).toThrow();
    const done = call(hand);
    expect(done.players.map(p => p.paid)).toEqual([60, 7]);
    expect(done.boards[0]).toHaveLength(5);
    expect(done.awards).toContainEqual({ seat: 0, board: 0, amount: 53, label: 'Uncalled' });
    expect(done.players[0].stack + done.players[1].stack).toBe(107);
  });

  it('returns only the unmatched excess when the second-highest contributor folds', () => {
    const hand = raise(deal([100, 1, 50], 0, 'holdem'), 10);
    const done = play(hand, 2, { kind: 'fold' });
    expect(done.awards).toContainEqual({ seat: 0, board: 0, amount: 8, label: 'Uncalled' });
    expect(done.awards).toContainEqual({ seat: 0, board: 0, amount: 2, label: 'Uncontested' });
  });
});

describe('showdown', () => {
  it.each([
    ['As 4h', 'Kh Kc', '2s 3h 5d 7c 9h', 'Straight'],
    ['9h Th', 'Ah Kh', '6h 7h 8h 8s 8c', 'Straight flush'],
    ['Ah Ac', '8c 8d', 'Ad As 8s 8h Qs', 'Four of a kind'],
    ['Ah Tc', 'Ac 9c', '2d Kd Js 6s 4h', 'High card'],
    ['Ah Ad', '2h 2d', 'As 2s Qd Qh Qs', 'Full house'],
    ['Ah 3s', 'Kh Qh', '2h 4h 6h 8h 9c', 'Flush'],
    ['Ah Kd', 'Ac Qd', 'As 2s 5d 7h 9c', 'Pair'],
    ['Ah Kd', 'Ac Qd', 'As 2s 2d 7h 9c', 'Two pair'],
  ])('ranks %s ahead of %s on %s', (first, second, board, label) => {
    const done = checkThrough(river('holdem', [first, second], board));
    expect(done.awards).toEqual([{ seat: 0, amount: 4, board: 0, label }]);
  });

  it('requires exactly two Omaha hole cards and three board cards', () => {
    const hand = river('omaha', ['Ah 2c 3s 4d', '7h 6h Kc Ks'], 'Kh Qh Jh Th 9h');
    expect(checkThrough(hand).awards).toEqual([{ seat: 1, board: 0, amount: 4, label: 'Flush' }]);
    const fourHole = river('omaha', ['As Ac Ad Ah', 'Kh Kd 4c 5c'], 'Ks 9h 8c 2d 3h');
    expect(checkThrough(fourHole).awards).toEqual([{ seat: 1, board: 0, amount: 4, label: 'Three of a kind' }]);
  });

  it('pays each all-in tier separately with folded chips in the pot', () => {
    const hand = checkThrough(deal([8, 15, 30, 30], 0, 'holdem'), 'river');
    hand.boards = [['2h', '3h', '7d', '9c', 'Jc']];
    hand.players.forEach((player, seat) => { player.cards = ['Kh Kc', 'Qh Qc', '9h 4c', 'Ah Ac'][seat].split(' '); });
    const folded = play(call(raise(hand, 13)), 3, { kind: 'fold' });
    const done = call(folded);
    expect(done.players.map(p => p.stack)).toEqual([26, 14, 15, 28]);
    expect(done.awards.map(a => [a.seat, a.amount])).toEqual([[0, 26], [1, 14]]);
  });

  it('splits each double-board pot, then breaks ties clockwise left of the button', () => {
    const hand = river('double', ['Ah Ac', 'Qh Qc', 'Kh Kc'], '2s 3s 4s 5s 6s', '2h 3c 7s 9d Jh');
    const done = call(call(raise(hand, 3)));
    expect(done.awards.map(a => [a.board, a.seat, a.amount])).toEqual([[0, 1, 7], [0, 2, 7], [0, 0, 6], [1, 0, 19]]);
    expect(done.players.map(p => p.stack)).toEqual([112, 94, 94]);
  });
});
