import type { Variant } from '@/lib/poker/engine';

export const games: { id: Variant; name: string; hint: string }[] = [
  { id: 'holdem', name: 'Hold’em', hint: 'No limit · 2 cards' },
  { id: 'omaha', name: 'Omaha', hint: 'Pot limit · Use exactly 2 of 4 cards and 3 from the board' },
  { id: 'bomb', name: 'Bomb pot', hint: 'Hold’em · 5 BB ante · Straight to the flop' },
  { id: 'double', name: 'Double board', hint: 'Bomb pot · 5 BB ante · Half the pot per board' },
  { id: 'pineapple', name: 'Pineapple', hint: '3 cards · Discard one before betting' },
];

export const tournamentGames = [
  ...games,
  {id:'pineappleFlop', name:'Pineapple (flop)', hint:'3 cards · Discard one after the flop'},
] satisfies typeof games;

export function gameName(variant: Variant) {
  return tournamentGames.find(game => game.id === variant)?.name;
}
