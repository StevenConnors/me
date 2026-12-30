'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { spokenBet, type Bet } from '@/lib/poker/spoken';
import { getRecognizer } from '../VoiceBets';
import { startMoonshineSession, type MoonshineSession } from './moonshine';
import s from './voice-test.module.css';

type Engine = 'moonshine' | 'browser';

type PresetId = 'facing-bet' | 'checked' | 'short-stack';

type LimitsPreset = {
  id: PresetId;
  label: string;
  detail: string;
  limits: { call: number; min: number; max: number };
};

const PRESETS: readonly LimitsPreset[] = [
  { id: 'facing-bet', label: 'Facing bet', detail: 'Call 2 · Raise 4–200', limits: { call: 2, min: 4, max: 200 } },
  { id: 'checked', label: 'Checked to you', detail: 'Check · Bet 2–200', limits: { call: 0, min: 2, max: 200 } },
  { id: 'short-stack', label: 'Short stack', detail: 'Call 20 all-in · No raise', limits: { call: 20, min: 0, max: 0 } },
];

const SAMPLE_PHRASES = [
  'alright I call',
  'okay make it 50',
  "okay I'm out",
  'I might call',
  'should I call?',
];

type ParsedResult =
  | { kind: 'accepted'; label: string; bet: Bet }
  | { kind: 'ignored'; reason: string };

type Entry = {
  time: string;
  engineLabel: string;
  transcript: string;
  parsed: ParsedResult;
  latencyMs: number | null;
};

function formatBet(bet: Bet, call: number): string {
  if (bet.kind === 'fold') return 'FOLD';
  if (bet.kind === 'raise') return 'RAISE TO ' + bet.to;
  return call > 0 ? 'CALL' : 'CHECK';
}

function classify(transcript: string, limits: { call: number; min: number; max: number }): ParsedResult {
  const outcome = spokenBet(transcript, limits);
  if (typeof outcome === 'string') return { kind: 'ignored', reason: outcome };
  return { kind: 'accepted', label: formatBet(outcome, limits.call), bet: outcome };
}

function formatTime(): string {
  const now = new Date();
  return now.toTimeString().slice(0, 8);
}

