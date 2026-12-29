import { useCallback, useEffect, useRef, useState } from 'react';
import type { TableView } from '@/lib/poker/table';
import { bigBlinds, levelAt, smallBlind } from '@/lib/poker/blinds';
import { Actions } from './Actions';
import { gameName } from './games';
import { Avatar, Card, Logo } from './Cards';
import { Chat, type PostMessage } from './Chat';
import { Felt } from './Felt';
import { History } from './History';
import { getRecognizer, VoiceBets } from './VoiceBets';
import type { Send } from './Poker';
import s from './poker.module.css';

type Props = { room: TableView; send: Send };

function playNotes(ctx: AudioContext, notes: number[], duration: number, volume: number) {
  notes.forEach((frequency, index) => {
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    const start = ctx.currentTime + index * duration / 2;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(.001, start + duration);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start(start);
    oscillator.stop(start + duration + .01);
  });
}

function soundEnabled() {
  try {
    return localStorage.getItem('poker-sound') !== 'off';
  } catch {
    return true;
  }
}

function Player({room, index}: {room: TableView; index:number}) {
  const seat = room.seats[index];
  const win = room.awards.some(a => a.seat === index && a.label !== 'Uncalled');
  const live = room.actor >= 0;
  const absent = seat.offline ? 'Offline' : seat.away ? 'Away' : null;
  const text = absent ?? (seat.observing ? 'Watching' : live && !seat.playing ? 'Next hand' : live && seat.action);
  return (
    <div className={s.player} data-active={room.actor === index} data-win={win}
      data-absent={Boolean(absent)} data-fold={seat.folded && live && !absent}>
      <Avatar index={seat.avatar} />
      {room.button === index && <span aria-label="Dealer" className={s.button}>D</span>}
      <div className={s.name}>
        <span>{seat.name}</span>
        {seat.equity !== null ? <strong className={s.odds}>{seat.equity.toFixed(1)}%</strong> :
          <strong>{seat.stack} <small>· {Number((seat.stack / room.bigBlind).toFixed(1))} BB</small></strong>}
      </div>
      {text && <span className={s.status}>{text}{live && seat.bet > 0 && (absent ? ' · ' : ' ') + seat.bet}</span>}
      {seat.bot && <span className={s.bot}>BOT</span>}
    </div>
  );
}

const positions = [[], [], [3], [2,4], [2,3,4], [1,2,4,5], [1,2,3,4,5]];

function Opponents({room}: {room:TableView}) {
  return positions[room.seats.length].map((position, i) => {
    const index = (room.me + 1 + i) % room.seats.length;
    const seat = room.seats[index];
    const visible = seat.cards.length;
    return (
      <div key={seat.name} data-position={position} className={s.opponent}>
        <Player room={room} index={index} />
        {(!seat.folded || visible > 0) && <div className={s.pocket} data-open={visible > 0} key={room.number}>
          {Array.from({length: seat.count}, (_, j) => <Card key={j} card={seat.cards[j] ?? ''} />)}
        </div>}
      </div>
    );
  });
}

function Hero({room, send}: Props) {
  const seat = room.seats[room.me];
  const discard = room.street === 'discard' && room.me === room.actor;
  const done = room.street === 'done';
  const show = done && seat.shown.length < seat.cards.length;
  return (
    <div className={s.hero}>
      <Player room={room} index={room.me} />
      <div className={s.hand} key={room.number} data-fold={seat.folded && !done} aria-label="Your cards">
        {seat.cards.map((card, index) => {
          const shown = seat.shown.includes(index);
          return <button key={card} disabled={!discard && (!show || shown)}
            aria-label={(discard ? 'Discard ' : show && !shown ? 'Show ' : '') + card}
            onClick={() => send({kind: discard ? 'discard' : 'show', index})}>
            <Card card={card} />
            {done && <small>{shown ? 'Shown' : 'Show'}</small>}
          </button>;
        })}
      </div>
      {show && <button className={s.show} onClick={() => send({kind:'show'})}>Show all</button>}
    </div>
  );
}

