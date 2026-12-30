// @vitest-environment node
import { expect, it } from 'vitest';
import { act, freshTable, join, matchesRead, tick, view } from '@/lib/poker/table';

it('matches the viewer snapshot only while revisions and timed fields agree', () => {
  const table = seated();
  const now = 100_000;
  table.lastSeen = {A:now - 20_000, B:now - 15_000, C:now};
  table.departures = [{name:'D', version:0, at:now - 7999}];
  const snapshot = view(table,0,now);
  const validator = {
    id:snapshot.id, me:snapshot.me, version:snapshot.version, queueRevision:snapshot.queueRevision,
    chatCount:snapshot.chat.count, chatRevision:snapshot.chat.revision,
    offline:[false,false,false], departures:1,
  };
  expect(snapshot.seats.map(seat => seat.offline)).toEqual(validator.offline);
  expect(snapshot.departures).toHaveLength(1);
  expect(matchesRead(table,0,validator,now)).toBe(true);
  expect(matchesRead(table,1,validator,now)).toBe(false);
  expect(matchesRead(table,-1,validator,now)).toBe(false);
  expect(matchesRead(table,0,{...validator,id:'other'},now)).toBe(false);
  expect(matchesRead(table,0,{...validator,offline:[]},now)).toBe(false);
  expect(matchesRead(table,0,{...validator,departures:0},now + 1)).toBe(false);
  expect(matchesRead(table,0,{...validator,offline:[false,true,false]},now + 1)).toBe(false);
  expect(matchesRead(table,0,{...validator,offline:[false,true,false],departures:0},now + 1)).toBe(true);
});

function seated() {
  const table = freshTable('table', 100);
  for (const name of ['A', 'B', 'C']) join(table, name, name);
  return table;
}

it('seats up to eight players with wrapped avatars and rejects a ninth', () => {
  const table = freshTable('eight', 100);
  join(table, 'host', 'Host');
  for (let i = 0; i < 7; i++) {
    act(table, 0, { id: 'eight', version: table.version, kind: 'bot' }, 1000 + i);
  }
  expect(table.seats).toHaveLength(8);
  expect(table.seats.map(s => s.avatar)).toEqual([0, 1, 2, 3, 4, 5, 0, 1]);
  expect(new Set(table.seats.map(s => s.name)).size).toBe(8);
  expect(() => join(table, 'extra', 'Ninth')).toThrow('All eight seats are taken.');
});

it('keeps a turn shove private through the vote and automatically deals if the first player skips the peel', () => {
  const table = seated();
  const cmd = {id:'table',version:0};
  act(table, 0, {...cmd,kind:'deal',variant:'holdem'}, 0);
  for (const seat of [0,1,2,1,2,0]) act(table,seat,{...cmd,kind:'call'},1000);
  act(table,1,{...cmd,kind:'raise',to:198},2000);
  act(table,2,{...cmd,kind:'fold'},3000);
  act(table,0,{...cmd,kind:'call'},4000);
  const peel = {...cmd,kind:'peel'} as const;
  expect(() => act(table,1,peel,5000)).toThrow();
  tick(table,table.deadline);
  expect(view(table,0).runout?.peeler).toBe(1);
  expect(view(table,-1).runout?.peeler).toBeNull();
  expect(view(table,0).boards[0]).toHaveLength(4);
  expect(tick(table,table.deadline - 1)).toBe(false);
  expect(tick(table,table.deadline)).toBe(true);
  expect(view(table,0).boards[0]).toHaveLength(5);
  expect(view(table,0).showdown).toBe(true);
  expect(() => act(table,1,peel,table.deadline)).toThrow();
});

