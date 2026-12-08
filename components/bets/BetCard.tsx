'use client';

import { useId, useState, type FormEvent } from 'react';
import { z } from 'zod';

import styles from '@/app/admin/admin.module.css';
import { readApiError } from '@/components/trips/api-client';
import { formatDollars, settleBet, sideTotal } from '@/lib/bets/payouts';
import { BetViewSchema, parseStakeToCents, STAKE_HINT, type BetAction, type BetResult, type BetSide, type BetView } from '@/lib/bets/schemas';
import board from './bets.module.css';

const BetResponseSchema = z.object({ bet: BetViewSchema });
type Status = { state: 'idle' | 'saving' } | { state: 'error'; message: string };
/** What the client sends; the server parses the stake text into cents. */
type ActionBody = Exclude<BetAction, { action: 'join' }> | { action: 'join'; name: string; side: BetSide; stake: string };
const SIDES = ['over', 'under'] as const;

function resultText(bet: BetView, result: BetResult) {
  return result === 'push' ? 'Push: no winner, nobody pays' : `${bet.sideLabels[result]} won`;
}

type Props = {
  bet: BetView;
  apiUrl: string;
  name: string;
  onNameChange: (name: string) => void;
  onChange: (bet: BetView) => void;
  onDelete: (betId: string) => void;
};

