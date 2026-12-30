import { randomInt } from 'node:crypto';
import { bigBlinds, levelAt } from './blinds';
import { deal, limits, play, runStreet, splitRunout, type Hand, type Move, type Variant } from './engine';
import { equity, omahaBountyCards } from './showdown';
import { describeMove, forcedBets, type ArchivedHand, type HistoryAction } from './history';
import type { Action, Queued, Reaction, ReadValidator } from './schemas';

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
  showRequests?: number[];
  queued?: Queued | null;
  queueRevision?: number;
};

export type Table = {
  _id: string;
  version: number;
  queueRevision?: number;
  chat?: {
    count: number;
    revision?: number;
    messages: {
      id: string; name: string; avatar: number; text: string; sentAt: number;
      votes?: Record<string,Reaction>;
    }[];
  };
  expires: Date;
  lastSeen?: Record<string,number>;
  departures?: {name:string; version:number; at:number}[];
  buyIn: number;
  seats: Seat[];
  button: number;
  number: number;
  bounties: Record<'7-2' | '6-9', boolean>;
  deadline: number;
  revealUntil: number;
  hand: Hand | null;
  actions?: HistoryAction[];
  history?: Record<string, ArchivedHand>;
  historyRange?: {first:number; last:number};
  aggressor: number | null;
  streetBets?: number;
  threeBet?: { version: number; name: string; to: number; at: number } | null;
  // Hand positions map to table seats. New arrivals wait for the next deal.
  positions: number[];
  runout: { shares: number[]; votes: number[] | null } | null;
  tournament: { minutes: number; started: number | null; level: number; game?: Variant } | null;
};

export function freshTable(id: string, buyIn?: number, levelMinutes?: number, game: Variant = 'holdem'): Table {
  return {
    _id: id, buyIn: buyIn ?? (levelMinutes ? 200 : 100),
    version: 0, seats: [], number: 0, button: 0, deadline: 0,
    runout: null,
    tournament: levelMinutes ? {minutes: levelMinutes, started: null, level: 1, game} : null,
    hand: null, aggressor: null, positions: [], expires: new Date(), revealUntil: 0,
    bounties: { '7-2': true, '6-9': true },
  };
}

function running(table: Table) {
  return table.hand !== null && table.hand.street !== 'done';
}

function ready(table: Table) {
  // Tournament players who time out still owe blinds.
  return table.seats.flatMap((s, i) => s.stack && (!s.away || table.tournament) ? [i] : []);
}

function nextButton(table: Table, start: number) {
  // Registration ends on the first deal, which must be started by a human.
  const registration = table.tournament && table.number === 0;
  const active = ready(table).filter(i => !registration || table.seats[i].owner);
  return active.find(i => i >= start) ?? active[0] ?? -1;
}

function actor(table: Table) {
  return table.hand ? table.positions[table.hand.actor] ?? -1 : -1;
}

function schedule(table: Table, now: number) {
  if (table.runout) {
    const delay = riverPeeler(table) === null ? 3000 : 6000;
    table.deadline = now + (table.runout.votes ? 15_000 : delay);
    return;
  }
  if (running(table)) {
    const seat = table.seats[actor(table)];
    table.deadline = now + (seat.away ? 200 : seat.owner ? 35_000 : 900);
    return;
  }
  const active = ready(table);
  const canPlay = active.length >= 2 && (table.tournament
    ? table.number > 0
    : table.seats.some(s => s.owner && !s.away));
  const dealer = table.seats[table.button];
  table.deadline = canPlay ? now + (dealer.owner && !dealer.away ? 60_000 : 12_000) : 0;
}

export function join(table: Table, owner: string | null, name: string, avatar?: number) {
  if (table.tournament && table.number) throw new TableError('Tournament registration has closed.');
  if (table.seats.length >= 8) throw new TableError('All eight seats are taken.');
  if (table.seats.some(s => s.name.toLowerCase() === name.toLowerCase())) {
    throw new TableError('That name is taken. Pick another.');
  }
  table.seats.push({
    name, owner, avatar: avatar ?? table.seats.length % 6, stack: table.buyIn * 2, away: false, shown: [],
  });
  if (owner) {
    table.lastSeen ??= {};
    table.lastSeen[owner] = Date.now();
  }
  if (!running(table)) {
    table.button = nextButton(table, table.button);
    schedule(table, Date.now());
  }
}

