'use client';

import { useRef, useState } from 'react';

import styles from './craps.module.css';

interface SpeechRecognitionEventLike {
  results: {
    [index: number]: {
      [index: number]: {
        transcript: string;
      };
    };
  };
}

interface SpeechRecognitionInstanceLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

interface WindowWithSpeech extends Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

interface DealerBarProps {
  disabled: boolean;
  dealerReply: string | null;
  error: string | null;
  onSendCommand: (command: string) => Promise<void>;
}

const EXAMPLE_COMMANDS = [
  'put 30 on 4',
  '25 pass line',
  '10 hard 8',
  '15 field',
  '60 across',
  'clear my bets',
];

export function DealerBar({
  disabled,
  dealerReply,
  error,
  onSendCommand,
}: DealerBarProps) {
  const [command, setCommand] = useState('');
  const [listening, setListening] = useState(false);
  const [micMessage, setMicMessage] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);

  const submitCommand = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setMicMessage(null);
    await onSendCommand(trimmed);
    setCommand('');
  };

  const toggleVoice = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const w = window as unknown as WindowWithSpeech;
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      setMicMessage(
        'Browser speech recognition is unavailable here — type your bet callout instead.',
      );
      return;
    }

    const recognition = new Ctor();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript ?? '';
      if (transcript) {
        setCommand(transcript);
        void submitCommand(transcript);
      }
    };
    recognition.onerror = () => {
      setListening(false);
      setMicMessage('Could not capture voice — try again or type your bet.');
    };
    recognition.onend = () => {
      setListening(false);
    };

    recognitionRef.current = recognition;
    setMicMessage(null);
    setListening(true);
    recognition.start();
  };

  return (
    <section className={styles.dealerBar} aria-label="AI Voice Dealer">
      <form
        className={styles.dealerForm}
        onSubmit={(e) => {
          e.preventDefault();
          void submitCommand(command);
        }}
      >
        <button
          type="button"
          className={`${styles.micBtn} ${listening ? styles.micBtnActive : ''}`}
          disabled={disabled}
          onClick={toggleVoice}
          aria-pressed={listening}
        >
          {listening ? 'Listening...' : 'Speak Bet'}
        </button>

        <input
          type="text"
          className={styles.input}
          aria-label="Dealer command"
          placeholder='Say or type: "put 30 on 4", "25 pass line", "10 hard 8"...'
          value={command}
          disabled={disabled}
          onChange={(e) => setCommand(e.target.value)}
        />

        <button
          type="submit"
          className={styles.primaryBtn}
          disabled={disabled || command.trim().length === 0}
        >
          Send Bet
        </button>
      </form>

      <div className={styles.quickPrompts}>
        {EXAMPLE_COMMANDS.map((example) => (
          <button
            key={example}
            type="button"
            className={styles.quickPromptBtn}
            disabled={disabled}
            onClick={() => void submitCommand(example)}
          >
            &ldquo;{example}&rdquo;
          </button>
        ))}
      </div>

      {dealerReply ? <div className={styles.alertInfo}>Dealer: {dealerReply}</div> : null}
      {micMessage ? <div className={styles.alertInfo}>{micMessage}</div> : null}
      {error ? (
        <div role="alert" className={styles.alertError}>
          {error}
        </div>
      ) : null}
    </section>
  );
}