export function BetCard({ bet, apiUrl, name, onNameChange, onChange, onDelete }: Props) {
  const id = useId();
  const [stake, setStake] = useState('');
  const [settling, setSettling] = useState(false);
  const [result, setResult] = useState<BetResult>('over');
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState<Status>({ state: 'idle' });
  const isOpen = bet.outcome.kind === 'open';

  async function send(body: ActionBody, fallback: string): Promise<boolean> {
    setStatus({ state: 'saving' });
    const response = await fetch(apiUrl, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const parsed = response?.ok ? BetResponseSchema.safeParse(await response.json().catch(() => null)) : null;
    if (!parsed?.success) {
      setStatus({ state: 'error', message: await readApiError(response, fallback) });
      return false;
    }
    onChange(parsed.data.bet);
    setStatus({ state: 'idle' });
    return true;
  }

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null;
    const side = SIDES.find((value) => submitter instanceof HTMLButtonElement && submitter.value === value);
    if (!side) return;
    if (parseStakeToCents(stake) === null) {
      setStatus({ state: 'error', message: STAKE_HINT });
      return;
    }
    if (await send({ action: 'join', name, side, stake }, 'Could not place the wager. Try again.')) setStake('');
  }

  async function settle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await send({ action: 'settle', result, reason, expectedVersion: bet.version }, 'Could not settle the bet. Try again.')) {
      setSettling(false);
      setReason('');
    }
  }

  async function deleteBet() {
    if (!window.confirm(`Delete "${bet.title}" and all its wagers?`)) return;
    setStatus({ state: 'saving' });
    const response = await fetch(`${apiUrl}?version=${bet.version}`, { method: 'DELETE' }).catch(() => null);
    if (response?.ok) {
      onDelete(bet.id);
      return;
    }
    setStatus({ state: 'error', message: await readApiError(response, 'Could not delete the bet. Try again.') });
  }

  const payments = bet.outcome.kind === 'settled' ? settleBet(bet.wagers, bet.outcome.result) : [];
  const busy = status.state === 'saving';

  return (
    <article aria-label={bet.title} className={board.card} data-state={bet.outcome.kind}>
      <header className={board.cardHeader}>
        <h3 className={board.cardTitle}>{bet.title}</h3>
        {bet.line ? <p className={board.line}>{bet.line}</p> : null}
        <p className={board.meta}>Started by {bet.createdBy}</p>
      </header>

      <div className={board.sides}>
        {SIDES.map((side) => {
          const wagers = bet.wagers.filter((wager) => wager.side === side);
          const won = bet.outcome.kind === 'settled' && bet.outcome.result === side;
          return (
            <section key={side} aria-label={bet.sideLabels[side]} className={board.side} data-won={won}>
              <h4 className={board.sideTitle}>
                <span>{bet.sideLabels[side]}</span>
                <span>{formatDollars(sideTotal(bet.wagers, side))}</span>
              </h4>
              {wagers.length ? (
                <ul className={board.wagers}>
                  {wagers.map((wager) => (
                    <li key={wager.id}>
                      <span className={board.wrap}>{wager.name}</span>
                      <span className={board.stake}>
                        {formatDollars(wager.stakeCents)}
                        {isOpen ? (
                          <button className={styles.quietButton} type="button" disabled={busy} aria-label={`Remove ${wager.name}'s ${formatDollars(wager.stakeCents)} on ${bet.sideLabels[side]}`} onClick={() => void send({ action: 'remove-wager', wagerId: wager.id }, 'Could not remove the wager. Try again.')}>
                            Remove
                          </button>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : <p className={board.meta}>Nobody yet</p>}
            </section>
          );
        })}
      </div>

      {bet.outcome.kind === 'settled' ? (
        <div className={board.result}>
          <p className={board.resultTitle}>{resultText(bet, bet.outcome.result)}</p>
          {bet.outcome.reason ? <p className={board.reason}>{bet.outcome.reason}</p> : null}
          {payments.length ? (
            <ul aria-label="Payouts" className={board.payments}>
              {payments.map((payment) => <li key={`${payment.from}-${payment.to}`}>{payment.from} pays {payment.to} {formatDollars(payment.amountCents)}</li>)}
            </ul>
          ) : bet.outcome.result !== 'push' ? <p className={board.meta}>Nobody took the other side, so nobody pays.</p> : null}
        </div>
      ) : null}

      {isOpen && !settling ? (
        <form aria-label={`Join ${bet.title}`} className={board.join} onSubmit={join}>
          <div className={styles.field}>
            <label htmlFor={`${id}-name`}>Your name</label>
            <input id={`${id}-name`} required maxLength={40} autoComplete="given-name" value={name} onChange={(event) => onNameChange(event.target.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor={`${id}-stake`}>Stake ($)</label>
            <input id={`${id}-stake`} required inputMode="decimal" maxLength={12} value={stake} onChange={(event) => setStake(event.target.value)} placeholder="20" />
          </div>
          <div className={board.takeButtons}>
            {SIDES.map((side) => (
              <button key={side} className={styles.button} type="submit" name="side" value={side} disabled={busy}>Take {bet.sideLabels[side]}</button>
            ))}
          </div>
        </form>
      ) : null}

      {isOpen && settling ? (
        <form aria-label={`Settle ${bet.title}`} className={board.settle} onSubmit={settle}>
          <fieldset className={board.choices}>
            <legend>Who won?</legend>
            {([...SIDES, 'push'] as const).map((value) => (
              <label key={value}>
                <input type="radio" name={`${id}-result`} value={value} checked={result === value} onChange={() => setResult(value)} />
                {value === 'push' ? 'Push (no winner)' : bet.sideLabels[value]}
              </label>
            ))}
          </fieldset>
          <div className={styles.field}>
            <label htmlFor={`${id}-reason`}>Reason (optional)</label>
            <textarea id={`${id}-reason`} maxLength={280} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Baby born March 3, 2027" />
          </div>
          <div className={styles.actionGroup}>
            <button className={styles.quietButton} type="button" onClick={() => setSettling(false)}>Cancel</button>
            <button className={styles.button} type="submit" disabled={busy}>Settle bet</button>
          </div>
        </form>
      ) : null}

      <footer className={board.cardFooter}>
        <p className={styles.status} data-state={status.state} role="status">{status.state === 'error' ? status.message : ''}</p>
        <div className={styles.actionGroup}>
          {isOpen && !settling ? <button className={styles.quietButton} type="button" onClick={() => setSettling(true)}>Settle</button> : null}
          {!isOpen ? <button className={styles.quietButton} type="button" disabled={busy} onClick={() => void send({ action: 'reopen', expectedVersion: bet.version }, 'Could not reopen the bet. Try again.')}>Reopen</button> : null}
          <button className={styles.quietButton} type="button" disabled={busy} onClick={() => void deleteBet()}>Delete bet</button>
        </div>
      </footer>
    </article>
  );
}
