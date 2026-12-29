'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import type { Action, Command } from '@/lib/poker/schemas';
import type { TableView } from '@/lib/poker/table';
import { Avatar, Card } from './Cards';
import { gameName, tournamentGames } from './games';
import s from './poker.module.css';

const Game = dynamic(() => import('./Game').then(module => module.Game), {
  loading: () => <div className={s.loading}>Opening table…</div>,
});
const Voice = dynamic(() => import('./Voice'), {ssr:false});

type Payload<T> = T extends Action ? Omit<T, 'version' | 'id'> : T;
export type Send = (action: Payload<Action>) => void;
type Entry = Extract<Command, { kind: 'create' | 'join' }>;

type Snapshot = TableView & { clockOffset: number };

async function request(command: Command): Promise<Snapshot> {
  const result = await fetch('/api/poker', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(command), signal: AbortSignal.timeout(10000),
  });
  const data = await result.json();
  if (!result.ok) throw new Error(data.error || 'The table is unavailable.');
  // HTTP Date is rounded down to seconds. Correct skew without adding jitter
  // to the countdown on devices that are already in sync.
  const skew = Date.parse(result.headers.get('date') ?? '') - Date.now();
  return { ...data, clockOffset: Math.abs(skew) > 1500 ? skew : 0 };
}

function Lobby({ room, enter }: { room: TableView | null; enter: (entry: Entry) => void }) {
  const [avatar, setAvatar] = useState(room ? room.seats.length % 6 : 0);
  const [buyIn, setBuyIn] = useState(100);
  const [tournament, setTournament] = useState(false);
  const [minutes, setMinutes] = useState(10);
  const [game, setGame] = useState(tournamentGames[0]);
  const closed = room?.tournament && room.number > 0;
  return (
    <div className={s.lobby}>
      <div className={s.mark}>
        <div className={s.aces} aria-hidden="true"><Card card="As" /><Card card="Ah" /></div>
        <h1>Nakano <strong>Poker</strong></h1>
      </div>
      <form className={s.panel} onSubmit={event => {
        event.preventDefault();
        const name = String(new FormData(event.currentTarget).get('name')).trim();
        enter(room ? { kind: 'join', name, avatar, id: room.id }
          : { kind: 'create', name, avatar, buyIn,
              ...(tournament && {levelMinutes: minutes, tournamentGame: game.id}) });
      }}>
        <div className={s.caption}>{room ? 'Table invitation' : 'Private table'}
          <span>{room?.tournament ? gameName(room.variant) : tournament ? 'Fixed game' : 'Dealer’s choice'}</span>
        </div>
        <div className={s.avatars}>
          {['Shiba', 'Cat', 'Rabbit', 'Tanuki', 'Tiger', 'Fox'].map((name, i) =>
            <button key={name} type="button" aria-label={name} aria-pressed={i === avatar} onClick={() => setAvatar(i)}>
              <Avatar index={i} />
            </button>)}
        </div>
        <input name="name" required maxLength={14} pattern=".*\S.*" placeholder="Your name" aria-label="Your name" autoComplete="nickname" />
        {room ? <>
          <p>{room.seats.length} / 6 seated · {room.buyIn} BB buy-in</p>
          {room.tournament && <p>Tournament · {room.tournament.minutes} min levels</p>}
        </> : <>
          <div className={s.games}>
            <button type="button" aria-pressed={!tournament} onClick={() => {
              setTournament(false);
              setBuyIn(100);
            }}>Cash game</button>
            <button type="button" aria-pressed={tournament} onClick={() => {
              setTournament(true);
              setBuyIn(200);
            }}>Tournament</button>
          </div>
          {tournament && <label className={s.buy}>Game
            <select aria-label="Tournament game" value={game.id} onChange={event => {
              const selected = tournamentGames.find(option => option.id === event.target.value);
              if (selected) setGame(selected);
            }}>
              {tournamentGames.map(option => <option key={option.id} value={option.id}>
                {option.id === 'pineapple' ? 'Pineapple (preflop)' : option.name}
              </option>)}
            </select>
          </label>}
          <label className={s.buy}>Buy-in
            <select value={buyIn} onChange={e => setBuyIn(Number(e.target.value))}>
              {[20, 50, 100, 200, 500].map(n => <option key={n} value={n}>{n} BB</option>)}
            </select>
          </label>
          {tournament && <label className={s.buy}>Blind levels
            <select value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
              {[1,3,5,10,15,20,30].map(n => <option key={n} value={n}>Every {n} min</option>)}
            </select>
          </label>}
        </>}
        {closed ? <p>Registration closed</p> : <button type="submit" className={s.gold}>{room ? 'Join table' : 'Create table'}</button>}
        {(room ? room.tournament : tournament) && !closed && <small>Seats lock on the first deal. Last player standing wins.</small>}
        <small>{(room ? room.tournament : tournament) ? '1/2 → 2/3 → 2/4 → 3/5' : 'Play chips · 1 / 2 blinds'} · {(room?.buyIn ?? buyIn) * 2} chips per seat</small>
      </form>
      {room && <a href="/poker">Start a new table</a>}
    </div>
  );
}