function payBounties(table: Table, hand: Hand) {
  // Count each winner once, even if they scoop both boards or win side pots.
  const pots = hand.awards.filter(a => a.label !== 'Uncalled' &&
    (hand.variant !== 'omaha' || a.label !== 'Uncontested'));
  const winners = new Set(pots.map(a => a.seat));
  winners.forEach(winner => {
    const cards = hand.players[winner].cards;
    const ranks = cards.map(card => card[0]);
    for (const pair of ['7-2', '6-9'] as const) {
      if (!table.bounties[pair] || !ranks.includes(pair[0]) || !ranks.includes(pair[2])) continue;
      const indices = hand.variant === 'omaha'
        ? pots.filter(pot => pot.seat === winner)
          .map(pot => omahaBountyCards(cards, hand.boards[pot.board], pair)).find(Boolean)
        : [ranks.indexOf(pair[0]), ranks.indexOf(pair[2])];
      if (!indices) continue;
      const chips = (pair === '7-2' ? 5 : 3) * hand.bigBlind;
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
      shown.push(...indices);
    }
  });
}

// The final aggressor shows first. After a check-through start left of
// the button. A later player only needs to show to claim a pot or a tie.
function firstToShow(table: Table, live: number[]) {
  const raiser = table.aggressor;
  return raiser !== null && live.includes(raiser)
    ? raiser : live.find(seat => seat > table.button) ?? live[0];
}

function liveSeats(table: Table, hand: Hand) {
  return hand.players.flatMap((p, i) => p.folded ? [] : [table.positions[i]]);
}

function riverPeeler(table: Table) {
  const hand = table.hand;
  if (hand?.street !== 'turn' || table.runout?.votes !== null) return null;
  const first = firstToShow(table, liveSeats(table, hand));
  const seat = table.seats[first];
  return seat.owner && !seat.away ? first : null;
}

function showDown(table: Table, hand: Hand, live: number[]) {
  const show = new Set([firstToShow(table, live)]);
  for (const award of hand.awards) {
    if (award.label !== 'Uncalled') show.add(table.positions[award.seat]);
  }
  show.forEach(seat => {
    const player = hand.players[table.positions.indexOf(seat)];
    table.seats[seat].shown = player.cards.map((_, index) => index);
  });
}

function sync(table: Table, hand: Hand, now: number) {
  table.hand = hand;
  if (hand.street === 'done') payBounties(table, hand);
  const locked = hand.actor === -1 && hand.street !== 'done';
  const live = liveSeats(table, hand);
  if (locked) {
    const bots = live.filter(i => !table.seats[i].owner);
    const vote = !table.runout && hand.boards.length === 1 && bots.length < live.length;
    table.runout = { shares: equity(hand), votes: vote ? bots : null };
  } else {
    table.runout = null;
  }
  hand.players.forEach((player, i) => {
    const seat = table.seats[table.positions[i]];
    seat.stack = player.stack;
    if (!table.tournament && hand.street === 'done' && !seat.owner && !seat.stack) seat.stack = table.buyIn * 2;
  });
  if (hand.street === 'done') {
    if (live.length > 1) showDown(table, hand, live);
    table.button = nextButton(table, table.button + 1);
    table.revealUntil = now + 8000;
  }
  schedule(table, now);
}

// Tournaments created before game selection keep their most recent game.
function tournamentGame(table: Table) {
  return table.tournament?.game ?? table.hand?.variant ?? 'holdem';
}

function start(table: Table, variant: Variant, now: number) {
  if (table.tournament && variant !== tournamentGame(table)) {
    throw new TableError('The tournament game is locked.');
  }
  table.positions = ready(table);
  if (table.positions.length < 2) throw new TableError('Invite a friend or add a bot first.');
  const stacks = table.positions.map(i => table.seats[i].stack);
  const dealer = table.positions.indexOf(table.button);
  table.revealUntil = 0;
  table.aggressor = null;
  table.streetBets = 0;
  table.threeBet = null;
  table.seats.forEach(seat => {
    seat.shown = [];
    seat.showRequests = [];
  });
  const tournament = table.tournament;
  if (tournament) {
    tournament.started ??= now;
    tournament.level = Math.max(tournament.level, levelAt(tournament.started, tournament.minutes, now));
  }
  // A table started on the old doubling structure may already be ahead.
  const bigBlind = tournament ? Math.max(bigBlinds[tournament.level - 1], table.hand?.bigBlind ?? 2) : 2;
  table.number++;
  const hand = deal(stacks, dealer, variant, {bigBlind, pauseAllIn:true});
  table.actions = forcedBets(hand);
  sync(table, hand, now);
}

