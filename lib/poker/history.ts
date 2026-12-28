import { limits, type Hand, type Move } from './engine';
import type { Table } from './table';

export type HistoryAction = {street:string; seat:number; label:string};

export function forcedBets(hand: Hand): HistoryAction[] {
  const {players,dealer} = hand;
  if (hand.variant === 'bomb' || hand.variant === 'double') {
    return players.map((player,seat) => ({street:'Antes',seat,label:'Ante ' + player.paid}));
  }
  const small = players.length === 2 ? dealer : (dealer + 1) % players.length;
  const big = (small + 1) % players.length;
  return [
    {street:'Blinds',seat:small,label:'Small blind ' + players[small].paid},
    {street:'Blinds',seat:big,label:'Big blind ' + players[big].paid},
  ];
}

export function describeMove(hand: Hand, move: Move): HistoryAction {
  const seat = hand.actor;
  const player = hand.players[seat];
  const {call} = limits(hand);
  let label: string;
  switch (move.kind) {
    case 'fold': label = 'Fold'; break;
    case 'discard': label = 'Discard one'; break;
    case 'call': label = call ? 'Call ' + call : 'Check'; break;
    case 'raise': label = (player.bet + call ? 'Raise to ' : 'Bet ') + move.to; break;
  }
  if ((move.kind === 'call' && call === player.stack) ||
      (move.kind === 'raise' && move.to === player.stack + player.bet)) label += ' · All-in';
  const street = hand.street === 'discard' && hand.boards[0].length ? 'Flop discard' : hand.street;
  return {street,seat,label};
}

export function completedHand(table: Table, hand: Hand, actions: HistoryAction[]) {
  return {
    number:table.number, variant:hand.variant, dealer:hand.dealer, bigBlind:hand.bigBlind,
    boards:hand.boards, awards:hand.awards, actions,
    players:hand.players.map((player,index) => {
      const {name,owner,shown} = table.seats[table.positions[index]];
      return {name,owner,shown,cards:player.cards};
    }),
  };
}

export type ArchivedHand = ReturnType<typeof completedHand>;

export function visibleHand(hand: ArchivedHand, viewer: string) {
  return {
    ...hand,
    players:hand.players.map(({name,owner,shown,cards}) => ({
      name, cards:cards.filter((_,i) => owner === viewer || shown.includes(i)),
    })),
  };
}

export type HistoryView = ReturnType<typeof visibleHand>;