export default function Poker() {
  const id = useSearchParams().get('room');
  const [room, setRoom] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const lock = useRef(false);
  const needsRefresh = useRef(false);
  const accept = useCallback((next: Snapshot) => {
    // A delayed action response cannot confirm the table after a phone wakes.
    if (needsRefresh.current) return;
    setOffline(false);
    setRoom(old => {
      if (!old || old.id !== next.id || old.version < next.version) return next;
      if (old.version === next.version) {
        if (old.queueRevision < next.queueRevision) return next;
        if (old.queueRevision === next.queueRevision &&
          (old.chat.count < next.chat.count || old.chat.revision < next.chat.revision)) return next;
        if (old.queueRevision === next.queueRevision && old.chat.count === next.chat.count &&
          old.chat.revision === next.chat.revision &&
          next.seats.some((seat,i) => seat.offline !== old.seats[i].offline)) return next;
      }
      return old;
    });
  }, []);

  useEffect(() => {
    if (!id) return;
    let generation = 0;
    let timer: number;
    const roomId = id;
    async function poll(current: number) {
      if (!lock.current && !document.hidden && navigator.onLine) {
        try {
          const next = await request({ kind: 'read', id: roomId });
          if (current !== generation || document.hidden || !navigator.onLine) return;
          needsRefresh.current = false;
          accept(next);
        } catch (e) {
          if (current !== generation) return;
          needsRefresh.current = true;
          setOffline(true);
          if (e instanceof Error && /expired|Invalid/.test(e.message)) {
            setError(e.message);
            return;
          }
        }
      }
      timer = window.setTimeout(() => poll(current), 900);
    }
    function refresh() {
      window.clearTimeout(timer);
      generation++;
      needsRefresh.current = true;
      setOffline(true);
      if (!document.hidden && navigator.onLine) void poll(generation);
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) refresh();
    }
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', restore);
    window.addEventListener('offline', refresh);
    window.addEventListener('online', refresh);
    if (document.hidden || !navigator.onLine) refresh();
    else void poll(generation);
    return () => {
      generation++;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('pageshow', restore);
      window.removeEventListener('offline', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [id, accept]);

  async function submit(command: Command) {
    if (lock.current || offline || needsRefresh.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const next = await request(command);
      if (command.kind === 'leave') {
        window.location.replace('/poker');
        return;
      }
      if (command.kind === 'create') window.history.replaceState(null, '', '/poker?room=' + next.id);
      accept(next);
    } catch (e) {
      if (id && (e instanceof TypeError || e instanceof DOMException)) {
        setOffline(true);
      } else {
        setError(e instanceof Error ? e.message : 'Could not reach the table.');
      }
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  const seated = room && room.me >= 0;
  return (
    <>
      <fieldset disabled={busy || offline} aria-busy={busy} className={s.shell}>
        {id && !room ? <div className={s.loading}>Opening table… <a href="/poker">Back to lobby</a></div> :
          seated ? <Game room={room} clockOffset={room.clockOffset} paused={busy || offline}
            postMessage={async message => {
              accept(await request({...message, id:room.id}));
            }}
            send={action => submit({ ...action, id: room.id, version: room.version })} /> :
          <Lobby room={room} enter={submit} />}
      </fieldset>
      {seated && <Voice key={room.id} id={room.id} />}
      {error ? <button role="alert" className={s.toast} onClick={() => setError('')}>{error} ×</button> :
        offline && <span className={s.toast} role="status">Reconnecting… {seated && 'The table clock is still running.'}</span>}
    </>
  );
}
