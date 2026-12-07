'use client';

import type { Bet, BetType, CrapsRoom, Player } from '@/lib/craps/schemas';

import styles from './craps.module.css';

interface CrapsBoardProps {
  room: CrapsRoom;
  selectedChip: number;
  disabled: boolean;
  onPlaceBet: (betType: BetType) => void;
}

const PLACE_BETS: Array<{ type: BetType; num: number; odds: string }> = [
  { type: 'place_4', num: 4, odds: '9:5' },
  { type: 'place_5', num: 5, odds: '7:5' },
  { type: 'place_6', num: 6, odds: '7:6' },
  { type: 'place_8', num: 8, odds: '7:6' },
  { type: 'place_9', num: 9, odds: '7:5' },
  { type: 'place_10', num: 10, odds: '9:5' },
];

const PROP_BETS: Array<{
  type: BetType;
  label: string;
  odds: string;
  category: 'hardways' | 'props';
}> = [
  { type: 'hard_4', label: 'Hard 4', odds: '7:1', category: 'hardways' },
  { type: 'hard_6', label: 'Hard 6', odds: '9:1', category: 'hardways' },
  { type: 'hard_8', label: 'Hard 8', odds: '9:1', category: 'hardways' },
  { type: 'hard_10', label: 'Hard 10', odds: '7:1', category: 'hardways' },
  { type: 'any_7', label: 'Any 7', odds: '4:1', category: 'props' },
  { type: 'any_craps', label: 'Any Craps', odds: '7:1', category: 'props' },
  { type: 'horn', label: 'Horn', odds: '2/3/11/12', category: 'props' },
];

function ChipStacks({
  bets,
  playersById,
}: {
  bets: Bet[];
  playersById: Map<string, Player>;
}) {
  if (bets.length === 0) return null;
  return (
    <div className={styles.chipStackList}>
      {bets.map((bet) => {
        const player = playersById.get(bet.playerId);
        const color = player?.color ?? '#2563eb';
        const name = player?.nickname ?? 'Player';
        const suffix = bet.comePoint ? ` (${bet.comePoint})` : '';
        return (
          <span
            key={bet.id}
            className={styles.chipTag}
            style={{ backgroundColor: color }}
            title={`${name}: $${bet.amount}${suffix}`}
          >
            {name} ${bet.amount}
            {suffix}
          </span>
        );
      })}
    </div>
  );
}