// Keep equity, stacks, showdown cards and sounds on the last visible street
// until every board has turned over. Chat updates must not restart the deal.
function useRunout(latest: TableView) {
  const [shown,setShown] = useState(latest);
  const [turned,setTurned] = useState(0);
  const before = shown.boards[0]?.length ?? 0;
  const after = latest.boards[0]?.length ?? 0;
  const count = after - before;
  const dealing = shown.runout && shown.number === latest.number && shown.id === latest.id &&
    (before === 0 ? after === 3 : count === 1);
  const cards = dealing ? count * latest.boards.length : 0;
  const step = after === 3 ? 190 : 440;
  useEffect(() => {
    if (!cards) return;
    const pause = after === 5 ? 1450 : 850;
    const timers = Array.from({length:cards},(_,i) =>
      window.setTimeout(() => setTurned(i + 1),pause + i * step));
    timers.push(window.setTimeout(() => setTurned(cards + 1),pause + (cards - 1) * step + 380));
    return () => timers.forEach(window.clearTimeout);
  },[cards,after,step]);

  useEffect(() => {
    if (!cards || turned > cards) {
      setShown(latest);
      setTurned(0);
    }
  },[cards,turned,latest]);
  if (!dealing || !shown.runout) return {room:latest,street:null};
  const street = after === 3 ? 'Flop' : after === 4 ? 'Turn' : 'River';
  const boards = latest.boards.map((board,index) =>
    board.map((card,i) => i < before || index * count + i - before < turned ? card : ''));
  const room = {...shown, boards, chat:latest.chat, deadline:0,
    runout:{...shown.runout,canVote:false,agreed:null,peeler:null}};
  return {room,street};
}

function RiverBack({board, send}: {board:number; send:Send}) {
  return <button type="button" className={s.peel} aria-label={'Peel board ' + board}
    onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
    onPointerMove={event => {
      const card = event.currentTarget;
      if (!card.hasPointerCapture(event.pointerId)) return;
      const bounds = card.getBoundingClientRect();
      const lifted = Math.min(.85, Math.max(.2, (bounds.bottom - event.clientY) / bounds.height));
      card.style.setProperty('--fold', lifted * 100 + '%');
    }}
    onLostPointerCapture={event => event.currentTarget.style.removeProperty('--fold')}
    onClick={() => send({kind:'peel'})} />;
}

function Center({room, send, invite, dealing}: Props & {invite:()=>void; dealing:string | null}) {
  if (room.street === 'waiting') {
    return <div className={s.center}>
      <Logo />
      <p>{room.seats.length} / 6 seated · {room.buyIn} BB</p>
      <button onClick={invite}>Copy invite link</button>
    </div>;
  }
  const done = room.street === 'done';
  return <div className={s.center} key={room.number} data-double={room.boards.length > 1}>
    <div className={s.pot}>
      <span className={s.chip} /> Pot <strong>{room.pot}</strong>
      {dealing ? <span className={s.dealing} role="status" aria-label={'Dealing ' + dealing}>{dealing}…</span>
        : <span>{done ? room.showdown ? 'Showdown' : 'Hand over' : room.street}</span>}
    </div>
    {room.boards.map((board, index) =>
      <div key={index} className={s.board} data-dealing={Boolean(dealing)} aria-label={'Board ' + (index + 1)}>
        {Array.from({length:5}, (_, i) => {
          if (i < board.length) return <Card key={board[i] || 'back' + i} card={board[i]} flip={Boolean(dealing)} />;
          if (i === 4 && room.runout?.peeler != null) {
            return room.runout.peeler === room.me
              ? <RiverBack key={i} board={index + 1} send={send} />
              : <Card key={i} card="" />;
          }
          return <span key={i} className={s.slot} />;
        })}
      </div>)}
    {done && <div className={s.awards} role="status">
      {room.awards.map((award, i) => <div key={i}>
        {room.boards.length > 1 && !award.label.includes('bounty') && 'B' + (award.board + 1) + ' · '}
        <b>{room.seats[award.seat].name} +{award.amount}</b> · {award.label}
      </div>)}
    </div>}
  </div>;
}

function ShowRequests({room, send}: Props) {
  if (!room.seats.some(seat => seat.showVote)) return null;
  return <div className={s.requests} role="group" aria-label="Request a show">
    <span>Show?</span>
    {room.seats.map(({name, showVote}, target) => showVote &&
      <button key={name} disabled={showVote.requested}
        aria-label={'Request ' + name + ' to show, ' + showVote.count + ' of ' + showVote.needed}
        onClick={() => send({kind:'requestShow', handNumber:room.number, target})}>
        <span>{name}</span>
        <b>{showVote.count}/{showVote.needed}</b>
      </button>)}
  </div>;
}

function Objection({event}: {event: NonNullable<TableView['threeBet']>}) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(false), 1600);
    return () => window.clearTimeout(timer);
  }, []);
  if (!visible) return null;
  return <div className={s.objection} role="status" aria-label="3-bet">
    <strong>3bet</strong>
    <span>{event.name} · {event.to} chips</span>
  </div>;
}

