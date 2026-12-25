'use client';

import { useState, type ChangeEvent } from 'react';
import { z } from 'zod';

import type { CaptureMetadata } from '@/lib/arts/photo-file';
import { prepareArtPhoto, type PreparedArtPhoto } from '@/lib/client/prepare-art-photo';
import styles from './arts-uploader.module.css';

const UploadResponseSchema = z.object({ photoId: z.string(), mediaAssetId: z.string() });
const ErrorResponseSchema = z.object({ error: z.object({ message: z.string() }) });

type UploadState =
  | { kind: 'waiting' }
  | { kind: 'preparing' }
  | { kind: 'uploading' }
  | { kind: 'new' }
  | { kind: 'duplicate' }
  | { kind: 'failed'; message: string };
type UploadItem = {
  id: string;
  source: File;
  batchId: string;
  prepared?: PreparedArtPhoto;
  state: UploadState;
};

export function ArtsUploader({ onRunningChange }: { onRunningChange: (running: boolean) => void }) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const [running, setRunning] = useState(false);

  const update = (id: string, patch: Partial<Pick<UploadItem, 'prepared' | 'state'>>) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  // One at a time: decoding several full-size photos at once can exhaust memory on a phone.
  const run = async (queue: UploadItem[]) => {
    setRunning(true);
    onRunningChange(true);
    for (const item of queue) {
      try {
        let prepared = item.prepared;
        if (!prepared) {
          update(item.id, { state: { kind: 'preparing' } });
          prepared = await prepareArtPhoto(item.source);
        }
        update(item.id, { prepared, state: { kind: 'uploading' } });
        update(item.id, { state: { kind: await sendArtPhoto(prepared, item.batchId) } });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'The photo could not be uploaded.';
        update(item.id, { state: { kind: 'failed', message } });
      }
    }
    setRunning(false);
    onRunningChange(false);
  };

  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const batchId = `web-${crypto.randomUUID()}`;
    const selected = Array.from(event.target.files ?? []).map((source): UploadItem => ({
      id: crypto.randomUUID(),
      source,
      batchId,
      state: { kind: 'waiting' },
    }));
    event.target.value = '';
    if (!selected.length) return;
    setItems(selected);
    void run(selected);
  };

  const retry = (queue: UploadItem[]) => {
    for (const item of queue) update(item.id, { state: { kind: 'waiting' } });
    void run(queue);
  };

  const failed = items.filter((item) => item.state.kind === 'failed');

  return (
    <section aria-labelledby="arts-upload-heading" className={styles.uploader}>
      <h2 id="arts-upload-heading">Add museum photos</h2>
      <p className={styles.hint}>
        Include wall labels. Photos go to the private Arts inbox, not your photo gallery. Keep this page open until they finish.
      </p>
      <label className={styles.picker} data-disabled={running || undefined}>
        {running ? 'Uploading…' : 'Choose photos'}
        <input accept="image/*" disabled={running} multiple onChange={choose} type="file" />
      </label>
      {items.length ? (
        <>
          <p className={styles.summary} role="status">{summarize(items)}</p>
          {failed.length > 1 && !running ? (
            <button className={styles.retry} onClick={() => retry(failed)} type="button">Retry all failed</button>
          ) : null}
          <ol className={styles.list}>
            {items.map((item, index) => (
              <li data-state={item.state.kind} key={item.id}>
                <span className={styles.name}>{item.source.name}</span>
                <span>{stateLabel(item.state)}</span>
                {item.prepared ? <span className={styles.metadata}>{metadataLabel(item.prepared.metadata)}</span> : null}
                {item.state.kind === 'failed' && !running ? (
                  <button
                    aria-label={`Retry photo ${index + 1}, ${item.source.name}`}
                    className={styles.retry}
                    onClick={() => retry([item])}
                    type="button"
                  >
                    Retry
                  </button>
                ) : null}
              </li>
            ))}
          </ol>
        </>
      ) : null}
    </section>
  );
}

async function sendArtPhoto({ file, metadata }: PreparedArtPhoto, batchId: string): Promise<'new' | 'duplicate'> {
  const body = new FormData();
  body.set('file', file);
  body.set('batchId', batchId);
  if (metadata.takenAt) body.set('takenAt', metadata.takenAt);
  if (metadata.location) {
    body.set('latitude', String(metadata.location.latitude));
    body.set('longitude', String(metadata.location.longitude));
  }

  let response: Response;
  try {
    response = await fetch('/api/admin/arts/uploads', { method: 'POST', body });
  } catch {
    throw new Error('The connection was lost. Retry when you are back online.');
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = ErrorResponseSchema.safeParse(payload);
    throw new Error(`${error.success ? error.data.error.message : 'The server rejected the photo'} (HTTP ${response.status})`);
  }
  if (!UploadResponseSchema.safeParse(payload).success) {
    throw new Error(`The server did not confirm the photo (HTTP ${response.status})`);
  }
  return response.status === 201 ? 'new' : 'duplicate';
}

function summarize(items: UploadItem[]): string {
  const count = (kind: UploadState['kind']) => items.filter((item) => item.state.kind === kind).length;
  const remaining = count('waiting') + count('preparing') + count('uploading');
  return [
    `${count('new')} new`,
    `${count('duplicate')} already uploaded`,
    `${count('failed')} failed`,
    ...(remaining ? [`${remaining} remaining`] : []),
  ].join(', ');
}

function stateLabel(state: UploadState): string {
  switch (state.kind) {
    case 'waiting': return 'Waiting';
    case 'preparing': return 'Converting to JPEG…';
    case 'uploading': return 'Uploading…';
    case 'new': return 'Uploaded';
    case 'duplicate': return 'Already uploaded';
    case 'failed': return state.message;
    default: {
      const exhaustive: never = state;
      return exhaustive;
    }
  }
}

function metadataLabel({ takenAt, location }: CaptureMetadata): string {
  const date = takenAt ? `Date read: ${takenAt.slice(0, 16).replace('T', ' ')}` : 'No date with time zone in file';
  return `${date} · ${location ? 'Location read' : 'No location in file'}`;
}
