import { useState } from 'react';
import type { Variant } from '@/lib/poker/engine';
import type { Queued } from '@/lib/poker/schemas';
import type { TableView } from '@/lib/poker/table';
import type { Send } from './Poker';
import s from './poker.module.css';

export const games: { id: Variant; name: string; hint: string }[] = [
  { id: 'holdem', name: 'Hold’em', hint: 'No limit · 2 cards' },
  { id: 'omaha', name: 'Omaha', hint: 'Pot limit · Use exactly 2 of 4 cards and 3 from the board' },
  { id: 'bomb', name: 'Bomb pot', hint: 'Hold’em · 5 BB ante · Straight to the flop' },
  { id: 'double', name: 'Double board', hint: 'Bomb pot · 5 BB ante · Half the pot per board' },
  { id: 'pineapple', name: 'Pineapple', hint: '3 cards · Discard one before betting' },
];

type Props = { room: TableView; send: Send };

function Dealer({room, send, wait}: Props & { wait: number }) {
  const [choice, setChoice] = useState(games[0]);
  const [afterFlop, setAfterFlop] = useState(false);
  const pineapple = choice.id === 'pineapple';
  const variant = pineapple && afterFlop ? 'pineappleFlop' : choice.id;
  return (
    <>
      <div className={s.games}>
        {games.map(game => <button key={game.id} aria-pressed={game === choice}
          onClick={() => setChoice(game)}>{game.name}</button>)}
      </div>
      {pineapple ? <div className={s.games} role="group" aria-label="Discard timing">
        <span className={s.discardLabel}>Discard 1</span>
        <button aria-pressed={!afterFlop} onClick={() => setAfterFlop(false)}>Before betting</button>
        <button aria-pressed={afterFlop} onClick={() => setAfterFlop(true)}>After flop</button>
      </div> : <small>{choice.hint}</small>}
      <button className={s.gold} disabled={wait > 0} onClick={() => send({kind:'deal', variant})}>
        Deal hand #{room.number + 1}{wait > 0 && ' · ' + wait + 's'}
      </button>
    </>
  );
}

type Bounds = NonNullable<TableView['preLimits']>;

function useChips(room: TableView, {min,max,call}: Bounds, waiting = false) {
  // The default minimum is a shortcut. The first chip starts an exact total.
  const [choices,setChoices] = useState<number[]>([]);
  const total = choices.at(-1) ?? min;
  const seat = room.seats[room.me];
  const stack = seat.stack + seat.bet;
  const half = seat.bet + call + Math.round((room.pot + call) / 2);
  const select = (amount: number) => setChoices(previous => [...previous,amount]);
  const valid = total >= min && total <= max;
  const tray = min > 0 && <>
    <div className={s.range}>
      <div>
        <strong>{waiting ? 'Queue' : 'Total'} {total}</strong>
        <small>{stack - Math.max(total,seat.bet)} left</small>
      </div>
      <button onClick={() => select(min)}>Min {min}</button>
      <button onClick={() => select(Math.min(max,Math.max(min,half)))}>½ pot</button>
      <button onClick={() => select(max)}>{max === stack ? 'All-in' : 'Pot'}</button>
      <button aria-label="Undo chip" disabled={!choices.length}
        onClick={() => setChoices(previous => previous.slice(0,-1))}>Undo</button>
    </div>
    <div className={s.tray} role="group" aria-label="Betting chips">
      {[1,5,10,25,50,100].map(value => <button key={value}
        aria-label={'Add ' + value + (value === 1 ? ' chip' : ' chips')}
        disabled={(choices.at(-1) ?? 0) + value > max}
        onClick={() => setChoices(previous => {
          const amount = (previous.at(-1) ?? 0) + value;
          return amount <= max ? [...previous,amount] : previous;
        })}><span>{value}</span></button>)}
    </div>
  </>;
  return {total,valid,tray};
}

function PreActions({room, send, bounds}: Props & {bounds: Bounds}) {
  const {min,call} = bounds;
  const {total,valid,tray} = useChips(room,bounds,true);
  const verb = call + room.seats[room.me].bet ? 'Raise to' : 'Bet';
  const match = call ? 'Call ' + call : 'Check';
  const fallback = call ? 'Fold' : 'Check/Fold';
  const queue = (move: Queued | null) => send({kind:'queue', move, revision:room.queueRevision});
  const pending = room.queued;
  if (pending) {
    let label = fallback;
    if (pending.kind === 'call') label = match;
    if (pending.kind === 'raise') label = verb + ' ' + pending.to;
    return <>
      <strong role="status">Queued · {label}</strong>
      <button onClick={() => queue(null)}>Cancel</button>
    </>;
  }
  return <>
    {tray || <small>Pre-action</small>}
    <div className={s.games}>
      <button aria-label={'Queue ' + fallback.toLowerCase()} onClick={() => queue({kind:'checkFold'})}>{fallback}</button>
      <button aria-label={'Queue ' + match.toLowerCase()} onClick={() => queue({kind:'call',amount:call})}>{match}</button>
      {min > 0 && <button disabled={!valid} aria-label={'Queue ' + verb.toLowerCase() + ' ' + total}
        onClick={() => queue({kind:'raise',to:total})}>{verb} {total}</button>}
    </div>
  </>;
}

