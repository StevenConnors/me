'use client';

import Image from 'next/image';
import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import styles from './arts-inbox.module.css';

const PhotoListSchema = z.object({
  hasMore: z.boolean(),
  photos: z.array(z.object({
    photoId: z.string(),
    filename: z.string().optional(),
    imageUrl: z.string(),
    takenAt: z.string().optional(),
  })),
});
const InboxSchema = z.object({ waiting: PhotoListSchema, skipped: PhotoListSchema });
type PhotoList = z.infer<typeof PhotoListSchema>;

export function ArtsInbox({ uploading }: { uploading: boolean }) {
  const [inbox, setInbox] = useState<z.infer<typeof InboxSchema> | null>(null);
  const [failed, setFailed] = useState(false);
  const latestRequest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latestRequest.current;
    try {
      const response = await fetch('/api/admin/arts/photos', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const next = InboxSchema.parse(await response.json());
      if (request !== latestRequest.current) return;
      setInbox(next);
      setFailed(false);
    } catch {
      if (request === latestRequest.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (!uploading) void load();
  }, [load, uploading]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') void load();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load]);

  return (
    <section aria-labelledby="arts-waiting-heading" className={styles.inbox}>
      <h2 id="arts-waiting-heading">
        Waiting for identification{inbox && !failed ? ` (${countLabel(inbox.waiting)})` : ''}
      </h2>
      {failed ? (
        <p className={styles.error} role="alert">
          Your uploaded photos could not be loaded.{' '}
          <button className={styles.reload} onClick={() => void load()} type="button">Try again</button>
        </p>
      ) : null}
      {!failed && !inbox ? <p className={styles.hint}>Loading uploaded photos…</p> : null}
      {!failed && inbox ? (
        <>
          <p className={styles.hint}>{waitingMessage(inbox.waiting, uploading)}</p>
          <PhotoGrid label="Waiting photos" list={inbox.waiting} />
          {inbox.skipped.photos.length ? (
            <details className={styles.skipped}>
              <summary>Skipped by Devin ({countLabel(inbox.skipped)})</summary>
              <p className={styles.hint}>Devin did not use these in a draft, usually because they are not art.</p>
              <PhotoGrid label="Skipped photos" list={inbox.skipped} />
            </details>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function PhotoGrid({ label, list }: { label: string; list: PhotoList }) {
  if (!list.photos.length) return null;
  return (
    <ul aria-label={label} className={styles.grid}>
      {list.photos.map((photo) => {
        const name = photo.filename ?? 'Uploaded photo';
        return (
          <li key={photo.photoId}>
            <Image alt={name} height={160} loading="lazy" src={photo.imageUrl} unoptimized width={160} />
            <span>{name}</span>
            {photo.takenAt ? <span className={styles.date}>{photo.takenAt.slice(0, 10)}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}

function countLabel({ hasMore, photos }: PhotoList): string {
  return `${photos.length}${hasMore ? '+' : ''}`;
}

function waitingMessage(waiting: PhotoList, uploading: boolean): string {
  if (uploading) return 'Photos are still uploading. Keep this page open.';
  if (!waiting.photos.length) return 'Nothing is waiting.';
  return 'These photos are saved, so you can leave this page. Run identification in Devin to turn them into drafts.';
}