it('queues a call and raise privately without changing the active turn', () => {
  const table = seated();
  const cmd = {id:'table', version:0};
  act(table, 0, {...cmd,kind:'deal',variant:'holdem'}, 1000);
  const queue = {...cmd,kind:'queue',revision:0} as const;
  expect(() => act(table, 0, {...queue,move:{kind:'checkFold'}}, 1100)).toThrow();
  expect(() => act(table, 1, {...queue,move:{kind:'call',amount:0}}, 1100)).toThrow();
  expect(() => act(table, 2, {...queue,move:{kind:'raise',to:300}}, 1100)).toThrow();
  act(table, 1, {...queue,move:{kind:'call',amount:1}}, 1200);
  act(table, 2, {...queue,move:{kind:'raise',to:10}}, 1300);
  expect(() => act(table, 2, {...queue,move:null}, 1400)).toThrow();
  expect(view(table, 0)).toMatchObject({queued:null, queueRevision:0, deadline:36000});
  act(table, 0, {...cmd,kind:'call'}, 2000);
  const result = view(table, 0);
  expect(result.actor).toBe(0);
  expect(result.seats.map(seat => seat.bet)).toEqual([2,2,10]);
  expect(view(table, 1).queued).toBeNull();
  expect(view(table, 2).queued).toBeNull();
});

it('cancels a capped call and a check on a raise, even if the call amount stays capped', () => {
  const table = seated();
  table.seats[1].stack = 2;
  const cmd = {id:'table',version:0};
  act(table, 0, {...cmd,kind:'deal',variant:'holdem'}, 1000);
  const queue = {...cmd,kind:'queue',revision:0} as const;
  act(table, 1, {...queue,move:{kind:'call',amount:1}}, 1100);
  act(table, 2, {...queue,move:{kind:'call',amount:0}}, 1200);
  act(table, 0, {...cmd,kind:'raise',to:6}, 1300);
  expect(view(table, 1)).toMatchObject({actor:1, queued:null});
  expect(view(table, 2).queued).toBeNull();
});

it('checks for free after a timeout and clears pre-actions before the next street', () => {
  const table = seated();
  const cmd = {id:'table',version:0};
  act(table, 0, {...cmd,kind:'deal',variant:'holdem'}, 1000);
  act(table, 0, {...cmd,kind:'call'}, 1100);
  act(table, 2, {...cmd,kind:'queue',revision:0,move:{kind:'checkFold'}}, 1200);
  tick(table,table.deadline);
  expect(view(table, 2)).toMatchObject({actor:2,street:'flop',queued:null});
  expect(view(table, 1).preLimits).toBeNull();
});

it('counts a short opening flop bet before two full raises', () => {
  const table = seated();
  table.seats[1].stack = 3;
  const command = {id:'table', version:0};
  act(table, 0, {...command, kind:'deal', variant:'holdem'}, 1000);
  for (const seat of [0,1,2]) act(table, seat, {...command, kind:'call'}, 2000);
  act(table, 1, {...command, kind:'raise', to:1}, 3000);
  act(table, 2, {...command, kind:'raise', to:3}, 4000);
  expect(view(table, 0).threeBet).toBeNull();
  act(table, 0, {...command, kind:'raise', to:5}, 5000);
  expect(view(table, 0).threeBet).toMatchObject({name:'A', to:5});
});

it('saves the three-bet burst for a full raise after a short all-in', () => {
  const table = seated();
  table.seats[1].stack = 7;
  const command = {id:'table', version:0};
  act(table, 0, {...command, kind:'deal', variant:'holdem'}, 1000);
  act(table, 0, {...command, kind:'raise', to:6}, 2000);
  act(table, 1, {...command, kind:'raise', to:7}, 3000);
  expect(view(table, 0).threeBet).toBeNull();
  act(table, 2, {...command, kind:'raise', to:11}, 4000);
  expect(view(table, 0).threeBet).toMatchObject({name:'C', to:11});
});

it.each(['omaha', 'bomb', 'double', 'pineapple', 'pineappleFlop'] as const)(
  'keeps %s when the tournament dealer times out', variant => {
    const table = freshTable('table', 200, 1, variant);
    join(table, 'Aya', 'Aya');
    join(table, null, 'Mochi');
    const cmd = {id:'table',version:0,kind:'deal'} as const;
    expect(() => act(table,0,{...cmd,variant:'holdem'},0)).toThrow(/locked/);
    act(table,0,{...cmd,variant},1000);
    while (table.hand?.street === 'discard') {
      act(table,view(table,0).actor,{id:'table',version:0,kind:'discard',index:0},2000);
    }
    act(table,view(table,0).actor,{id:'table',version:0,kind:'fold'},3000);
    if (!table.tournament) throw new Error('Missing tournament');
    if (variant === 'bomb') delete table.tournament.game;
    expect(tick(table,table.deadline)).toBe(true);
    expect(view(table,0)).toMatchObject({number:2,variant});
  }
);

