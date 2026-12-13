'use client';

import { useEffect, useState } from 'react';

import type { CrapsRoom } from '@/lib/craps/schemas';

import styles from './craps.module.css';

const PIP_COORDS: Record<number, Array<[number, number]>> = {
  1: [[50, 50]],
  2: [
    [28, 28],
    [72, 72],
  ],
  3: [
    [28, 28],
    [50, 50],
    [72, 72],
  ],
  4: [
    [28, 28],
    [72, 28],
    [28, 72],
    [72, 72],
  ],
  5: [
    [28, 28],
    [72, 28],
    [50, 50],
    [28, 72],
    [72, 72],
  ],
  6: [
    [28, 24],
    [72, 24],
    [28, 50],
    [72, 50],
    [28, 76],
    [72, 76],
  ],
};

function DieFace({ value, rolling }: { value: number; rolling: boolean }) {
  const pips = PIP_COORDS[value] ?? PIP_COORDS[1];
  return (
    <div className={`${styles.dieWrap} ${rolling ? styles.dieRolling : ''}`}>
      <svg
        viewBox="0 0 100 100"
        width="50"
        height="50"
        role="img"
        aria-label={`Die showing ${value}`}
      >
        <defs>
          <linearGradient id="dieGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#dc2626" />
            <stop offset="100%" stopColor="#991b1b" />
          </linearGradient>
        </defs>
        <rect
          x="4"
          y="4"
          width="92"
          height="92"
          rx="18"
          fill="url(#dieGrad)"
          stroke="#fca5a5"
          strokeWidth="3"
        />
        {pips.map(([cx, cy], idx) => (
          <circle key={idx} cx={cx} cy={cy} r="9" fill="#fffdf5" />
        ))}
      </svg>
    </div>
  );
}

interface DiceTrayProps {
  room: CrapsRoom;
  canRoll: boolean;
  isSubmitting: boolean;
  hideUnsettledRoll?: boolean;
  onOpenSetDice: () => void;
  onPassDice: () => void;
}

export function DiceTray({
  room,
  canRoll,
  isSubmitting,
  hideUnsettledRoll = false,
  onOpenSetDice,
  onPassDice,
}: DiceTrayProps) {
  const [animating, setAnimating] = useState(false);
  const lastRoll = hideUnsettledRoll ? null : room.lastRoll;
  const lastRollId = lastRoll?.id ?? null;

  useEffect(() => {
    if (!lastRollId) return;
    setAnimating(true);
    const timer = window.setTimeout(() => setAnimating(false), 520);
    return () => window.clearTimeout(timer);
  }, [lastRollId]);

  const shooter = room.players.find((p) => p.id === room.shooterId);
  const die1 = lastRoll?.die1 ?? 3;
  const die2 = lastRoll?.die2 ?? 4;

  return (
    <section className={styles.diceSection} aria-label="Dice and roll results">
      <div className={styles.dicePair}>
        <DieFace value={die1} rolling={animating} />
        <DieFace value={die2} rolling={animating} />
      </div>

      <div className={styles.rollCenter}>
        {lastRoll ? (
          <div data-testid="last-roll-banner">
            <div className={styles.rollCallout}>
              Roll #{lastRoll.rollNumber}: {lastRoll.total} — {lastRoll.callout}
            </div>
            <div className={styles.rollSub}>
              Shooter: <strong>{lastRoll.shooterName}</strong> • Point:{' '}
              <strong>{room.point ? `ON (${room.point})` : 'OFF (Come-Out)'}</strong> • House{' '}
              <strong>
                {lastRoll.houseDelta >= 0
                  ? `+$${lastRoll.houseDelta}`
                  : `-$${Math.abs(lastRoll.houseDelta)}`}
              </strong>
            </div>
            {lastRoll.playerSummaries.length > 0 ? (
              <div className={styles.payoutRow}>
                {lastRoll.playerSummaries.map((ps) => {
                  const isWin = ps.profit >= 0;
                  return (
                    <span
                      key={ps.playerId}
                      className={isWin ? styles.payoutChipWin : styles.payoutChipLoss}
                      title={ps.details.join(' | ')}
                    >
                      {ps.nickname}: {isWin ? `+$${ps.profit}` : `-$${Math.abs(ps.profit)}`}
                      {ps.returned > 0 ? ` (returned $${ps.returned})` : ''}
                    </span>
                  );
                })}
              </div>
            ) : (
              <div className={styles.rollSub} style={{ marginTop: 4 }}>
                No resolved bets on this roll.
              </div>
            )}
          </div>
        ) : (
          <div>
            <div className={styles.rollCallout}>
              Come-Out Roll — Place your bets!
            </div>
            <div className={styles.rollSub}>
              Current shooter: <strong>{shooter?.nickname ?? 'Host'}</strong> • Min bet:{' '}
              <strong>${room.settings.minBet}</strong>
            </div>
          </div>
        )}
      </div>

      <div className={styles.diceActions}>
        {canRoll ? (
          <button
            type="button"
            className={styles.primaryBtn}
            disabled={isSubmitting}
            onClick={onOpenSetDice}
            data-testid="open-3d-dice-btn"
          >
            {isSubmitting ? 'Rolling...' : 'Shoot Dice (3D)'}
          </button>
        ) : (
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={onOpenSetDice}
            data-testid="open-3d-dice-btn"
          >
            Watch 3D Table
          </button>
        )}
        {canRoll && room.players.filter((p) => p.status === 'seated').length > 1 ? (
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={isSubmitting}
            onClick={onPassDice}
          >
            Pass Dice
          </button>
        ) : null}
      </div>
    </section>
  );
}
