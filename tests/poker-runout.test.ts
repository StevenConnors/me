// @vitest-environment node
import { expect, it } from 'vitest';
import { deal, limits, play, runStreet } from '@/lib/poker/engine';
import { equity } from '@/lib/poker/showdown';

it('shares the flop, deals distinct runouts and pays both boards once', () => {
  let hand = deal([100,100], 0, 'holdem', {bigBlind: 10, pauseAllIn: true});
  expect(limits(hand)).toEqual({call:5, min:20, max:100});
  hand = play(hand, 0, {kind:'call'});
  hand = play(hand, 1, {kind:'call'});
  hand = play(hand, 1, {kind:'raise', to:90});
  expect(hand.actor).toBe(0);
  hand = play(hand, 0, {kind:'call'});
  expect(hand.actor).toBe(-1);
  expect(hand.street).toBe('flop');
  const flop = hand.boards[0].slice();
  runStreet(hand, true);
  expect(hand.boards.map(board => board.slice(0, 3))).toEqual([flop, flop]);
  runStreet(hand);
  expect(hand.street).toBe('done');
  expect(new Set(hand.boards.flat()).size).toBe(7);
  for (const board of [0,1]) {
    expect(hand.awards.filter(a => a.board === board).reduce((sum,a) => sum + a.amount, 0)).toBe(100);
  }
  expect(() => runStreet(hand)).toThrow();
});

it('calculates exact turn odds with ties and treats folded cards as unknown', () => {
  const hand = deal([100,100,100], 0, 'holdem');
  hand.boards = [['As','Ks','Qs','Js']];
  hand.players[0].cards = ['2s','2d'];
  hand.players[1].cards = ['3c','3h'];
  hand.players[2].folded = true;
  hand.players[2].cards = ['Ts','9s'];
  // Eight spades on the river play the board. Other rivers give seat 0 the flush.
  expect(equity(hand)).toEqual([90.9,9.1,0]);
  hand.players[0].cards = ['Ts','2d'];
  expect(equity(hand)).toEqual([100,0,0]);
});

it('counts full blinds for Omaha preflop pot raises and actual chips after the flop', () => {
  const hand = deal([200, 200, 3], 0, 'omaha', { bigBlind: 10 });
  expect(limits(hand).max).toBe(35);
  const raised = play(hand, 0, { kind: 'raise', to: 35 });
  expect(limits(raised).max).toBe(115);
  const flop = play(raised, 1, { kind: 'call' });
  expect(limits(flop).max).toBe(73);
  const shortSmall = deal([200, 1, 200], 0, 'omaha', { bigBlind: 10 });
  expect(limits(shortSmall).max).toBe(35);
});

it.each([[3,2],[5,3],[25,10]])('posts integer blinds and sizes a pot raise at %i BB', (big,small) => {
  const hand = deal([200,200,200], 0, 'omaha', {bigBlind:big});
  expect(hand.players.map(p => p.paid)).toEqual([0,small,big]);
  expect(limits(hand).max).toBe(3 * big + small);
});

it('caps short blinds and scales bomb antes with the level', () => {
  const hand = deal([4,7], 0, 'holdem', {bigBlind: 20, pauseAllIn:true});
  expect(hand.players.map(p => p.paid)).toEqual([4,7]);
  expect(hand.actor).toBe(-1);
  expect(deal([100,100], 0, 'bomb', {bigBlind: 8}).players.map(p => p.paid)).toEqual([40,40]);
});