export function CrapsBoard({
  room,
  selectedChip,
  disabled,
  onPlaceBet,
}: CrapsBoardProps) {
  const playersById = new Map(room.players.map((p) => [p.id, p]));
  const enabled = room.settings.enabledBets;

  const betsFor = (type: BetType) => room.bets.filter((b) => b.type === type);

  return (
    <section className={styles.felt} aria-label="Craps table layout">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 10,
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div className={styles.feltSectionTitle} style={{ margin: 0 }}>
          Place Numbers — Tap any box to bet ${selectedChip}
        </div>
        {room.phase === 'come_out' ? (
          <span className={styles.puckOff}>PUCK OFF</span>
        ) : (
          <span className={styles.puckOn}>POINT ON: {room.point}</span>
        )}
      </div>

      {/* Place numbers 4, 5, 6, 8, 9, 10 */}
      {enabled.place ? (
        <div className={styles.placeGrid}>
          {PLACE_BETS.map((pb) => {
            const isPoint = room.phase === 'point' && room.point === pb.num;
            return (
              <button
                key={pb.type}
                type="button"
                className={styles.betZone}
                data-testid={`bet-zone-${pb.type.replace('_', '-')}`}
                disabled={disabled}
                onClick={() => onPlaceBet(pb.type)}
              >
                {isPoint ? <span className={styles.puckOn}>ON</span> : null}
                <span className={styles.betZoneNumber}>{pb.num}</span>
                <span className={styles.betZoneOdds}>Pays {pb.odds}</span>
                <ChipStacks bets={betsFor(pb.type)} playersById={playersById} />
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Come / Don't Come / Field */}
      {enabled.come || enabled.field ? (
        <div className={styles.midGrid}>
          {enabled.come ? (
            <>
              <button
                type="button"
                className={styles.betZone}
                data-testid="bet-zone-come"
                disabled={disabled || room.phase !== 'point'}
                onClick={() => onPlaceBet('come')}
              >
                <span className={styles.betZoneLabel}>Come</span>
                <span className={styles.betZoneOdds}>
                  {room.phase === 'point' ? '1:1' : 'After Point'}
                </span>
                <ChipStacks bets={betsFor('come')} playersById={playersById} />
              </button>
              <button
                type="button"
                className={styles.betZone}
                data-testid="bet-zone-dont-come"
                disabled={disabled || room.phase !== 'point'}
                onClick={() => onPlaceBet('dont_come')}
              >
                <span className={styles.betZoneLabel}>Don&apos;t Come</span>
                <span className={styles.betZoneOdds}>
                  {room.phase === 'point' ? '1:1 (Bar 12)' : 'After Point'}
                </span>
                <ChipStacks bets={betsFor('dont_come')} playersById={playersById} />
              </button>
            </>
          ) : null}

          {enabled.field ? (
            <button
              type="button"
              className={styles.betZone}
              data-testid="bet-zone-field"
              disabled={disabled}
              onClick={() => onPlaceBet('field')}
            >
              <span className={styles.betZoneLabel}>Field</span>
              <span className={styles.betZoneOdds}>
                2(2x) • 3 • 4 • 9 • 10 • 11 • 12(3x)
              </span>
              <ChipStacks bets={betsFor('field')} playersById={playersById} />
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Pass Line / Odds / Don't Pass */}
      {enabled.passLine ? (
        <div className={styles.lineGrid}>
          <button
            type="button"
            className={styles.betZone}
            data-testid="bet-zone-pass"
            disabled={disabled}
            onClick={() => onPlaceBet('pass')}
          >
            <span className={styles.betZoneLabel}>Pass Line</span>
            <span className={styles.betZoneOdds}>Pays 1:1</span>
            <ChipStacks bets={betsFor('pass')} playersById={playersById} />
          </button>

          <button
            type="button"
            className={styles.betZone}
            data-testid="bet-zone-pass-odds"
            disabled={disabled || room.phase !== 'point'}
            onClick={() => onPlaceBet('pass_odds')}
          >
            <span className={styles.betZoneLabel}>Pass Odds</span>
            <span className={styles.betZoneOdds}>
              {room.phase === 'point' ? 'True Odds' : 'After Point'}
            </span>
            <ChipStacks bets={betsFor('pass_odds')} playersById={playersById} />
          </button>

          <button
            type="button"
            className={styles.betZone}
            data-testid="bet-zone-dont-pass"
            disabled={disabled}
            onClick={() => onPlaceBet('dont_pass')}
          >
            <span className={styles.betZoneLabel}>Don&apos;t Pass</span>
            <span className={styles.betZoneOdds}>1:1 • Bar 12</span>
            <ChipStacks bets={betsFor('dont_pass')} playersById={playersById} />
          </button>

          <button
            type="button"
            className={styles.betZone}
            data-testid="bet-zone-dont-pass-odds"
            disabled={disabled || room.phase !== 'point'}
            onClick={() => onPlaceBet('dont_pass_odds')}
          >
            <span className={styles.betZoneLabel}>Don&apos;t Odds</span>
            <span className={styles.betZoneOdds}>
              {room.phase === 'point' ? 'Lay Odds' : 'After Point'}
            </span>
            <ChipStacks bets={betsFor('dont_pass_odds')} playersById={playersById} />
          </button>
        </div>
      ) : null}

      {/* Hardways & Center Props */}
      {enabled.hardways || enabled.props ? (
        <>
          <div className={styles.feltSectionTitle}>Hardways &amp; Center Props</div>
          <div className={styles.propsGrid}>
            {PROP_BETS.filter((p) => enabled[p.category]).map((prop) => (
              <button
                key={prop.type}
                type="button"
                className={styles.betZone}
                data-testid={`bet-zone-${prop.type.replace('_', '-')}`}
                disabled={disabled}
                onClick={() => onPlaceBet(prop.type)}
              >
                <span className={styles.betZoneLabel}>{prop.label}</span>
                <span className={styles.betZoneOdds}>{prop.odds}</span>
                <ChipStacks bets={betsFor(prop.type)} playersById={playersById} />
              </button>
            ))}
          </div>
        </>
      ) : null}

      {/* Bonus Bets (ATS) */}
      {enabled.bonuses ? (
        <>
          <div className={styles.feltSectionTitle}>Bonus Bets (All / Tall / Small)</div>
          <div className={styles.bonusGrid}>
            <button
              type="button"
              className={styles.betZone}
              data-testid="bet-zone-bonus-small"
              disabled={disabled}
              onClick={() => onPlaceBet('bonus_small')}
            >
              <span className={styles.betZoneLabel}>All Small (30:1)</span>
              <div className={styles.bonusDots}>
                {[2, 3, 4, 5, 6].map((n) => (
                  <span
                    key={n}
                    className={`${styles.bonusDot} ${
                      room.bonusProgress.smallHit.includes(n) ? styles.bonusDotHit : ''
                    }`}
                  >
                    {n}
                  </span>
                ))}
              </div>
              <ChipStacks bets={betsFor('bonus_small')} playersById={playersById} />
            </button>

            <button
              type="button"
              className={styles.betZone}
              data-testid="bet-zone-bonus-all"
              disabled={disabled}
              onClick={() => onPlaceBet('bonus_all')}
            >
              <span className={styles.betZoneLabel}>Make &apos;Em All (150:1)</span>
              <span className={styles.betZoneOdds}>
                {room.bonusProgress.smallHit.length + room.bonusProgress.tallHit.length}/10
                numbers hit
              </span>
              <ChipStacks bets={betsFor('bonus_all')} playersById={playersById} />
            </button>

            <button
              type="button"
              className={styles.betZone}
              data-testid="bet-zone-bonus-tall"
              disabled={disabled}
              onClick={() => onPlaceBet('bonus_tall')}
            >
              <span className={styles.betZoneLabel}>All Tall (30:1)</span>
              <div className={styles.bonusDots}>
                {[8, 9, 10, 11, 12].map((n) => (
                  <span
                    key={n}
                    className={`${styles.bonusDot} ${
                      room.bonusProgress.tallHit.includes(n) ? styles.bonusDotHit : ''
                    }`}
                  >
                    {n}
                  </span>
                ))}
              </div>
              <ChipStacks bets={betsFor('bonus_tall')} playersById={playersById} />
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
}
