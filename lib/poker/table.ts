import { randomInt } from 'node:crypto';
import { deal, limits, play, type Hand, type Move, type Variant } from './engine';
import type { Action } from './schemas';

export class TableError extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
  }
}

type Seat = {
  owner: string | null;
  name: string;
  avatar: number;
  stack: number;
  away: boolean;
  shown: number[];
};

export type Table = {
  _id: string;
  version: number;
  expires: Date;
  buyIn: number;
  seats: Seat[];
  button: number;
  number: number;
  bounties: Record<'7-2' | '6-9', boolean>;
  deadline: number;
  revealUntil: number;
  hand: Hand | null;
  // Hand positions map to table seats. New arrivals wait for the next deal.
  positions: number[];
};

export function freshTable(id: string, buyIn: number): Table {
  return {
    _id: id, buyIn, version: 0, seats: [], number: 0, button: 0, deadline: 0,
    hand: null, positions: [], expires: new Date(), revealUntil: 0,
    bounties: { '7-2': true, '6-9': true },
  };
}

function running(table: Table) {
  return table.hand !== null && table.hand.street !== 'done';
}

function ready(table: Table) {
  return table.seats.flatMap((s, i) => s.stack && !s.away ? [i] : []);
}

function nextButton(table: Table, start: number) {
  const active = ready(table);
  return active.find(i => i >= start) ?? active[0] ?? -1;
}

function actor(table: Table) {
  return table.hand ? table.positions[table.hand.actor] ?? -1 : -1;
}

function schedule(table: Table, now: number) {
  if (running(table)) {
    const seat = table.seats[actor(table)];
    table.deadline = now + (seat.away ? 200 : seat.owner ? 35_000 : 900);
    return;
  }
  const active = ready(table);
  const canPlay = active.length >= 2 && active.some(i => table.seats[i].owner);
  table.deadline = canPlay ? now + (table.seats[table.button].owner ? 60_000 : 12_000) : 0;
}

export function join(table: Table, owner: string | null, name: string, avatar?: number) {
  if (table.seats.length >= 6) throw new TableError('All six seats are taken.');
  if (table.seats.some(s => s.name.toLowerCase() === name.toLowerCase())) {
    throw new TableError('That name is taken. Pick another.');
  }
  table.seats.push({
    name, owner, avatar: avatar ?? table.seats.length, stack: table.buyIn * 2, away: false, shown: [],
  });
  if (!running(table)) {
    table.button = nextButton(table, table.button);
    schedule(table, Date.now());
  }
}

function payBounties(table: Table, hand: Hand) {
  // Count each winner once, even if they scoop both boards or win side pots.
  const winners = new Set(hand.awards.filter(a => a.label !== 'Uncalled').map(a => a.seat));
  winners.forEach(winner => {
    const cards = hand.players[winner].cards;
    const ranks = cards.map(card => card[0]);
    for (const pair of ['7-2', '6-9'] as const) {
      if (!table.bounties[pair] || !ranks.includes(pair[0]) || !ranks.includes(pair[2])) continue;
      const chips = pair === '7-2' ? 10 : 6;
      let amount = 0;
      hand.players.forEach((player, index) => {
        if (index === winner) return;
        const payment = Math.min(chips, player.stack);
        player.stack -= payment;
        amount += payment;
      });
      hand.players[winner].stack += amount;
      if (amount) hand.awards.push({ seat: winner, amount, board: 0, label: pair + ' bounty' });
      const shown = table.seats[table.positions[winner]].shown;
      shown.push(ranks.indexOf(pair[0]), ranks.indexOf(pair[2]));
    }
  });
}

function sync(table: Table, hand: Hand, now: number) {
  table.hand = hand;
  if (hand.street === 'done') payBounties(table, hand);
  hand.players.forEach((player, i) => {
    const seat = table.seats[table.positions[i]];
    seat.stack = player.stack;
    if (hand.street === 'done' && !seat.owner && !seat.stack) seat.stack = table.buyIn * 2;
  });
  if (hand.street === 'done') {
    table.button = nextButton(table, table.button + 1);
    table.revealUntil = now + 8000;
    if (hand.players.filter(p => !p.folded).length > 1) {
      hand.players.forEach((p, i) => {
        if (!p.folded) table.seats[table.positions[i]].shown = p.cards.map((_, index) => index);
      });
    }
  }
  schedule(table, now);
}

function start(table: Table, variant: Variant, now: number) {
  table.positions = ready(table);
  if (table.positions.length < 2) throw new TableError('Invite a friend or add a bot first.');
  const stacks = table.positions.map(i => table.seats[i].stack);
  const dealer = table.positions.indexOf(table.button);
  table.revealUntil = 0;
  table.seats.forEach(seat => { seat.shown = []; });
  table.number++;
  sync(table, deal(stacks, dealer, variant), now);
}

function automaticMove(hand: Hand, bot: boolean): Move {
  if (hand.street === 'discard') return { kind: 'discard', index: randomInt(3) };
  const { call, min, max } = limits(hand);
  if (!bot) return { kind: call ? 'fold' : 'call' };
  // Bots see the price and their own stack, never the deck or other hands.
  const stack = hand.players[hand.actor].stack;
  if (call > 4 && randomInt(100) < (call >= stack / 2 ? 55 : 20)) return { kind: 'fold' };
  if (min && min <= 12 && randomInt(100) < 16) return { kind: 'raise', to: Math.min(max, min + 2) };
  return { kind: 'call' };
}

