// @vitest-environment node
import { expect, it } from 'vitest';
import { act, freshTable, join, tick, view } from '@/lib/poker/table';

function seated() {
  const table = freshTable('table', 100);
  for (const name of ['A', 'B', 'C']) join(table, name, name);
  return table;
}

it.each([
  { cards: ['2c','7s'], chips: 10 },
  { cards: ['9c','6c'], chips: 6 },
  { cards: ['Ah','Kh'], chips: 0 },
])('pays $chips chips per opponent for $cards after folds', ({cards, chips}) => {
  const table = seated();
  act(table, 0, {kind:'deal', variant:'holdem', id:'table', version:0}, 0);
  if (!table.hand) throw new Error('No hand');
  table.hand.players[2].cards = cards;
  for (const seat of [0, 1]) act(table, seat, {kind:'fold', id:'table', version:0}, 1);
  expect(table.seats.map(s => s.stack)).toEqual([200 - chips, 199 - chips, 201 + chips * 2]);
  expect(view(table, 0).seats[2].cards).toEqual(chips ? cards : []);
  expect(table.button).toBe(1);
});

it('collects once for a double-board scoop and caps the payment at the remaining stack', () => {
  const table = seated();
  table.seats[1].stack = 12;
  act(table, 0, {kind:'deal', variant:'double', id:'table', version:0}, 0);
  if (!table.hand) throw new Error('No hand');
  const hand = table.hand;
  hand.players[0].cards = ['2s','7s'];
  hand.players[1].cards = ['Ac','Kh'];
  hand.players[2].cards = ['4d','4h'];
  hand.boards = [['2c','2d','7d'], ['7h','7c','2h']];
  hand.deck = ['8d','9d','Jc','Qh'];
  for (let i = 0; i < 9; i++) {
    act(table, table.hand.actor, {kind:'call', id:'table', version:0}, i);
  }
  expect(table.seats.map(s => s.stack)).toEqual([232, 0, 180]);
  expect(table.hand.awards.map(a => a.amount)).toEqual([15, 15, 12]);
});

it('only lets the button change bounties before the deal and skips an absent player', () => {
  const table = seated();
  const toggle = { kind:'bounty', pair:'6-9', enabled:false, id:'table', version:0 } as const;
  expect(() => act(table, 1, toggle, 0)).toThrow();
  act(table, 0, toggle, 0);
  expect(table.bounties['6-9']).toBe(false);
  act(table, 0, {kind:'deal', variant:'holdem', id:'table', version:0}, 0);
  expect(() => act(table, 0, toggle, 0)).toThrow();
  expect(tick(table, 35000)).toBe(true);
  expect(view(table, 1).seats[0]).toMatchObject({away:true, folded:true});
  expect(view(table, 1).actor).toBe(1);
});
