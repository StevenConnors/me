const MOONSHINE_CDN_URL = 'https://cdn.jsdelivr.net/npm/@moonshine-ai/moonshine-js@0.1.29/dist/moonshine.min.js';

export type MoonshineCallbacks = {
  onModelLoadStarted?: () => void;
  onModelLoaded?: () => void;
  onTranscribeStarted?: () => void;
  onTranscribeStopped?: () => void;
  onSpeechStart?: () => void;
  onSpeechEnd?: () => void;
  onTranscriptionUpdated?: (text: string) => void;
  onTranscriptionCommitted?: (text: string) => void;
  onError?: (error: unknown) => void;
};

type MoonshineTranscriberInstance = {
  sttModel?: { getLatency?: () => number };
  audioContext?: { state?: string; close?: () => Promise<void> };
  attachStream(stream: MediaStream): void;
  start(): Promise<void>;
  stop(): void;
};

type MoonshineModule = {
  Transcriber: new (
    modelURL: string,
    callbacks: MoonshineCallbacks,
    useVAD?: boolean,
    precision?: string,
  ) => MoonshineTranscriberInstance;
};

function isMoonshineModule(value: unknown): value is MoonshineModule {
  return typeof value === 'object' && value !== null && 'Transcriber' in value && typeof value.Transcriber === 'function';
}

let cachedModule: Promise<MoonshineModule> | undefined;

export function loadMoonshine(): Promise<MoonshineModule> {
  if (!cachedModule) {
    cachedModule = import(/* webpackIgnore: true */ MOONSHINE_CDN_URL).then(mod => {
      if (!isMoonshineModule(mod)) {
        cachedModule = undefined;
        throw new Error('Unexpected Moonshine module export');
      }
      return mod;
    }).catch(error => {
      cachedModule = undefined;
      throw error;
    });
  }
  return cachedModule;
}

export type MoonshineSession = {
  stop(): void;
};

export async function startMoonshineSession(callbacks: {
  signal?: AbortSignal;
  onStatus: (status: string) => void;
  onPartial: (text: string) => void;
  onCommit: (text: string, latencyMs: number | null) => void;
  onError: (message: string) => void;
}): Promise<MoonshineSession> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Microphone capture is not supported in this browser.');
  }
  if (callbacks.signal?.aborted) {
    return { stop() {} };
  }

  callbacks.onStatus('Requesting microphone…');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        autoGainControl: true,
        noiseSuppression: true,
      },
    });
  } catch {
    throw new Error('Microphone access denied. Check Safari microphone permissions and retry.');
  }

  let stopped = false;
  let transcriber: MoonshineTranscriberInstance | undefined;
  let speechEndedAt = 0;

  const stopTracks = () => {
    for (const track of stream.getTracks()) track.stop();
  };

  const teardown = () => {
    if (stopped) return;
    stopped = true;
    callbacks.signal?.removeEventListener('abort', teardown);
    try {
      transcriber?.stop();
    } catch {
      // Ignore teardown errors when audio graph is already closed.
    }
    const audioContext = transcriber?.audioContext;
    if (audioContext?.close && audioContext.state !== 'closed') {
      void audioContext.close().catch(() => {});
    }
    stopTracks();
  };

  if (callbacks.signal?.aborted) {
    teardown();
    return { stop() {} };
  }
  callbacks.signal?.addEventListener('abort', teardown, { once: true });

  try {
    callbacks.onStatus('Downloading Moonshine Tiny (~30 MB first time)…');
    const { Transcriber } = await loadMoonshine();
    if (stopped) {
      teardown();
      return { stop() {} };
    }

    transcriber = new Transcriber(
      'model/tiny',
      {
        onModelLoadStarted: () => {
          if (!stopped) callbacks.onStatus('Loading Moonshine Tiny ONNX model…');
        },
        onModelLoaded: () => {
          if (!stopped) callbacks.onStatus('Model ready · Starting VAD…');
        },
        onTranscribeStarted: () => {
          if (!stopped) callbacks.onStatus('Listening (Moonshine Tiny)');
        },
        onTranscribeStopped: () => {
          if (!stopped) callbacks.onStatus('Stopped');
        },
        onSpeechStart: () => {
          if (!stopped) callbacks.onStatus('Hearing speech…');
        },
        onSpeechEnd: () => {
          speechEndedAt = performance.now();
          if (!stopped) callbacks.onStatus('Transcribing…');
        },
        onTranscriptionUpdated: text => {
          if (!stopped && text) callbacks.onPartial(text);
        },
        onTranscriptionCommitted: text => {
          if (stopped || !text.trim()) return;
          const modelLatency = transcriber?.sttModel?.getLatency?.();
          const wallLatency = speechEndedAt > 0 ? Math.round(performance.now() - speechEndedAt) : null;
          const latencyMs = typeof modelLatency === 'number' && Number.isFinite(modelLatency) && modelLatency > 0
            ? Math.round(modelLatency)
            : wallLatency;
          speechEndedAt = 0;
          callbacks.onPartial('');
          callbacks.onStatus('Listening (Moonshine Tiny)');
          callbacks.onCommit(text.trim(), latencyMs);
        },
        onError: error => {
          if (stopped) return;
          const detail = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Moonshine error';
          callbacks.onError(detail);
        },
      },
      true,
      'quantized',
    );

    if (stopped) {
      teardown();
      return { stop() {} };
    }
    transcriber.attachStream(stream);
    await transcriber.start();
    if (stopped) {
      teardown();
    }
  } catch (error) {
    teardown();
    throw error instanceof Error ? error : new Error('Failed to start Moonshine Tiny.');
  }

  return { stop: teardown };
}