it('keeps busted players watching while the tournament blinds rise', () => {
  const table = freshTable('table', undefined, 5);
  for (const name of ['June','Rei','Kai']) join(table, name, name);
  expect(table.seats.map(s => s.stack)).toEqual([400,400,400]);
  expect(table.deadline).toBe(0);
  const cmd = {id:'table', version:0};
  act(table, 0, {...cmd, kind:'deal', variant:'holdem'}, 1000);
  expect(() => join(table, 'late', 'Late')).toThrow();
  act(table, 0, {...cmd, kind:'raise', to:400}, 2000);
  act(table, 1, {...cmd, kind:'fold'}, 3000);
  expect(view(table, 1).seats[0].cards).toEqual([]);
  if (!table.hand) throw new Error('No hand');
  table.hand.players[0].cards = ['Ac','Ad'];
  table.hand.players[2].cards = ['Kc','Kd'];
  table.hand.deck = ['2c','4s','6h','8h','Tc'];
  act(table, 2, {...cmd, kind:'call'}, 4000);
  const state = view(table, 0);
  expect(state.seats[1].cards).toEqual([]);
  expect(state.seats[1].equity).toBeNull();
  expect(state.seats[2].cards).toEqual([]);
  const vote = {...cmd, kind:'run', handNumber:1, twice:true} as const;
  expect(() => act(table, 1, vote, 5000)).toThrow();
  act(table, 0, vote, 5000);
  expect(() => act(table, 0, vote, 5000)).toThrow();
  for (let i=0; i<3; i++) expect(tick(table, table.deadline)).toBe(true);
  expect(table.hand.boards).toHaveLength(1);
  expect(view(table, 0).seats[2].cards).toEqual([]);
  expect(view(table, 2).seats[0].cards).toEqual(['Ac','Ad']);
  act(table, 2, {...cmd, kind:'show', index:1}, 30000);
  expect(view(table, 0).seats[2].cards).toEqual(['Kd']);
  expect(view(table, 2).seats[2].observing).toBe(true);
  expect(() => act(table, 2, {...cmd, kind:'rebuy'}, 301000)).toThrow();
  expect(view(table, 2).bigBlind).toBe(2);
  act(table, 1, {...cmd, kind:'deal', variant:'holdem'}, 301000);
  const watching = view(table, 2);
  expect(watching.bigBlind).toBe(3);
  expect(watching.seats.map(s => s.cards)).toEqual([[],[],[]]);
  expect(watching.seats[2]).toMatchObject({observing:true, playing:false});
  expect(watching.seats.map(s => s.bet)).toEqual([3,2,0]);
  expect(watching.button).toBe(1);
  expect(() => act(table, 2, {...cmd, kind:'call'}, 302000)).toThrow();
});

it.each([
  {riverBet:false, firstWins:true, shown:[0,2]},
  {riverBet:false, firstWins:false, shown:[2,2]},
  {riverBet:true, firstWins:true, shown:[2,0]},
  {riverBet:true, firstWins:false, shown:[2,2]},
])('shows in order for riverBet=$riverBet and firstWins=$firstWins', ({riverBet,firstWins,shown}) => {
  const table = freshTable('table');
  join(table,'A','A');
  join(table,'B','B');
  const cmd = {id:'table', version:0};
  act(table, 0, {...cmd, kind:'deal', variant:'holdem'}, 0);
  if (!table.hand) throw new Error('No hand');
  const aces = ['Ac','Ad'];
  const kings = ['Kc','Kd'];
  const buttonWins = riverBet === firstWins;
  table.hand.players[0].cards = buttonWins ? aces : kings;
  table.hand.players[1].cards = buttonWins ? kings : aces;
  table.hand.deck = ['2c','4s','6h','8h','Tc'];
  for (const seat of [0,1,1,0,1,0,1]) act(table,seat,{...cmd,kind:'call'},1);
  if (riverBet) {
    act(table,0,{...cmd,kind:'raise',to:20},2);
    act(table,1,{...cmd,kind:'call'},3);
  } else {
    act(table,0,{...cmd,kind:'call'},2);
  }
  expect(view(table,-1).seats.map(s => s.cards.length)).toEqual(shown);
});