// A poll or action advances at most one expired turn. MongoDB's version guard
// makes simultaneous polls safe, including across different Vercel instances.
export function tick(table: Table, now: number) {
  if (!table.deadline || now < table.deadline) return false;
  const hand = table.hand;
  if (hand && hand.street !== 'done') {
    const seat = table.seats[actor(table)];
    if (seat.owner) seat.away = true;
    sync(table, play(hand, hand.actor, automaticMove(hand, !seat.owner)), now);
  } else if (table.seats[table.button].owner) {
    table.seats[table.button].away = true;
    table.button = nextButton(table, table.button + 1);
    schedule(table, now);
  } else {
    start(table, 'holdem', now);
  }
  return true;
}

export function act(table: Table, me: number, action: Action, now: number) {
  if (table.version !== action.version) throw new TableError('The table changed. Try again.');
  const seat = table.seats[me];
  if (!seat) throw new TableError('Join the table first.', 403);
  if (action.kind === 'return') {
    if (!seat.away) throw new TableError('You are already seated.');
    seat.away = false;
    if (!running(table)) table.button = nextButton(table, table.button);
    if (!running(table) || me === actor(table)) schedule(table, now);
    return;
  }
  const hand = table.hand;
  if (hand && hand.street !== 'done') {
    if (me !== actor(table)) throw new TableError('Wait for your turn.', 403);
    if (action.kind !== 'fold' && action.kind !== 'call' && action.kind !== 'discard' && action.kind !== 'raise') {
      throw new TableError('Finish the hand first.');
    }
    const move: Move = action.kind === 'discard' || action.kind === 'raise' ? action : { kind: action.kind };
    try {
      sync(table, play(hand, hand.actor, move), now);
    } catch {
      throw new TableError('That move is unavailable.', 400);
    }
    return;
  }
  switch (action.kind) {
    case 'show': {
      const player = hand?.players[table.positions.indexOf(me)];
      if (!player || (action.index !== undefined && !player.cards[action.index])) {
        throw new TableError('No card to show.');
      }
      if (action.index === undefined) seat.shown = player.cards.map((_, index) => index);
      else if (!seat.shown.includes(action.index)) seat.shown.push(action.index);
      return;
    }
    case 'bounty':
      if (table.button !== me) throw new TableError('Only the button can change the bounty.', 403);
      table.bounties[action.pair] = action.enabled;
      return;
    case 'deal':
      if (table.revealUntil > now) throw new TableError('Players are showing cards.');
      if (table.button !== me) throw new TableError('Only the button can deal.', 403);
      return start(table, action.variant, now);
    case 'bot': {
      const names = ['Mochi', 'Nori', 'Sora', 'Kuma', 'Tora', 'Yuzu', 'Hana'];
      const name = names.find(n => !table.seats.some(s => s.name.toLowerCase() === n.toLowerCase()));
      return join(table, null, name ?? 'Bot');
    }
    case 'rebuy':
      if (seat.stack) throw new TableError('You still have chips.');
      seat.stack = table.buyIn * 2;
      seat.away = false;
      break;
    case 'leave':
    case 'remove': {
      if (table.revealUntil > now) throw new TableError('Players are showing cards.');
      const index = action.kind === 'leave' ? me : table.seats.findIndex(s => !s.owner || s.away);
      if (index < 0) throw new TableError('No bots or absent players.');
      table.seats.splice(index, 1);
      if (index < table.button) table.button--;
      table.hand = null;
      table.positions = [];
      break;
    }
    default:
      throw new TableError('Wait for the deal.');
  }
  table.button = nextButton(table, table.button);
  schedule(table, now);
}

export function view(table: Table, me: number) {
  const hand = table.hand;
  const showdown = hand?.street === 'done' && hand.players.filter(p => !p.folded).length > 1;
  const seats = table.seats.map(({name, avatar, stack, away, owner, shown}, i) => {
    const player = hand?.players[table.positions.indexOf(i)];
    return {
      name, avatar, stack, away, bot: !owner, playing: Boolean(player),
      shown, cards: player?.cards.filter((_, index) => i === me || shown.includes(index)) ?? [],
      count: player?.cards.length ?? 0, action: player?.action ?? '',
      folded: player?.folded ?? false, bet: player?.bet ?? 0,
    };
  });
  return {
    id: table._id, version: table.version, buyIn: table.buyIn, number: table.number,
    me, seats, button: table.button, deadline: table.deadline, actor: actor(table), revealUntil: table.revealUntil,
    variant: hand?.variant ?? 'holdem', street: hand?.street ?? 'waiting',
    bounties: table.bounties,
    pot: hand?.players.reduce((sum, p) => sum + p.paid, 0) ?? 0,
    boards: hand?.boards ?? [], showdown: Boolean(showdown),
    awards: hand?.awards.map(a => ({ ...a, seat: table.positions[a.seat] })) ?? [],
    limits: hand && running(table) && hand.street !== 'discard' ? limits(hand) : null,
  };
}

export type TableView = ReturnType<typeof view>;
