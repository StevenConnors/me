import { randomInt } from 'node:crypto';
import { smallBlind } from './blinds';
import { deckCards, settle } from './showdown';

const variants = ['holdem', 'omaha', 'bomb', 'double', 'pineapple', 'pineappleFlop'] as const;
export type Variant = typeof variants[number];
export type Move =
  | { kind: 'call' | 'fold' }
  | { kind: 'raise'; to: number }
  | { kind: 'discard'; index: number };

type Player = {
  stack: number;
  bet: number;
  paid: number;
  folded: boolean;
  cards: string[];
  action: string;
};

export type Hand = {
  players: Player[];
  boards: string[][];
  street: 'discard' | 'preflop' | 'flop' | 'turn' | 'river' | 'done';
  actor: number;
  dealer: number;
  variant: Variant;
  awards: { seat: number; amount: number; board: number; label: string }[];
  deck: string[];
  acted: boolean[];
  lastRaise: number;
  bigBlind: number;
  pauseAllIn: boolean;
};

function shuffledDeck() {
  const deck = deckCards.slice();
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function commit(player: Player, amount: number, action: string) {
  player.stack -= amount;
  player.bet += amount;
  player.paid += amount;
  player.action = player.stack === 0 ? 'All-in' : action;
}

function blindSeats(hand: Hand) {
  const count = hand.players.length;
  const small = count === 2 ? hand.dealer : (hand.dealer + 1) % count;
  return { small, big: (small + 1) % count };
}

export function deal(stacks: number[], dealer: number, variant: Variant,
  {bigBlind = 2, pauseAllIn = false} = {}): Hand {
  if (!Number.isSafeInteger(bigBlind) || bigBlind < 2) throw new Error('Invalid blinds');
  if (stacks.length < 2 || stacks.length > 8 || !Number.isInteger(dealer) || dealer < 0 || dealer >= stacks.length) {
    throw new Error('Invalid player count or dealer');
  }
  if (!variants.includes(variant)) throw new Error('Invalid variant');
  let total = 0;
  for (const stack of stacks) {
    if (!Number.isSafeInteger(stack) || stack <= 0) throw new Error('Invalid stack');
    total += stack;
  }
  if (!Number.isSafeInteger(total)) throw new Error('Too many chips');

  const deck = shuffledDeck();
  const pineapple = variant === 'pineapple' || variant === 'pineappleFlop';
  const holeCount = variant === 'omaha' ? 4 : pineapple ? 3 : 2;
  const players = stacks.map(stack => ({
    stack, bet: 0, paid: 0, folded: false, cards: deck.splice(0, holeCount), action: '',
  }));
  const hand: Hand = {
    players, dealer, variant, deck, bigBlind, pauseAllIn,
    boards: variant === 'double' ? [[], []] : [[]],
    street: variant === 'pineapple' ? 'discard' : 'preflop',
    actor: (dealer + 1) % players.length,
    awards: [],
    acted: players.map(() => false),
    lastRaise: bigBlind,
  };
  if (variant === 'bomb' || variant === 'double') {
    for (const player of players) commit(player, Math.min(5 * bigBlind, player.stack), 'Ante');
    dealStreet(hand);
    advance(hand, dealer);
  } else {
    const { small, big } = blindSeats(hand);
    commit(players[small], Math.min(smallBlind(bigBlind), players[small].stack), 'SB');
    commit(players[big], Math.min(bigBlind, players[big].stack), 'BB');
    if (hand.street !== 'discard') advance(hand, big);
  }
  return hand;
}

function dealStreet(hand: Hand) {
  if (hand.street === 'preflop') hand.street = 'flop';
  else if (hand.street === 'flop') hand.street = 'turn';
  else hand.street = 'river';
  for (const board of hand.boards) board.push(...hand.deck.splice(0, hand.street === 'flop' ? 3 : 1));
  hand.acted.fill(false);
  hand.lastRaise = hand.bigBlind;
  for (const player of hand.players) {
    player.bet = 0;
    if (!player.folded && player.stack > 0) player.action = '';
  }
}

function canBet(player: Player) {
  return !player.folded && player.stack > 0;
}

// A short big blind still sets the bring-in unless all opponents are all-in.
function betting(hand: Hand) {
  const contested = hand.players.filter(canBet).length > 1;
  const bringIn = contested && hand.street === 'preflop' ? hand.bigBlind : 0;
  const price = Math.max(bringIn, ...hand.players.map(player => player.bet));
  return { contested, price };
}

function advance(hand: Hand, after: number) {
  const { players } = hand;
  if (players.filter(player => !player.folded).length === 1) return settle(hand);
  while (true) {
    const { contested, price } = betting(hand);
    for (let offset = 1; offset <= players.length; offset++) {
      const seat = (after + offset) % players.length;
      const player = players[seat];
      if (canBet(player) && (player.bet < price || (contested && !hand.acted[seat]))) {
        hand.actor = seat;
        return;
      }
    }
    if (hand.street === 'river') return settle(hand);
    // Even all-in players choose their two cards on the same flop before
    // equity, split runouts or a showdown can use their hands.
    if (hand.street === 'preflop' && hand.variant === 'pineappleFlop') {
      dealStreet(hand);
      hand.street = 'discard';
      nextDiscard(hand);
      return;
    }
    if (!contested && hand.pauseAllIn) {
      hand.actor = -1;
      return;
    }
    dealStreet(hand);
    after = hand.dealer;
  }
}

export function splitRunout(hand: Hand) {
  if (hand.boards.length === 1) hand.boards.push(hand.boards[0].slice());
}

// Called only after action has closed with cards still to come.
export function runStreet(hand: Hand, twice = false) {
  if (hand.actor !== -1 || hand.street === 'done') throw new Error('No pending runout');
  if (twice) splitRunout(hand);
  dealStreet(hand);
  if (hand.street === 'river') settle(hand);
}

export function limits(hand: Hand): { call: number; min: number; max: number } {
  if (hand.actor < 0 || hand.street === 'discard') return { call: 0, min: 0, max: 0 };
  const player = hand.players[hand.actor];
  const { contested, price } = betting(hand);
  const owed = price - player.bet;
  const call = Math.min(owed, player.stack);
  // A series of short shoves can cumulatively reopen action to a prior bettor.
  if (!contested || call === player.stack || (hand.acted[hand.actor] && owed < hand.lastRaise)) {
    return { call, min: 0, max: 0 };
  }
  let max = player.stack + player.bet;
  if (hand.variant === 'omaha') {
    let pot = hand.players.reduce((sum, p) => sum + p.paid, 0);
    // TDA 56-B counts full blinds for preflop pot bets, even after a short post.
    if (hand.street === 'preflop') {
      const { small, big } = blindSeats(hand);
      pot += Math.max(0, smallBlind(hand.bigBlind) - hand.players[small].paid);
      pot += Math.max(0, hand.bigBlind - hand.players[big].paid);
    }
    max = Math.min(max, price + pot + call);
  }
  return { call, min: Math.min(price + hand.lastRaise, max), max };
}

function nextDiscard(hand: Hand) {
  for (let i = 1; i <= hand.players.length; i++) {
    const seat = (hand.dealer + i) % hand.players.length;
    const player = hand.players[seat];
    if (!player.folded && player.cards.length === 3) {
      hand.actor = seat;
      return;
    }
  }
  const flop = hand.variant === 'pineappleFlop';
  hand.street = flop ? 'flop' : 'preflop';
  advance(hand, flop ? hand.dealer : blindSeats(hand).big);
}

function discard(hand: Hand, move: Move) {
  if (move.kind !== 'discard' || !Number.isInteger(move.index) || move.index < 0 || move.index >= 3) {
    throw new Error('Choose a card to discard');
  }
  hand.players[hand.actor].cards.splice(move.index, 1);
  nextDiscard(hand);
}

export function play(hand: Hand, seat: number, move: Move): Hand {
  if (hand.actor < 0 || seat !== hand.actor) throw new Error('Out of turn');
  const next = structuredClone(hand);
  if (next.street === 'discard') {
    discard(next, move);
    return next;
  }
  const player = next.players[seat];
  const { call, min, max } = limits(next);
  switch (move.kind) {
    case 'fold':
      player.folded = true;
      player.action = 'Fold';
      break;
    case 'call':
      commit(player, call, call ? 'Call' : 'Check');
      break;
    case 'raise': {
      if (!min || !Number.isInteger(move.to) || move.to < min || move.to > max) {
        throw new Error('Invalid raise');
      }
      const price = player.bet + call;
      next.lastRaise = Math.max(next.lastRaise, move.to - price);
      commit(player, move.to - player.bet, price ? 'Raise' : 'Bet');
      break;
    }
    default:
      throw new Error('Invalid move');
  }
  next.acted[seat] = true;
  advance(next, seat);
  return next;
}