export function Game({room:latest, send, clockOffset, postMessage, paused}: Props & {
  clockOffset: number; postMessage: PostMessage; paused: boolean;
}) {
  const {room,street:dealing} = useRunout(latest);
  const [initialVersion] = useState(room.version);
  const [localTime, setLocalTime] = useState(Date.now);
  const now = localTime + clockOffset;
  const departures = room.departures.filter(event => event.version > initialVersion && now - event.at < 6500);
  const [copied, setCopied] = useState(false);
  const [menu, setMenu] = useState(false);
  const [history, setHistory] = useState(false);
  const [chat, setChat] = useState(false);
  const [sound, setSound] = useState(soundEnabled);
  const [voiceBets, setVoiceBets] = useState(false);
  const [voiceLog, setVoiceLog] = useState<string[] | null>(null);
  const logSpeech = useCallback((message:string) => {
    setVoiceLog(previous => previous && [...previous.slice(-19), message]);
  }, []);
  const audio = useRef<AudioContext | null>(null);
  const remaining = Math.max(0, Math.ceil((room.deadline - now) / 1000));
  const wait = Math.max(0, Math.ceil((room.revealUntil - now) / 1000));
  const active = room.actor >= 0 || Boolean(room.runout);
  const locked = Boolean(room.tournament && room.number);
  const observer = room.seats[room.me].observing;
  const tournament = room.tournament;
  const dueLevel = tournament?.started ? levelAt(tournament.started, tournament.minutes, now) : 1;
  const nextIndex = bigBlinds.findIndex((big, i) => big > room.bigBlind && i + 1 >= dueLevel);
  const nextBlind = bigBlinds[nextIndex];
  const nextLevel = tournament?.started ? tournament.started + nextIndex * tournament.minutes * 60_000 : 0;
  const seconds = Math.ceil((nextLevel - now) / 1000);
  const turn = room.actor === room.me;
  const turnFraction = Math.max(0, Math.min(1, (room.deadline - now) / 35_000));
  const won = room.awards.some(a => a.seat === room.me && a.label !== 'Uncalled');
  const game = gameName(room.variant);
  const removable = room.seats.find(seat => seat.bot || seat.away);

  useEffect(() => {
    const timer = window.setInterval(() => setLocalTime(Date.now()), 250);
    return () => { window.clearInterval(timer); audio.current?.close(); };
  }, []);
  useEffect(() => {
    const ctx = audio.current;
    if (!sound || !ctx) return;
    const notes = won ? [523,659,784,1047] : turn ? [660,880] : [320];
    playNotes(ctx, notes, .16, .08);
  }, [turn, won, room.street, sound]);

  function enableAudio() {
    try {
      const ctx = audio.current ??= new AudioContext();
      if (ctx.state !== 'running') void ctx.resume().catch(() => {});
      return ctx;
    } catch {
      // Betting still works when the browser blocks audio.
    }
  }

  function tap(target: EventTarget) {
    if (!sound || !(target instanceof Element)) return;
    const button = target.closest('button:enabled');
    if (!button || button.hasAttribute('data-mute')) return;
    const ctx = enableAudio();
    if (!ctx) return;
    if (button.closest('.' + s.tray)) playNotes(ctx, [1830, 2650], .045, .045);
    else playNotes(ctx, [570], .035, .04);
  }

  async function invite() {
    const link = window.location.origin + '/poker?room=' + room.id;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      window.prompt('Copy invite link', link);
    }
  }

  return (
    <div className={s.game} onClickCapture={event => tap(event.target)}>
      <header>
        <Logo />
        {!locked && <button onClick={invite}>{copied ? 'Copied!' : '+ Invite'}</button>}
        {!active && !locked && !observer && room.seats.length > 1 && room.seats.length < 6 &&
          <button onClick={() => send({kind:'bot'})}>+ Bot</button>}
        <Chat room={room} open={chat} postMessage={postMessage} toggle={() => {
          setChat(!chat);
          setHistory(false);
          setMenu(false);
        }} />
        <button aria-label="Table menu" aria-expanded={menu} onClick={() => {
          setMenu(!menu);
          setHistory(false);
          setChat(false);
        }}>•••</button>
      </header>
      {menu && <div className={s.menu}>
        <strong>Table settings</strong>
        <button disabled={!room.historyRange} onClick={() => {
          setMenu(false);
          setHistory(true);
        }}>Hand history</button>
        <button data-mute="" onClick={() => {
          setSound(!sound);
          if (sound) {
            void audio.current?.close().catch(() => {});
            audio.current = null;
          } else {
            enableAudio();
          }
          try {
            localStorage.setItem('poker-sound', sound ? 'off' : 'on');
          } catch {
            // The setting still applies to this table without storage access.
          }
        }}>Sound · {sound ? 'On' : 'Off'}</button>
        {!observer && (getRecognizer() ? <>
          <button aria-pressed={voiceBets} onClick={() => {
            setVoiceBets(!voiceBets);
            setMenu(false);
          }}>Voice bets · {voiceBets ? 'On' : 'Off'}</button>
          <small>On your turns, say “fold”, “call”, “check” or “raise 50” to act immediately. Use headphones during calls.</small>
        </> : <small>Voice bets need browser speech recognition.</small>)}
        {voiceLog ? <>
          <textarea readOnly rows={5} aria-label="Voice log" value={voiceLog.join('\n')}
            placeholder="Waiting for voice bets" onFocus={event => event.target.select()} />
          <button onClick={() => setVoiceLog(null)}>Stop and clear voice log</button>
        </> : !observer && getRecognizer() && <>
          <button onClick={() => setVoiceLog([])}>Start private log</button>
          <small>Review the last 20 voice bet transcripts and errors in this tab. Reload to clear.</small>
        </>}
        {(['7-2', '6-9'] as const).map(pair =>
          <button key={pair} disabled={active || room.button !== room.me} onClick={() =>
            send({kind:'bounty', pair, enabled: !room.bounties[pair]})}>
            {pair} bounty · {room.bounties[pair] ? (pair === '7-2' ? '5 BB' : '3 BB') : 'Off'}
          </button>)}
        <small>Winning pairs show automatically. Each opponent pays up to their remaining stack.</small>
        {removable && !locked && !observer && <button disabled={active || wait > 0} onClick={() => {
          send({kind:'remove'});
          setMenu(false);
        }}>Remove {removable.name}</button>}
        {locked ? <a href="/poker">Back to lobby</a> :
          <button disabled={active || wait > 0} onClick={() => send({kind:'leave'})}>Leave table</button>}
        {active && <small>Table settings open between hands.</small>}
        <button onClick={() => setMenu(false)}>Close</button>
      </div>}
      <div className={s.info}>
        <span>{room.number ? '#' + room.number + ' · ' + game : tournament ? game : 'Private table'} · {smallBlind(room.bigBlind)} / {room.bigBlind}</span>
        <b aria-live="polite" data-urgent={turn && remaining <= 8}>{room.champion !== null ? 'Final results' : room.runout ? 'All-in' :
          wait ? 'Reveal · ' + wait + 's' : turn ? 'Your turn' :
          active ? room.seats[room.actor].name + ' to act' : room.me === room.button ? 'Your deal' : tournament ? 'Next deal' : 'Dealer’s choice'}
          {!wait && remaining > 0 && <span aria-hidden="true"> · {remaining}s</span>}</b>
      </div>
      <div className={s.rules}>
        {departures.length > 0 && <div role="status" className={s.departure}>
          {departures.map(event => event.name).join(', ')} left the table
        </div>}
        {tournament && <span>L{tournament.level}
          {room.champion === null && nextBlind && <> · Next {smallBlind(nextBlind)}/{nextBlind}
          {nextLevel ? seconds > 0
            ? ' · ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2,'0')
            : ' · Next hand' : ' · ' + tournament.minutes + ' min'}</>}</span>}
        {room.bounties['7-2'] && <span>7–2 <b>5 BB</b></span>}
        {room.bounties['6-9'] && <span>6–9 <b>3 BB</b></span>}
        {!tournament && Object.values(room.bounties).some(Boolean) && <span>Bounties · auto-show</span>}
      </div>
      <div className={s.stage}>
        <Felt won={won} />
        <Opponents room={room} />
        <Center room={room} send={send} invite={invite} dealing={dealing} />
        <Hero room={room} send={send} />
        {history && <History room={room} close={() => setHistory(false)} />}
        {room.threeBet && room.threeBet.version > initialVersion && now - room.threeBet.at < 6000 &&
          <Objection key={room.threeBet.version} event={room.threeBet} />}
      </div>
      <div className={s.controls} data-turn={turn} data-urgent={turn && remaining <= 8}>
        {turn && <div aria-hidden="true" className={s.clock}>
          <div style={{transform: 'scaleX(' + turnFraction + ')'}} />
        </div>}
        {room.street === 'done' && <ShowRequests room={room} send={send} />}
        {turn && room.limits && remaining > 0 && <VoiceBets room={room} send={send}
          log={voiceLog ? logSpeech : undefined}
          enabled={voiceBets} toggle={setVoiceBets} paused={paused || menu || chat || history}
          expires={room.deadline - clockOffset} />}
        <Actions room={room} send={send} wait={wait} />
      </div>
    </div>
  );
}