function applyMove(table: Table, hand: Hand, move: Move, now: number) {
  const next = play(hand, hand.actor, move);
  table.actions?.push(describeMove(hand,move));
  if (move.kind === 'raise') {
    table.aggressor = table.positions[hand.actor];
    // The big blind opens preflop. On later streets the first bet opens.
    const price = hand.players[hand.actor].bet + limits(hand).call;
    if (price === 0 || move.to - price >= hand.lastRaise) {
      table.streetBets = (table.streetBets ?? 0) + 1;
      if (table.streetBets === (hand.street === 'preflop' ? 2 : 3)) {
        const name = table.seats[table.aggressor].name;
        table.threeBet = {version: table.version + 1, name, to: move.to, at: now};
      }
    }
  }
  // Discarding doesn't reopen betting after a preflop all-in.
  if (next.actor >= 0 && next.street !== 'discard' && next.street !== hand.street) {
    table.aggressor = null;
    table.streetBets = 0;
  }
  for (const seat of table.seats) {
    if (!seat.queued) continue;
    if (next.actor < 0 || next.street !== hand.street || (move.kind === 'raise' && seat.queued.kind !== 'checkFold')) {
      seat.queued = null;
    }
  }
  sync(table, next, now);
}

function waitingLimits(table: Table, me: number) {
  const hand = table.hand;
  const position = table.positions.indexOf(me);
  if (!hand || position < 0 || hand.actor < 0 || hand.actor === position || hand.street === 'discard') return null;
  const player = hand.players[position];
  if (player.folded || !player.stack || table.seats[me].away) return null;
  const bounds = limits({...hand, actor:position});
  if (hand.acted[position] && !bounds.call) return null;
  return bounds;
}

function resolveMove(move: Queued, {call,min,max}: ReturnType<typeof limits>): Move | null {
  if (move.kind === 'checkFold') return {kind:call ? 'fold' : 'call'};
  if (move.kind === 'call') return move.amount === call ? {kind:'call'} : null;
  return min && move.to >= min && move.to <= max ? move : null;
}

function movePlayer(table: Table, hand: Hand, move: Move, now: number) {
  applyMove(table, hand, move, now);
  // Consume each intent once inside the same atomic update as the triggering move.
  while (table.hand && table.hand.actor >= 0) {
    const seat = table.seats[actor(table)];
    if (!seat.queued) return;
    const next = resolveMove(seat.queued, limits(table.hand));
    seat.queued = null;
    if (!next) return;
    applyMove(table, table.hand, next, now);
  }
}

function automaticMove(hand: Hand, bot: boolean): Move {
  if (hand.street === 'discard') return { kind: 'discard', index: randomInt(3) };
  const { call, min, max } = limits(hand);
  if (!bot) return { kind: call ? 'fold' : 'call' };
  // Bots see the price and their own stack, never the deck or other hands.
  const stack = hand.players[hand.actor].stack;
  if (call > 2 * hand.bigBlind && randomInt(100) < (call >= stack / 2 ? 55 : 20)) return { kind: 'fold' };
  if (min && min <= 6 * hand.bigBlind && randomInt(100) < 16) {
    return { kind: 'raise', to: Math.min(max, min + hand.bigBlind) };
  }
  return { kind: 'call' };
}

// A vote that closes on the turn must leave the river in the deck for the peel.
function advanceRunout(table: Table, hand: Hand, now: number, twice = false) {
  if (table.runout?.votes && hand.street === 'turn') {
    if (twice) splitRunout(hand);
    table.runout.votes = null;
    schedule(table, now);
    return;
  }
  runStreet(hand, twice);
  sync(table, hand, now);
}

// A poll or action advances at most one expired turn. MongoDB's version guard
// makes simultaneous polls safe, including across different Vercel instances.
export function tick(table: Table, now: number) {
  if (!table.deadline || now < table.deadline) return false;
  const hand = table.hand;
  if (hand && table.runout) {
    advanceRunout(table, hand, now);
  } else if (hand && hand.street !== 'done') {
    const seat = table.seats[actor(table)];
    if (seat.owner) seat.away = true;
    movePlayer(table, hand, automaticMove(hand, !seat.owner), now);
  } else if (table.seats[table.button].owner && !table.tournament) {
    table.seats[table.button].away = true;
    table.button = nextButton(table, table.button + 1);
    schedule(table, now);
  } else {
    start(table, table.tournament ? tournamentGame(table) : 'holdem', now);
  }
  return true;
}

