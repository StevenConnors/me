'use client';

import { useState, type FormEvent } from 'react';
import { z } from 'zod';

import styles from '@/app/admin/admin.module.css';
import { readApiError } from '@/components/trips/api-client';
import type { BetGroupView, BetSide, BetView } from '@/lib/bets/schemas';
import { BetViewSchema, parseStakeToCents, STAKE_HINT } from '@/lib/bets/schemas';
import { BetCard } from './BetCard';
import board from './bets.module.css';
import { useRememberedName } from './useRememberedName';

const BetResponseSchema = z.object({ bet: BetViewSchema });
type Status = { state: 'idle' | 'saving' } | { state: 'error'; message: string };
type Draft = { title: string; line: string; over: string; under: string; side: BetSide | 'none'; stake: string };
const blankDraft = (): Draft => ({ title: '', line: '', over: 'Over', under: 'Under', side: 'none', stake: '' });

export function BetBoard({ group, initialBets }: { group: BetGroupView; initialBets: BetView[] }) {
  const [bets, setBets] = useState(initialBets);
  const [draft, setDraft] = useState(blankDraft);
  const [status, setStatus] = useState<Status>({ state: 'idle' });
  const [name, setName] = useRememberedName();
  const apiBase = `/api/bets/${group.id}/bets`;
  const update = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  const open = bets.filter((bet) => bet.outcome.kind === 'open');
  const settled = bets.filter((bet) => bet.outcome.kind === 'settled');

  async function createBet(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft.side !== 'none' && parseStakeToCents(draft.stake) === null) {
      setStatus({ state: 'error', message: STAKE_HINT });
      return;
    }
    setStatus({ state: 'saving' });
    const response = await fetch(apiBase, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: draft.title,
        line: draft.line,
        sideLabels: { over: draft.over, under: draft.under },
        createdBy: name,
        openingWager: draft.side === 'none' ? null : { side: draft.side, stake: draft.stake },
      }),
    }).catch(() => null);
    const parsed = response?.ok ? BetResponseSchema.safeParse(await response.json().catch(() => null)) : null;
    if (!parsed?.success) {
      setStatus({ state: 'error', message: await readApiError(response, 'Could not save the bet. Try again.') });
      return;
    }
    setBets((current) => [parsed.data.bet, ...current]);
    setDraft(blankDraft());
    setStatus({ state: 'idle' });
  }

  const replaceBet = (bet: BetView) => setBets((current) => current.map((item) => (item.id === bet.id ? bet : item)));
  const removeBet = (betId: string) => setBets((current) => current.filter((item) => item.id !== betId));
  const card = (bet: BetView) => (
    <BetCard key={bet.id} bet={bet} apiUrl={`${apiBase}/${bet.id}`} name={name} onNameChange={setName} onChange={replaceBet} onDelete={removeBet} />
  );

  return (
    <div className={board.board}>
      <p className={styles.eyebrow}>Friendly bets</p>
      <h1 className={`${styles.title} ${board.wrap}`}>{group.name}</h1>
      <p className={board.lede}>Start a bet, take a side, settle it when you know. Stakes pay at even money: if one side has more in, only the matched amount changes hands.</p>

      <form aria-label="Start a bet" className={`${styles.form} ${board.newBet}`} onSubmit={createBet}>
        <h2 className={board.formTitle}>Start a bet</h2>
        <div className={`${styles.field} ${board.wide}`}>
          <label htmlFor="bet-title">The bet</label>
          <input id="bet-title" required maxLength={120} value={draft.title} onChange={(event) => update({ title: event.target.value })} placeholder="Alex has a kid" />
        </div>
        <div className={`${styles.field} ${board.wide}`}>
          <label htmlFor="bet-line">Line (optional)</label>
          <input id="bet-line" maxLength={60} value={draft.line} onChange={(event) => update({ line: event.target.value })} placeholder="by Dec 31, 2028" />
        </div>
        <div className={styles.field}>
          <label htmlFor="bet-over">First side</label>
          <input id="bet-over" required maxLength={24} value={draft.over} onChange={(event) => update({ over: event.target.value })} />
        </div>
        <div className={styles.field}>
          <label htmlFor="bet-under">Second side</label>
          <input id="bet-under" required maxLength={24} value={draft.under} onChange={(event) => update({ under: event.target.value })} />
        </div>
        <div className={styles.field}>
          <label htmlFor="bet-creator">Your name</label>
          <input id="bet-creator" required maxLength={40} autoComplete="given-name" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className={styles.field}>
          <label htmlFor="bet-side">Your side</label>
          <select id="bet-side" value={draft.side} onChange={(event) => update({ side: event.target.value === 'over' || event.target.value === 'under' ? event.target.value : 'none' })}>
            <option value="none">Not betting yet</option>
            <option value="over">{draft.over || 'First side'}</option>
            <option value="under">{draft.under || 'Second side'}</option>
          </select>
        </div>
        {draft.side !== 'none' ? (
          <div className={styles.field}>
            <label htmlFor="bet-stake">Your stake ($)</label>
            <input id="bet-stake" required inputMode="decimal" maxLength={12} value={draft.stake} onChange={(event) => update({ stake: event.target.value })} placeholder="20" />
          </div>
        ) : null}
        <div className={`${styles.formFooter} ${board.wide}`}>
          <p className={styles.status} data-state={status.state} role="status">{status.state === 'error' ? status.message : ''}</p>
          <button className={styles.button} type="submit" disabled={status.state === 'saving'}>{status.state === 'saving' ? 'Saving…' : 'Start bet'}</button>
        </div>
      </form>

      <section aria-labelledby="open-bets" className={board.section}>
        <h2 id="open-bets" className={board.sectionTitle}>Open bets</h2>
        {open.length ? <div className={board.list}>{open.map(card)}</div> : <p className={styles.empty}>No open bets. Start one above.</p>}
      </section>
      {settled.length ? (
        <section aria-labelledby="settled-bets" className={board.section}>
          <h2 id="settled-bets" className={board.sectionTitle}>Settled</h2>
          <div className={board.list}>{settled.map(card)}</div>
        </section>
      ) : null}
    </div>
  );
}