it('ends the tournament on a bot bust without injecting a rebuy', () => {
  const table = freshTable('table', 20, 1);
  join(table, 'A', 'A');
  join(table, null, 'Bot');
  const cmd = {id:'table', version:0};
  act(table, 0, {...cmd,kind:'deal', variant:'holdem'}, 1000);
  if (!table.hand) throw new Error('No hand');
  table.hand.players[0].cards = ['Ac','Ad'];
  table.hand.players[1].cards = ['Kc','Kd'];
  table.hand.deck = ['2c','4s','6h','8h','Tc','3d','7s','5c','Jc','9c'];
  act(table, 0, {...cmd, kind:'raise',to:40}, 2000);
  act(table, 1, {...cmd, kind:'call'}, 3000);
  act(table, 0, {...cmd, kind:'run', twice:true, handNumber:1}, 4000);
  expect(table.hand.boards).toHaveLength(2);
  for (let i=0; i<2; i++) tick(table, table.deadline);
  expect(table.seats.map(s => s.stack)).toEqual([80,0]);
  expect(view(table, 0).champion).toBe(0);
  expect(table.deadline).toBe(0);
});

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

it.each([
  {cards:['7c','2c','As','Ad'], board:['Ah','Kh','8d','4s','3c'], bonus:0},
  {cards:['6c','9c','As','Ad'], board:['Ah','Kh','8d','4s','3c'], bonus:0},
  {cards:['7c','2c','As','Ad'], board:['7h','7d','2h','4s','3c'], bonus:20},
  {cards:['6c','9c','As','Ad'], board:['6h','6d','9h','4s','3c'], bonus:12},
  {cards:['7d','7c','2c','Ad'], board:['Kc','8c','4c','Js','3h'], bonus:20},
])('pays only the winning Omaha pair in $cards on $board', ({cards, board, bonus}) => {
  const table = seated();
  const cmd = {id:'table',version:0};
  act(table, 0, {...cmd,kind:'deal',variant:'omaha'}, 0);
  if (!table.hand) throw new Error('No hand');
  const hand = table.hand;
  hand.players[0].cards = cards;
  hand.players[1].cards = ['Qd','Qs','Tc','5h'];
  hand.players[2].cards = ['Jd','Jh','Ts','5s'];
  hand.deck = board;
  for (let i = 0; i < 12; i++) act(table, table.hand.actor, {...cmd,kind:'call'}, i);
  expect(table.hand.awards[0].seat).toBe(0);
  expect(table.seats.map(s => s.stack)).toEqual([204 + bonus,198 - bonus / 2,198 - bonus / 2]);
});

it('skips 7–2 when its flush loses the first Omaha board and aces win the second', () => {
  const table = seated();
  const cmd = {id:'table',version:0};
  act(table, 0, {...cmd,kind:'deal',variant:'omaha'}, 0);
  if (!table.hand) throw new Error('No hand');
  const hand = table.hand;
  hand.players[0].cards = ['7c','2c','As','Ad'];
  hand.players[1].cards = ['Qc','Jc','Ts','5h'];
  hand.players[2].cards = ['Jd','Jh','Th','5s'];
  hand.boards = [[],[]];
  hand.deck = ['Kc','8c','4c', 'Ah','Kh','8d', 'Js','4s', '3h','3c'];
  for (let i = 0; i < 12; i++) act(table, table.hand.actor, {...cmd,kind:'call'}, i);
  expect(table.hand.awards.map(award => award.seat)).toEqual([1,0]);
  expect(table.seats.map(s => s.stack)).toEqual([201,201,198]);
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

it('keeps the all-in bettor first to show through flop discards', () => {
  const table = freshTable('table',100);
  join(table,'A','A');
  join(table,'B','B');
  const cmd = {id:'table',version:0};
  act(table,0,{...cmd,kind:'deal',variant:'pineappleFlop'},1000);
  act(table,0,{...cmd,kind:'raise',to:200},1100);
  act(table,1,{...cmd,kind:'call'},1200);
  act(table,1,{...cmd,kind:'discard',index:0},1300);
  act(table,0,{...cmd,kind:'discard',index:0},1400);
  expect(table.aggressor).toBe(0);
});
