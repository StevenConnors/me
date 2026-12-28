import { useEffect, useRef, useState } from 'react';
import type { CallStatus, Listener } from './call';
import s from './poker.module.css';

function RemoteAudio({listener}: {listener: Listener}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const player = audio.current;
    if (!player) return;
    player.srcObject = listener.stream;
    void player.play().catch(() => setBlocked(true));
    return () => { player.srcObject = null; };
  }, [listener.stream]);
  return <>
    <audio ref={audio} aria-label={listener.name} onPlaying={() => setBlocked(false)} />
    {blocked && <button className={s.toast} onClick={() => audio.current?.play().catch(() => {})}>
      Hear {listener.name}
    </button>}
  </>;
}

export default function Voice({id}: {id: string}) {
  const [status, setStatus] = useState<CallStatus | null>(null);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState('');
  const mic = useRef<MediaStreamTrack | null>(null);
  const hangUp = useRef<(() => void) | null>(null);
  const attempt = useRef(0);

  function leave() {
    attempt.current++;
    hangUp.current?.();
    hangUp.current = null;
    mic.current?.stop();
    mic.current = null;
    setStatus(null);
  }
  useEffect(() => leave, []);

  async function join() {
    const current = ++attempt.current;
    setError('');
    setMuted(false);
    setStatus({listeners: [], connecting: true});
    try {
      const stream = await navigator.mediaDevices.getUserMedia({audio: true});
      if (attempt.current !== current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      mic.current = stream.getAudioTracks()[0];
      const {startCall} = await import('./call');
      if (attempt.current !== current) return;
      hangUp.current = startCall(id, stream, setStatus, message => {
        if (attempt.current !== current) return;
        setStatus(null);
        setError(message);
        mic.current = null;
        hangUp.current = null;
      });
    } catch {
      if (attempt.current !== current) return;
      leave();
      setError('Voice unavailable. Check microphone access and retry.');
    }
  }

  return <div className={s.voice} data-calling={!!status}>
    {status ? <>
      <button aria-label={muted ? 'Unmute microphone' : 'Mute microphone'} data-muted={muted}
        disabled={!mic.current} onClick={() => {
          if (!mic.current) return;
          mic.current.enabled = muted;
          setMuted(!muted);
        }}>
        {muted ? 'Unmute' : 'Mute'} · {status.connecting ? '…' : status.listeners.length + 1}
      </button>
      <button aria-label="Leave voice" onClick={leave}>End</button>
      {status.listeners.map(listener => <RemoteAudio key={listener.id} listener={listener} />)}
    </> : <button aria-label="Join voice" onClick={join}>Voice</button>}
    {error && <button className={s.toast} role="alert" onClick={() => setError('')}>{error} ×</button>}
  </div>;
}
