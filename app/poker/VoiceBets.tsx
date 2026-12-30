import { useLayoutEffect, useRef, useState } from 'react';
import { spokenBet } from '@/lib/poker/spoken';
import type { TableView } from '@/lib/poker/table';
import type { Send } from './Poker';
import s from './poker.module.css';

// Safari and Chromium still expose the prefixed speech API.
type Microphone = {
  lang: string;
  processLocally?: boolean;
  onstart: () => void;
  onspeechend?: () => void;
  onnomatch: () => void;
  onresult: (event: {resultIndex:number; results:SpeechRecognitionResultList}) => void;
  onerror: (event: {error:string}) => void;
  onend: () => void;
  start(): void;
  abort(): void;
};

type Recognizer = {
  new (): Microphone;
  available?(options: {langs:string[]; processLocally:true}): Promise<string>;
};

export function getRecognizer() {
  const browser: Window & {SpeechRecognition?: Recognizer; webkitSpeechRecognition?: Recognizer} = window;
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

type Props = {
  enabled: boolean;
  toggle: (enabled: boolean) => void;
  room: TableView;
  send: Send;
  paused: boolean;
  expires: number;
  log?: (message: string) => void;
};

export function VoiceBets({enabled, toggle, room, send, paused, expires, log}: Props) {
  const [status, setStatus] = useState('');
  const Recognize = getRecognizer();
  const submit = useRef(send);
  useLayoutEffect(() => { submit.current = send; }, [send]);
  const {min, max, call} = room.limits ?? {min:0, max:0, call:0};

  useLayoutEffect(() => {
    if (!Recognize || !enabled || paused) return;
    let stopped = false;
    let hint = '';
    let timer: number;
    let current: Microphone | undefined;
    let retries = 0;
    let local = false;

    function record(message:string) {
      log?.('#' + room.number + (local ? ' on device · ' : ' browser · ') + message);
    }

    function fail(message: string) {
      stopped = true;
      toggle(false);
      setStatus(message);
    }

    function restart(mic: Microphone, interrupted: boolean) {
      if (stopped || current !== mic) return;
      current = undefined;
      if (interrupted && ++retries > 2) {
        fail('Speech unavailable · Tap a bet or retry');
        return;
      }
      setStatus(interrupted ? 'Reconnecting microphone…' : 'Restarting microphone…');
      timer = window.setTimeout(listen, interrupted ? 400 * retries : 150);
    }

    // A single utterance belongs to one snapshot. Never replay a result
    // against a different call price after a new turn or reconnect.
    function listen() {
      if (!Recognize || stopped || document.hidden || Date.now() >= expires) return;
      try {
        const mic = new Recognize();
        current = mic;
        mic.lang = 'en-US';
        if (local) mic.processLocally = true;
        mic.onstart = () => {
          if (!stopped && current === mic) {
            const mode = local ? 'Listening on device' : 'Listening';
            setStatus(mode + ' · ' + (hint || 'Fold, call, check or raise 50'));
          }
        };
        mic.onresult = event => {
          if (stopped || current !== mic || document.hidden || Date.now() >= expires) return;
          const result = event.results[event.resultIndex];
          if (!result?.isFinal || !result[0]) return;
          const text = result[0].transcript;
          const bet = spokenBet(text, {min,max,call});
          if (typeof bet === 'string') {
            record(text.slice(0,120) + ' → ' + bet);
            hint = bet;
            setStatus(bet);
            return;
          }
          stopped = true;
          const action = bet.kind === 'raise' ? 'raise ' + bet.to : bet.kind === 'call' && !call ? 'check' : bet.kind;
          record(text.slice(0,120) + ' → sent ' + action);
          submit.current(bet);
        };
        mic.onnomatch = () => {
          if (!stopped && current === mic) record('nomatch');
        };
        mic.onerror = event => {
          if (stopped || current !== mic) return;
          record(event.error);
          if (event.error === 'network' || event.error === 'aborted' || event.error === 'no-speech') {
            restart(mic, event.error !== 'no-speech');
          } else if (event.error === 'not-allowed' || event.error === 'audio-capture') {
            fail('Check microphone access or tap a bet');
          } else {
            fail('Speech unavailable · Tap a bet or retry');
          }
        };
        mic.onend = () => restart(mic, false);
        mic.start();
      } catch {
        record('start failed');
        fail('Speech unavailable · Tap a bet or retry');
      }
    }
    setStatus('Starting microphone…');
    // Use an installed pack only. Browsers without the probe keep their default service.
    if (Recognize.available && 'processLocally' in Recognize.prototype) {
      Promise.resolve().then(() => Recognize.available?.({langs:['en-US'], processLocally:true}))
        .then(state => { local = state === 'available'; })
        .catch(() => { local = false; })
        .then(listen);
    } else {
      listen();
    }
    function stop() {
      stopped = true;
      window.clearTimeout(timer);
      current?.abort();
    }
    window.addEventListener('pagehide', stop);
    return () => {
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, [Recognize, enabled, paused, expires, room.version, room.number, min, max, call, toggle, log]);

  if (!Recognize) return null;
  return <div className={s.voiceBets}>
    <button aria-pressed={enabled} onClick={() => {
      setStatus('');
      toggle(!enabled);
    }}>Voice bets · {enabled ? 'On' : 'Off'}</button>
    <small role="status">{paused && enabled ? 'Paused' : status || 'Say “raise 50” to bet 50 total'}</small>
  </div>;
}