function Bets({room, send}: Props) {
  const bounds = room.limits ?? {min:0, max:0, call:0};
  const {min,call} = bounds;
  const {total,valid,tray} = useChips(room,bounds);
  const seat = room.seats[room.me];
  const all = seat.stack + seat.bet;
  const price = seat.bet + call;
  const verb = total === all ? 'All-in' : price ? 'Raise to' : 'Bet';
  return (
    <>
      {tray}
      <div className={s.bets}>
        <button onClick={() => send({kind:'fold'})}>Fold</button>
        <button onClick={() => send({kind:'call'})}>{call ? 'Call ' + call : 'Check'}</button>
        {min > 0 && <button className={s.gold} disabled={!valid} onClick={() => send({kind:'raise', to:total})}>{verb} {total}</button>}
      </div>
    </>
  );
}

export function Actions({room, send, wait}: Props & {wait:number}) {
  const hero = room.seats[room.me];
  const dealer = room.seats[room.button];
  const ready = room.seats.filter(s => s.stack && (!s.away || room.tournament)).length;
  if (room.champion !== null) return <>
    <strong>{room.seats[room.champion].name} wins the tournament</strong>
    <a href="/poker">Start a new table</a>
  </>;
  if (hero.observing) return <>
    <strong>Spectating · Out of chips</strong>
    {!room.tournament && (room.street === 'done' || room.street === 'waiting') &&
      <button className={s.gold} onClick={() => send({kind:'rebuy'})}>Rebuy · {room.buyIn} BB</button>}
  </>;
  if (room.runout) {
    const {agreed, total, canVote, peeler} = room.runout;
    if (peeler != null) return <>
      <strong>{peeler === room.me ? 'Lift the card or tap to peel' : room.seats[peeler].name + ' can peel'}</strong>
      <small>{room.boards.length > 1 ? 'Both rivers reveal' : 'River reveals'} automatically when time runs out</small>
      {peeler === room.me && <button className={s.gold} onClick={() => send({kind:'peel'})}>Peel river</button>}
    </>;
    return <>
      <strong>{agreed === null ? (room.boards.length > 1 ? 'Two boards' : 'All-in')
        : agreed + ' of ' + total + ' agreed to run twice'}</strong>
      <small>Main pot equity · {room.street === 'preflop' ? 'Estimated · ' : ''}Ties split equally</small>
      {canVote && <div className={s.bets}>
        <button onClick={() => send({kind:'run', twice:false, handNumber:room.number})}>Run once</button>
        <button onClick={() => send({kind:'run', twice:true, handNumber:room.number})}>Run it twice</button>
      </div>}
      {agreed !== null && <small>Runs once unless everyone agrees</small>}
    </>;
  }
  if (hero.away) return <button className={s.gold} onClick={() => send({kind:'return'})}>I’m back</button>;
  if (room.actor >= 0) {
    if (room.me === room.actor) {
      if (room.street === 'discard') return <strong>Tap one card to discard</strong>;
      return <Bets key={room.number + ':' + room.street + ':' + hero.bet} room={room} send={send} />;
    }
    if (!hero.playing) return <p>You’re in next hand</p>;
    if (room.preLimits) return <PreActions key={[room.number,room.street,room.preLimits.min,room.preLimits.call].join(':')}
      room={room} send={send} bounds={room.preLimits} />;
    return <p>{hero.folded ? 'You folded · ' : ''}{room.seats[room.actor].name} to act</p>;
  }
  if (ready < 2) return <>
    <strong>Waiting for a second player</strong>
    <button onClick={() => send({kind:'bot'})} disabled={room.seats.length >= 6}>+ Add bot</button>
  </>;
  if (room.button === room.me) return <Dealer room={room} send={send} wait={wait} />;
  return <p>{dealer?.name} {dealer?.bot ? 'will deal Hold’em' : 'is choosing the next game'}</p>;
}
