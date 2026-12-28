import { useLayoutEffect, useRef, useState } from 'react';
import { spokenBet } from '@/lib/poker/spoken';
import type { TableView } from '@/lib/poker/table';
import type { Send } from './Poker';
import s from './poker.module.css';

// Safari and Chromium still expose the prefixed speech API.
type Recognizer = new () => {
  lang: string;
  onstart: () => void;
  onresult: (event: {resultIndex:number; results:SpeechRecognitionResultList}) => void;
  onerror: (event: {error:string}) => void;
  onend: () => void;
  start(): void;
  abort(): void;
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
};

export function VoiceBets({enabled, toggle, room, send, paused, expires}: Props) {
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
    let current: InstanceType<Recognizer> | undefined;

    function fail() {
      stopped = true;
      toggle(false);
      setStatus('Check microphone access or tap a bet');
    }

    // A single utterance belongs to one snapshot. Never replay a result
    // against a different call price after a new turn or reconnect.
    function listen() {
      if (!Recognize || stopped || document.hidden || Date.now() >= expires) return;
      try {
        const mic = new Recognize();
        current = mic;
        mic.lang = 'en-US';
        mic.onstart = () => {
          if (!stopped && current === mic) setStatus(hint || 'Listening · Fold, call, check or raise 50');
        };
        mic.onresult = event => {
          if (stopped || current !== mic || document.hidden || Date.now() >= expires) return;
          const result = event.results[event.resultIndex];
          if (!result?.isFinal || !result[0]) return;
          const bet = spokenBet(result[0].transcript, {min,max,call});
          if (typeof bet === 'string') {
            hint = bet;
            setStatus(bet);
            return;
          }
          stopped = true;
          submit.current(bet);
        };
        mic.onerror = event => {
          if (!stopped && current === mic && event.error !== 'no-speech') fail();
        };
        mic.onend = () => {
          if (stopped || current !== mic) return;
          current = undefined;
          timer = window.setTimeout(listen, 500);
        };
        mic.start();
      } catch {
        fail();
      }
    }
    setStatus('Starting microphone…');
    listen();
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
  }, [Recognize, enabled, paused, expires, room.version, min, max, call, toggle]);

  if (!Recognize) return null;
  return <div className={s.voiceBets}>
    <button aria-pressed={enabled} onClick={() => {
      setStatus('');
      toggle(!enabled);
    }}>Voice bets · {enabled ? 'On' : 'Off'}</button>
    <small role="status">{paused && enabled ? 'Paused' : status || 'Say “raise 50” to bet 50 total'}</small>
  </div>;
}