export default function VoiceTest() {
  const [engine, setEngine] = useState<Engine>('moonshine');
  const [presetId, setPresetId] = useState<PresetId>('facing-bet');
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState('Idle · Tap Start listening');
  const [partial, setPartial] = useState('');
  const [error, setError] = useState('');
  const [latest, setLatest] = useState<Entry | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [manualPhrase, setManualPhrase] = useState('');
  const [copied, setCopied] = useState(false);
  const [capabilities, setCapabilities] = useState({ webgpu: false, speechApi: false });

  const activePreset = PRESETS.find(p => p.id === presetId) ?? PRESETS[0];
  const limitsRef = useRef(activePreset.limits);
  limitsRef.current = activePreset.limits;

  const stopRef = useRef<(() => void) | null>(null);
  const runIdRef = useRef(0);

  useEffect(() => {
    setCapabilities({
      webgpu: typeof navigator !== 'undefined' && 'gpu' in navigator,
      speechApi: typeof window !== 'undefined' && Boolean(getRecognizer()),
    });
  }, []);

  const stopActive = useCallback(() => {
    runIdRef.current++;
    stopRef.current?.();
    stopRef.current = null;
    setListening(false);
    setPartial('');
    setStatus('Idle · Tap Start listening');
  }, []);

  useEffect(() => stopActive, [stopActive]);

  const recordTranscript = useCallback((transcript: string, engineLabel: string, latencyMs: number | null) => {
    const entry: Entry = {
      time: formatTime(),
      engineLabel,
      transcript,
      parsed: classify(transcript, limitsRef.current),
      latencyMs,
    };
    setLatest(entry);
    setEntries(previous => [...previous.slice(-49), entry]);
  }, []);

  const startBrowserEngine = useCallback((runId: number) => {
    const Recognize = getRecognizer();
    if (!Recognize) {
      setError('Browser SpeechRecognition is not available in this browser.');
      setListening(false);
      setStatus('Unavailable');
      return;
    }

    let stopped = false;
    let local = false;
    let timer = 0;
    let current: InstanceType<typeof Recognize> | undefined;
    let speechEndedAt = 0;

    const cleanup = () => {
      stopped = true;
      window.clearTimeout(timer);
      try {
        current?.abort();
      } catch {
        // Ignore abort errors on already-ended recognizers.
      }
      current = undefined;
    };
    stopRef.current = cleanup;

    const listen = () => {
      if (stopped || runIdRef.current !== runId) return;
      try {
        const mic = new Recognize();
        current = mic;
        mic.lang = 'en-US';
        if (local) mic.processLocally = true;
        mic.onstart = () => {
          if (stopped || current !== mic) return;
          speechEndedAt = 0;
          setStatus(local ? 'Listening (Browser · on device)' : 'Listening (Browser)');
        };
        mic.onspeechend = () => {
          if (stopped || current !== mic) return;
          speechEndedAt = performance.now();
        };
        mic.onresult = event => {
          if (stopped || current !== mic) return;
          const result = event.results[event.resultIndex];
          if (!result?.[0]) return;
          const text = result[0].transcript;
          if (!result.isFinal) {
            setPartial(text);
            return;
          }
          setPartial('');
          const latencyMs = speechEndedAt > 0 ? Math.round(performance.now() - speechEndedAt) : null;
          speechEndedAt = 0;
          recordTranscript(text, local ? 'Browser (on device)' : 'Browser', latencyMs);
        };
        mic.onnomatch = () => {
          if (!stopped && current === mic) setStatus('Listening · No match');
        };
        mic.onerror = event => {
          if (stopped || current !== mic) return;
          if (event.error === 'no-speech') {
            timer = window.setTimeout(listen, 150);
            return;
          }
          if (event.error === 'not-allowed' || event.error === 'audio-capture') {
            cleanup();
            stopRef.current = null;
            setListening(false);
            setStatus('Idle');
            setError('Microphone access denied. Check Safari microphone permissions and retry.');
            return;
          }
          if (event.error === 'network' || event.error === 'aborted') {
            setStatus('Reconnecting browser speech…');
            timer = window.setTimeout(listen, 350);
            return;
          }
          cleanup();
          stopRef.current = null;
          setListening(false);
          setStatus('Idle');
          setError('Browser speech error: ' + event.error);
        };
        mic.onend = () => {
          if (stopped || current !== mic) return;
          current = undefined;
          timer = window.setTimeout(listen, 150);
        };
        mic.start();
      } catch {
        cleanup();
        stopRef.current = null;
        setListening(false);
        setStatus('Idle');
        setError('Could not start browser SpeechRecognition.');
      }
    };

    setStatus('Starting browser SpeechRecognition…');
    if (Recognize.available && 'processLocally' in Recognize.prototype) {
      Promise.resolve()
        .then(() => Recognize.available?.({ langs: ['en-US'], processLocally: true }))
        .then(state => { local = state === 'available'; })
        .catch(() => { local = false; })
        .then(listen);
    } else {
      listen();
    }
  }, [recordTranscript]);

  const startMoonshineEngine = useCallback(async (runId: number) => {
    const controller = new AbortController();
    let session: MoonshineSession | undefined;
    stopRef.current = () => {
      controller.abort();
      session?.stop();
    };

    try {
      session = await startMoonshineSession({
        signal: controller.signal,
        onStatus: next => {
          if (!controller.signal.aborted && runIdRef.current === runId) setStatus(next);
        },
        onPartial: text => {
          if (!controller.signal.aborted && runIdRef.current === runId) setPartial(text);
        },
        onCommit: (text, latencyMs) => {
          if (!controller.signal.aborted && runIdRef.current === runId) {
            recordTranscript(text, 'Moonshine Tiny', latencyMs);
          }
        },
        onError: message => {
          if (controller.signal.aborted || runIdRef.current !== runId) return;
          setError(message);
          controller.abort();
          session?.stop();
          stopRef.current = null;
          setListening(false);
          setStatus('Idle');
        },
      });
      if (controller.signal.aborted || runIdRef.current !== runId) {
        session.stop();
      }
    } catch (err) {
      if (controller.signal.aborted || runIdRef.current !== runId) return;
      stopRef.current = null;
      setListening(false);
      setStatus('Idle');
      setError(err instanceof Error ? err.message : 'Failed to start Moonshine Tiny.');
    }
  }, [recordTranscript]);

  const handleToggleListening = () => {
    if (listening) {
      stopActive();
      return;
    }
    setError('');
    setListening(true);
    const runId = ++runIdRef.current;
    if (engine === 'moonshine') {
      void startMoonshineEngine(runId);
    } else {
      startBrowserEngine(runId);
    }
  };

  const handleEngineChange = (next: Engine) => {
    if (next === engine) return;
    stopActive();
    setError('');
    setEngine(next);
  };

  const handleManualTest = (phrase: string) => {
    const trimmed = phrase.trim();
    if (!trimmed) return;
    recordTranscript(trimmed, 'Manual test', 0);
  };

  const logText = entries
    .map(entry => {
      const outcome = entry.parsed.kind === 'accepted'
        ? entry.parsed.label
        : 'Ignored (' + entry.parsed.reason + ')';
      const latency = entry.latencyMs !== null ? ' · ' + entry.latencyMs + ' ms' : '';
      return `[${entry.time}] ${entry.engineLabel}${latency} · "${entry.transcript}" → ${outcome}`;
    })
    .join('\n');

  const handleCopyLog = async () => {
    if (!logText || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(logText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be blocked in non-focused tabs.
    }
  };

  return (
    <div className={s.wrap}>
      <header className={s.header}>
        <div>
          <p className={s.eyebrow}>Poker STT Sandbox</p>
          <h1 className={s.title}>Voice Bet STT</h1>
        </div>
        <Link className={s.backLink} href="/poker">Back to table</Link>
      </header>

      <p className={s.meta}>
        Device: {capabilities.webgpu ? 'WebGPU ready' : 'WASM CPU'} ·{' '}
        {capabilities.speechApi ? 'SpeechRecognition available' : 'No SpeechRecognition API'}
      </p>

      <section className={s.card} aria-label="Speech engine">
        <span className={s.label}>Engine</span>
        <div className={s.radioGrid} role="radiogroup" aria-label="Speech engine">
          <button
            type="button"
            role="radio"
            aria-checked={engine === 'moonshine'}
            className={s.choice}
            data-selected={engine === 'moonshine'}
            onClick={() => handleEngineChange('moonshine')}
          >
            <strong>Moonshine Tiny</strong>
            <span>On-device ONNX · ~30 MB first load</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={engine === 'browser'}
            className={s.choice}
            data-selected={engine === 'browser'}
            onClick={() => handleEngineChange('browser')}
          >
            <strong>Browser SpeechRecognition</strong>
            <span>Native Safari / Chrome STT</span>
          </button>
        </div>

        <button
          type="button"
          className={s.micButton}
          aria-pressed={listening}
          data-listening={listening}
          onClick={handleToggleListening}
        >
          {listening ? 'Stop listening' : 'Start listening'}
        </button>

        <p className={s.status} role="status">{status}</p>
        {partial && <p className={s.partial}>Interim: “{partial}”</p>}
        {error && <p className={s.error} role="alert">{error}</p>}
      </section>

      <section className={s.card} aria-label="Latest result">
        <span className={s.label}>Latest result</span>
        {latest ? (
          <div className={s.resultBox}>
            <div className={s.resultTop}>
              <span className={s.badge} data-kind={latest.parsed.kind}>
                {latest.parsed.kind === 'accepted' ? latest.parsed.label : 'Ignored'}
              </span>
              <span className={s.resultMeta}>
                {latest.engineLabel}
                {latest.latencyMs !== null ? ` · ${latest.latencyMs} ms` : ''}
              </span>
            </div>
            <p className={s.transcript}>“{latest.transcript}”</p>
            {latest.parsed.kind === 'ignored' && (
              <p className={s.reason}>{latest.parsed.reason}</p>
            )}
          </div>
        ) : (
          <p className={s.empty}>Say “alright I call”, “okay make it 50”, or “okay I’m out”.</p>
        )}
      </section>

      <section className={s.card} aria-label="Mock table limits">
        <span className={s.label}>Mock table state</span>
        <div className={s.presetList} role="radiogroup" aria-label="Mock table limits">
          {PRESETS.map(preset => (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={preset.id === presetId}
              className={s.choice}
              data-selected={preset.id === presetId}
              onClick={() => setPresetId(preset.id)}
            >
              <strong>{preset.label}</strong>
              <span>{preset.detail}</span>
            </button>
          ))}
        </div>
      </section>

      <section className={s.card} aria-label="Manual phrase tester">
        <label className={s.label} htmlFor="phrase-input">Test a phrase</label>
        <form
          className={s.manualForm}
          onSubmit={event => {
            event.preventDefault();
            handleManualTest(manualPhrase);
          }}
        >
          <input
            id="phrase-input"
            type="text"
            className={s.input}
            value={manualPhrase}
            onChange={event => setManualPhrase(event.target.value)}
            placeholder="alright I call"
          />
          <button type="submit" className={s.smallButton}>Test</button>
        </form>
        <div className={s.chips}>
          {SAMPLE_PHRASES.map(phrase => (
            <button
              key={phrase}
              type="button"
              className={s.chip}
              onClick={() => {
                setManualPhrase(phrase);
                handleManualTest(phrase);
              }}
            >
              {phrase}
            </button>
          ))}
        </div>
      </section>

      <section className={s.card} aria-label="Transcript log">
        <div className={s.logHeader}>
          <span className={s.label}>Transcript log ({entries.length})</span>
          <div className={s.logActions}>
            <button type="button" className={s.smallButton} onClick={handleCopyLog} disabled={!entries.length}>
              {copied ? 'Copied' : 'Copy log'}
            </button>
            <button type="button" className={s.smallButton} onClick={() => setEntries([])} disabled={!entries.length}>
              Clear log
            </button>
          </div>
        </div>
        <textarea
          readOnly
          rows={6}
          aria-label="Transcript log"
          className={s.log}
          value={logText}
          placeholder="Transcripts, latencies and parsed bets appear here."
        />
      </section>
    </div>
  );
}