function showCards(table: Table, seat: number, index?: number) {
  const player = table.hand?.players[table.positions.indexOf(seat)];
  if (!player || (index !== undefined && !player.cards[index])) {
    throw new TableError('No card to show.');
  }
  const target = table.seats[seat];
  if (index === undefined) target.shown = player.cards.map((_, i) => i);
  else if (!target.shown.includes(index)) target.shown.push(index);
}

function showVote(table: Table, me: number, target: number) {
  if (table.hand?.street !== 'done' || me === target) return null;
  const players = table.positions.filter(index => table.seats[index].owner);
  const needed = Math.floor(players.length / 2) + 1;
  if (needed >= players.length || !players.includes(me) || !players.includes(target)) return null;
  const seat = table.seats[target];
  const cards = table.hand.players[table.positions.indexOf(target)].cards;
  if (seat.shown.length === cards.length) return null;
  const requests = seat.showRequests ?? [];
  return {needed, count: requests.length, requested: requests.includes(me)};
}

export function act(table: Table, me: number, action: Action, now: number) {
  if (action.kind === 'queue') {
    const seat = table.seats[me];
    const bounds = waitingLimits(table, me);
    if (!seat || !bounds || (seat.queueRevision ?? 0) !== action.revision) {
      throw new TableError('That pre-action is unavailable.');
    }
    if (action.move && (action.version !== table.version || !resolveMove(action.move, bounds))) {
      throw new TableError('The bet changed. Choose again.');
    }
    seat.queued = action.move;
    seat.queueRevision = action.revision + 1;
    table.queueRevision = (table.queueRevision ?? 0) + 1;
    return;
  }
  if (action.kind === 'requestShow') {
    const vote = showVote(table, me, action.target);
    if (!vote || vote.requested || action.handNumber !== table.number) {
      throw new TableError('No show request available for this hand.');
    }
    const target = table.seats[action.target];
    target.showRequests ??= [];
    target.showRequests.push(me);
    if (target.showRequests.length >= vote.needed) showCards(table, action.target);
    return;
  }
  // Concurrent votes are independent and bound to this specific hand.
  if (table.version !== action.version && action.kind !== 'run') throw new TableError('The table changed. Try again.');
  const seat = table.seats[me];
  if (!seat) throw new TableError('Join the table first.', 403);
  const hand = table.hand;
  if (action.kind === 'peel') {
    if (!hand || riverPeeler(table) !== me) throw new TableError('You cannot peel this river.', 403);
    advanceRunout(table, hand, now);
    return;
  }
  if (action.kind === 'run') {
    const votes = table.runout?.votes;
    const player = hand?.players[table.positions.indexOf(me)];
    if (!hand || !votes || !player || player.folded || votes.includes(me) || action.handNumber !== table.number) {
      throw new TableError('No pending vote for this hand.');
    }
    votes.push(me);
    table.actions?.push({street:'Runout',seat:table.positions.indexOf(me),label:action.twice ? 'Run twice' : 'Run once'});
    if (!action.twice || votes.length === hand.players.filter(p => !p.folded).length) {
      advanceRunout(table, hand, now, action.twice);
    }
    return;
  }
  if (table.tournament && table.number && ['bot', 'remove', 'leave', 'rebuy'].includes(action.kind)) {
    throw new TableError('Tournament seats are locked.');
  }
  if (seat.stack === 0 && !running(table) && !['show','rebuy','leave'].includes(action.kind)) {
    throw new TableError('You are watching this table.');
  }
  if (action.kind === 'return') {
    if (!seat.away) throw new TableError('You are already seated.');
    seat.away = false;
    if (!running(table)) table.button = nextButton(table, table.button);
    if (!running(table) || me === actor(table)) schedule(table, now);
    return;
  }
  if (hand && hand.street !== 'done') {
    if (me !== actor(table)) throw new TableError('Wait for your turn.', 403);
    if (action.kind !== 'fold' && action.kind !== 'call' && action.kind !== 'discard' && action.kind !== 'raise') {
      throw new TableError('Finish the hand first.');
    }
    const move: Move = action.kind === 'discard' || action.kind === 'raise' ? action : { kind: action.kind };
    try {
      movePlayer(table, hand, move, now);
    } catch {
      throw new TableError('That move is unavailable.', 400);
    }
    return;
  }
  switch (action.kind) {
    case 'show':
      return showCards(table, me, action.index);
    case 'bounty':
      if (table.button !== me) throw new TableError('Only the button can change the bounty.', 403);
      table.bounties[action.pair] = action.enabled;
      return;
    case 'deal':
      if (table.revealUntil > now) throw new TableError('Players are showing cards.');
      if (table.button !== me) throw new TableError('Only the button can deal.', 403);
      return start(table, action.variant, now);
    case 'bot': {
      const names = ['Mochi', 'Nori', 'Sora', 'Kuma', 'Tora', 'Yuzu', 'Hana', 'Koi'];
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
      const [departed] = table.seats.splice(index, 1);
      const departure = {name:departed.name,version:table.version + 1,at:now};
      table.departures = [...(table.departures ?? []),departure].slice(-8);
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

function seatOffline(table: Table, me: number, seat: number, now: number) {
  const owner = table.seats[seat].owner;
  const seen = owner && table.lastSeen?.[owner];
  return Boolean(me >= 0 && seat !== me && seen && now - seen > 15_000);
}

function visibleDepartures(table: Table, me: number, now: number) {
  return me >= 0 ? (table.departures ?? []).filter(event => now - event.at < 8000) : [];
}

export function matchesRead(table: Table, me: number, validator: ReadValidator, now: number) {
  const chat = me >= 0 ? table.chat : undefined;
  return validator.id === table._id && validator.me === me && validator.version === table.version &&
    validator.queueRevision === (table.seats[me]?.queueRevision ?? 0) &&
    validator.chatCount === (chat?.count ?? 0) && validator.chatRevision === (chat?.revision ?? 0) &&
    validator.offline.length === table.seats.length &&
    validator.offline.every((offline, seat) => offline === seatOffline(table,me,seat,now)) &&
    validator.departures === visibleDepartures(table,me,now).length;
}

function chatView(table: Table, me: number) {
  const owner = table.seats[me]?.owner;
  const chat = owner ? table.chat : undefined;
  const messages = (chat?.messages ?? []).map(({votes = {}, ...message}) => {
    const reactions: Partial<Record<Reaction,number>> = {};
    for (const vote of Object.values(votes)) reactions[vote] = (reactions[vote] ?? 0) + 1;
    return {...message, reactions, mine:owner ? votes[owner] ?? null : null};
  });
  return {count:chat?.count ?? 0, revision:chat?.revision ?? 0, messages};
}

export function view(table: Table, me: number, now = Date.now()) {
  const hand = table.hand;
  const votes = table.runout?.votes;
  const showdown = hand?.street === 'done' && hand.players.filter(p => !p.folded).length > 1;
  const seats = table.seats.map(({name, avatar, stack, away, owner, shown}, i) => {
    const position = table.positions.indexOf(i);
    const player = hand?.players[position];
    return {
      offline: seatOffline(table,me,i,now),
      equity: player && !player.folded ? table.runout?.shares[position] ?? null : null,
      observing: !stack && (!player || !running(table)),
      name, avatar, stack, away, bot: !owner, playing: Boolean(player),
      showVote: showVote(table, me, i),
      shown, cards: player?.cards.filter((_, index) => i === me || shown.includes(index)) ?? [],
      count: player?.cards.length ?? 0, action: player?.action ?? '',
      folded: player?.folded ?? false, bet: player?.bet ?? 0,
    };
  });
  return {
    id: table._id, version: table.version, buyIn: table.buyIn, number: table.number,
    threeBet: table.threeBet ?? null,
    departures: visibleDepartures(table,me,now),
    historyRange: seats[me] ? table.historyRange ?? null : null,
    preLimits: waitingLimits(table, me),
    queued: table.seats[me]?.queued ?? null,
    queueRevision: table.seats[me]?.queueRevision ?? 0,
    chat: chatView(table,me),
    bigBlind: hand?.bigBlind ?? 2, tournament: table.tournament,
    champion: table.tournament && hand?.street === 'done' && ready(table).length === 1 ? table.button : null,
    runout: table.runout && hand ? {
      peeler: me >= 0 ? riverPeeler(table) : null,
      agreed: votes?.length ?? null, total: hand.players.filter(p => !p.folded).length,
      canVote: Boolean(votes && !votes.includes(me) && seats[me]?.equity != null),
    } : null,
    me, seats, button: table.button, deadline: table.deadline, actor: actor(table), revealUntil: table.revealUntil,
    variant: hand?.variant ?? tournamentGame(table), street: hand?.street ?? 'waiting',
    bounties: table.bounties,
    pot: hand?.players.reduce((sum, p) => sum + p.paid, 0) ?? 0,
    boards: hand?.boards ?? [], showdown: Boolean(showdown),
    awards: hand?.awards.map(a => ({ ...a, seat: table.positions[a.seat] })) ?? [],
    limits: hand && hand.actor >= 0 && hand.street !== 'discard' ? limits(hand) : null,
  };
}

export type TableView = ReturnType<typeof view>;
