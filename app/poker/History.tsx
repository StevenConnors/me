import { Fragment, useEffect, useState } from 'react';
import type { TableView } from '@/lib/poker/table';
import type { HistoryView } from '@/lib/poker/history';
import { games } from './Actions';
import { Card } from './Cards';
import s from './poker.module.css';

function Details({hand}: {hand:HistoryView}) {
  const game = hand.variant === 'pineappleFlop' ? 'Pineapple (flop)' : games.find(g => g.id === hand.variant)?.name;
  return <div className={s.record}>
    <strong>{game} · {hand.bigBlind / 2} / {hand.bigBlind}</strong>
    {hand.boards.map((board,i) => board.length > 0 && <div key={i} className={s.board}>
      {board.map(card => <Card card={card} key={card} />)}
    </div>)}
    {hand.players.map((player,i) => <p key={i}>
      <span>{player.name}{i === hand.dealer && ' · D'}</span>
      {player.cards.map(card => <Card card={card} key={card} />)}
    </p>)}
    {hand.actions.map(({street,seat,label},i) => <Fragment key={i}>
      {street !== hand.actions[i-1]?.street && <b>{street}</b>}
      <p><span>{hand.players[seat].name}</span>{label}</p>
    </Fragment>)}
    <b>Payouts</b>
    {hand.awards.map(({seat,board,label,amount},i) => <p key={i}>
      <span>{hand.players[seat].name} +{amount}</span>
      {hand.boards.length > 1 && !label.includes('bounty') && 'B' + (board + 1) + ' · '}{label}
    </p>)}
  </div>;
}

export function History({room,close}: {room:TableView; close:()=>void}) {
  const range = room.historyRange;
  const [selected,setSelected] = useState(range?.last ?? 0);
  const number = Math.max(selected,range?.first ?? 0);
  const [hand,setHand] = useState<HistoryView | null>(null);
  const [failed,setFailed] = useState(false);
  const [retry,setRetry] = useState(0);
  const reveal = room.street === 'done' && room.number === number ? room.version : 0;
  useEffect(() => {
    if (!number) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
      setFailed(true);
    }, 10000);
    setFailed(false);
    async function load() {
      const res = await fetch('/api/poker',{
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({kind:'history',id:room.id,number}),
        signal:controller.signal,
      });
      if (!res.ok) throw new Error('Unavailable');
      const data: HistoryView = await res.json();
      if (!controller.signal.aborted) setHand(data);
    }
    load().catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    }).finally(() => window.clearTimeout(timeout));
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  },[room.id, number, reveal, retry]);
  return <section className={s.history} aria-label="Hand history">
    <div className={s.games}>
      <button disabled={!range || number <= range.first} aria-label="Previous hand" onClick={() => setSelected(number-1)}>‹ Older</button>
      <strong>Hand #{number}</strong>
      <button disabled={!range || number >= range.last} aria-label="Next hand" onClick={() => setSelected(number+1)}>Newer ›</button>
      <button aria-label="Close history" onClick={close}>×</button>
    </div>
    {failed ? <button onClick={() => setRetry(retry+1)}>Retry history</button> :
      hand?.number === number ? <Details key={number} hand={hand} /> : <p>Loading hand…</p>}
  </section>;
}
