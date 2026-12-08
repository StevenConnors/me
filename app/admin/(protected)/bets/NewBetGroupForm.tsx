'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import styles from '@/app/admin/admin.module.css';
import { readApiError } from '@/components/trips/api-client';

export function NewBetGroupForm() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [status, setStatus] = useState<{ state: 'idle' | 'saving' } | { state: 'error'; message: string }>({ state: 'idle' });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus({ state: 'saving' });
    const response = await fetch('/api/admin/bet-groups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }).catch(() => null);
    if (!response?.ok) {
      setStatus({ state: 'error', message: await readApiError(response, 'Could not create the group. Try again.') });
      return;
    }
    setName('');
    setStatus({ state: 'idle' });
    router.refresh();
  }

  return (
    <form aria-label="New bet group" className={styles.form} onSubmit={submit}>
      <div className={styles.field}>
        <label htmlFor="bet-group-name">Group name</label>
        <input id="bet-group-name" required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} placeholder="College friends" />
        <span className={styles.fieldHint}>Everyone with the group link can start, join and settle bets in it.</span>
      </div>
      <div className={styles.formFooter}>
        <p className={styles.status} data-state={status.state} role="status">{status.state === 'error' ? status.message : ''}</p>
        <button className={styles.button} type="submit" disabled={status.state === 'saving'}>{status.state === 'saving' ? 'Creating…' : 'Create group and link'}</button>
      </div>
    </form>
  );
}
