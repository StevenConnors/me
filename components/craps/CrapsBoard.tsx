'use client';

import type { Bet, BetType, CrapsRoom, Player } from '@/lib/craps/schemas';

import styles from './craps.module.css';

interface CrapsBoardProps {
  room: CrapsRoom;
  selectedChip: number;
  disabled: boolean;
  onPlaceBet: (betType: BetType) => void;
}

const PLACE_BETS: Array<{
  type: BetType;
  num: number;
  display: string;
  angled?: boolean;
  odds: string;
}> = [
  { type: 'place_4', num: 4, display: '4', odds: '9:5' },
  { type: 'place_5', num: 5, display: '5', odds: '7:5' },
  { type: 'place_6', num: 6, display: 'SIX', angled: true, odds: '7:6' },
  { type: 'place_8', num: 8, display: '8', odds: '7:6' },
  { type: 'place_9', num: 9, display: 'NINE', angled: true, odds: '7:5' },
  { type: 'place_10', num: 10, display: '10', odds: '9:5' },
];

const HARDWAY_BETS: Array<{
  type: BetType;
  label: string;
  pip: number;
  odds: string;
}> = [
  { type: 'hard_4', label: 'Hard 4', pip: 2, odds: '7:1' },
  { type: 'hard_6', label: 'Hard 6', pip: 3, odds: '9:1' },
  { type: 'hard_8', label: 'Hard 8', pip: 4, odds: '9:1' },
  { type: 'hard_10', label: 'Hard 10', pip: 5, odds: '7:1' },
];

const MINI_PIPS: Record<number, Array<[number, number]>> = {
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

function MiniDie({ value }: { value: number }) {
  const pips = MINI_PIPS[value] ?? MINI_PIPS[6];
  return (
    <svg
      viewBox="0 0 100 100"
      width="16"
      height="16"
      aria-hidden="true"
      className={styles.miniDieSvg}
    >
      <rect
        x="4"
        y="4"
        width="92"
        height="92"
        rx="14"
        fill="#f6d32d"
        stroke="#112a22"
        strokeWidth="6"
      />
      {pips.map(([cx, cy], idx) => (
        <circle key={idx} cx={cx} cy={cy} r="11" fill="#111827" />
      ))}
    </svg>
  );
}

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
            className={styles.casinoChipWrap}
            title={`${name}: $${bet.amount}${suffix}`}
          >
            <span className={styles.casinoChipName}>{name}</span>
            <span
              className={styles.casinoChipDisc}
              style={{ backgroundColor: color }}
            >
              ${bet.amount}
              {suffix}
            </span>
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

  const showPropsRail = enabled.hardways || enabled.props;

  return (
    <section className={styles.casinoTableRail} aria-label="Craps table layout">
      <div className={styles.felt}>
        {/* Felt Top Status Bar */}
        <div className={styles.feltHeaderRow}>
          <div className={styles.feltSectionTitle} style={{ margin: 0 }}>
            Authentic Craps Felt — Tap any zone to place ${selectedChip}
          </div>
          {room.phase === 'come_out' ? (
            <span className={styles.puckOff}>OFF</span>
          ) : (
            <span className={styles.puckOn}>ON • POINT {room.point}</span>
          )}
        </div>

        {/* Authentic Casino Geometry: Main Left/Center Layout + Right Center Props Box */}
        <div
          className={`${styles.casinoLayoutGrid} ${
            !showPropsRail ? styles.casinoLayoutGridFull : ''
          }`}
        >
          {/* MAIN FELT (Wraparound Pass Line + Don't Pass + Inner Point/Come/Field) */}
          <div className={styles.mainFeltArea}>
            {/* Inner Table Core: Point Boxes -> Come -> Field -> Don't Pass -> Pass Line */}
            <div className={styles.innerFeltCore}>
              {/* Top Row: Don't Come Bar + 6 Iconic Point Boxes (4, 5, SIX, EIGHT, 9, 10) */}
              {enabled.come || enabled.place ? (
                <div className={styles.pointRow}>
                  {enabled.come ? (
                    <button
                      type="button"
                      className={`${styles.betZone} ${styles.dontComeBox}`}
                      data-testid="bet-zone-dont-come"
                      disabled={disabled || room.phase !== 'point'}
                      onClick={() => onPlaceBet('dont_come')}
                    >
                      <span className={styles.dontComeTitle}>DON&apos;T COME</span>
                      <span className={styles.barDiceRow}>
                        BAR <MiniDie value={6} />
                        <MiniDie value={6} />
                      </span>
                      <span className={styles.betZoneOdds}>
                        {room.phase === 'point' ? '1:1' : 'After Pt'}
                      </span>
                      <ChipStacks bets={betsFor('dont_come')} playersById={playersById} />
                    </button>
                  ) : null}

                  {enabled.place
                    ? PLACE_BETS.map((pb) => {
                        const isPoint = room.phase === 'point' && room.point === pb.num;
                        return (
                          <button
                            key={pb.type}
                            type="button"
                            className={`${styles.betZone} ${styles.pointBox} ${
                              isPoint ? styles.pointBoxActive : ''
                            }`}
                            data-testid={`bet-zone-${pb.type.replace('_', '-')}`}
                            disabled={disabled}
                            onClick={() => onPlaceBet(pb.type)}
                          >
                            {isPoint ? (
                              <span className={styles.puckOnBadge}>ON</span>
                            ) : null}
                            <span
                              className={`${styles.pointNumber} ${
                                pb.angled ? styles.pointNumberSpelled : ''
                              }`}
                            >
                              {pb.display}
                            </span>
                            <span className={styles.betZoneOdds}>{pb.odds}</span>
                            <ChipStacks bets={betsFor(pb.type)} playersById={playersById} />
                          </button>
                        );
                      })
                    : null}
                </div>
              ) : null}

              {/* Wide Iconic COME Area */}
              {enabled.come ? (
                <button
                  type="button"
                  className={`${styles.betZone} ${styles.comeBand}`}
                  data-testid="bet-zone-come"
                  disabled={disabled || room.phase !== 'point'}
                  onClick={() => onPlaceBet('come')}
                >
                  <span className={styles.comeWordmark}>C O M E</span>
                  <span className={styles.betZoneOdds}>
                    {room.phase === 'point' ? 'Pays 1:1' : 'Available after point is set'}
                  </span>
                  <ChipStacks bets={betsFor('come')} playersById={playersById} />
                </button>
              ) : null}

              {/* Authentic FIELD Band with circled 2 (2x) and 12 (3x) */}
              {enabled.field ? (
                <button
                  type="button"
                  className={`${styles.betZone} ${styles.fieldBand}`}
                  data-testid="bet-zone-field"
                  disabled={disabled}
                  onClick={() => onPlaceBet('field')}
                >
                  <div className={styles.fieldNumbersRow}>
                    <span className={styles.fieldCircle}>
                      2<small>2X</small>
                    </span>
                    <span className={styles.fieldNum}>3</span>
                    <span className={styles.fieldNum}>4</span>
                    <span className={styles.fieldWord}>FIELD</span>
                    <span className={styles.fieldNum}>9</span>
                    <span className={styles.fieldNum}>10</span>
                    <span className={styles.fieldNum}>11</span>
                    <span className={styles.fieldCircle}>
                      12<small>3X</small>
                    </span>
                  </div>
                  <ChipStacks bets={betsFor('field')} playersById={playersById} />
                </button>
              ) : null}

              {/* DON'T PASS BAR + LAY ODDS (directly inside the Pass Line) */}
              {enabled.passLine ? (
                <div className={styles.dontPassStrip}>
                  <button
                    type="button"
                    className={`${styles.betZone} ${styles.dontPassZone}`}
                    data-testid="bet-zone-dont-pass"
                    disabled={disabled || room.phase !== 'come_out'}
                    onClick={() => onPlaceBet('dont_pass')}
                  >
                    <div className={styles.lineInlineRow}>
                      <span className={styles.lineWordmark}>DON&apos;T PASS BAR</span>
                      <span className={styles.barDiceRow}>
                        <MiniDie value={6} />
                        <MiniDie value={6} />
                      </span>
                    </div>
                    <span className={styles.betZoneOdds}>
                      {room.phase === 'come_out' ? 'Come-Out Only' : 'Locked • Use Lay Odds'}
                    </span>
                    <ChipStacks bets={betsFor('dont_pass')} playersById={playersById} />
                  </button>

                  <button
                    type="button"
                    className={`${styles.betZone} ${styles.oddsZone}`}
                    data-testid="bet-zone-dont-pass-odds"
                    disabled={disabled || room.phase !== 'point'}
                    onClick={() => onPlaceBet('dont_pass_odds')}
                  >
                    <span className={styles.betZoneLabel}>Lay Odds</span>
                    <span className={styles.betZoneOdds}>
                      {room.phase === 'point' ? 'True Lay' : 'After Pt'}
                    </span>
                    <ChipStacks
                      bets={betsFor('dont_pass_odds')}
                      playersById={playersById}
                    />
                  </button>
                </div>
              ) : null}

              {/* Outer PASS LINE + PASS ODDS behind the line */}
              {enabled.passLine ? (
                <div className={styles.passLineStrip}>
                  <button
                    type="button"
                    className={`${styles.betZone} ${styles.passLineZone}`}
                    data-testid="bet-zone-pass"
                    disabled={disabled || room.phase !== 'come_out'}
                    onClick={() => onPlaceBet('pass')}
                  >
                    <span className={styles.passLineWordmark}>P A S S &nbsp; L I N E</span>
                    <span className={styles.betZoneOdds}>
                      {room.phase === 'come_out' ? 'Pays 1:1' : 'Locked • Use Odds'}
                    </span>
                    <ChipStacks bets={betsFor('pass')} playersById={playersById} />
                  </button>

                  <button
                    type="button"
                    className={`${styles.betZone} ${styles.oddsZone}`}
                    data-testid="bet-zone-pass-odds"
                    disabled={disabled || room.phase !== 'point'}
                    onClick={() => onPlaceBet('pass_odds')}
                  >
                    <span className={styles.betZoneLabel}>Pass Odds</span>
                    <span className={styles.betZoneOdds}>
                      {room.phase === 'point' ? 'True Odds' : 'After Pt'}
                    </span>
                    <ChipStacks bets={betsFor('pass_odds')} playersById={playersById} />
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          {/* RIGHT-HAND CENTER STICKMAN PROPOSITION BOX */}
          {showPropsRail ? (
            <div className={styles.centerPropBox}>
              <div className={styles.propBoxBanner}>CENTER PROPS</div>

              {enabled.props ? (
                <button
                  type="button"
                  className={`${styles.betZone} ${styles.propBannerBtn}`}
                  data-testid="bet-zone-any-7"
                  disabled={disabled}
                  onClick={() => onPlaceBet('any_7')}
                >
                  <span className={styles.propRedLabel}>SEVEN</span>
                  <span className={styles.betZoneOdds}>4 TO 1</span>
                  <ChipStacks bets={betsFor('any_7')} playersById={playersById} />
                </button>
              ) : null}

              {enabled.hardways ? (
                <div className={styles.hardwaysGrid}>
                  {HARDWAY_BETS.map((hw) => (
                    <button
                      key={hw.type}
                      type="button"
                      className={`${styles.betZone} ${styles.hardwayBtn}`}
                      data-testid={`bet-zone-${hw.type.replace('_', '-')}`}
                      disabled={disabled}
                      onClick={() => onPlaceBet(hw.type)}
                    >
                      <span className={styles.hardwayDicePair}>
                        <MiniDie value={hw.pip} />
                        <MiniDie value={hw.pip} />
                      </span>
                      <span className={styles.betZoneLabel}>{hw.label}</span>
                      <span className={styles.betZoneOdds}>{hw.odds}</span>
                      <ChipStacks bets={betsFor(hw.type)} playersById={playersById} />
                    </button>
                  ))}
                </div>
              ) : null}

              {enabled.props ? (
                <>
                  <button
                    type="button"
                    className={`${styles.betZone} ${styles.propBannerBtn}`}
                    data-testid="bet-zone-horn"
                    disabled={disabled}
                    onClick={() => onPlaceBet('horn')}
                  >
                    <span className={styles.betZoneLabel}>HORN BET</span>
                    <span className={styles.betZoneOdds}>2 • 3 • 11 • 12</span>
                    <ChipStacks bets={betsFor('horn')} playersById={playersById} />
                  </button>

                  <button
                    type="button"
                    className={`${styles.betZone} ${styles.propBannerBtn}`}
                    data-testid="bet-zone-any-craps"
                    disabled={disabled}
                    onClick={() => onPlaceBet('any_craps')}
                  >
                    <span className={styles.propRedLabel}>ANY CRAPS</span>
                    <span className={styles.betZoneOdds}>7 TO 1</span>
                    <ChipStacks bets={betsFor('any_craps')} playersById={playersById} />
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* ATS Bonus Rail (All Small / Make 'Em All / All Tall) */}
        {enabled.bonuses ? (
          <div className={styles.bonusRailWrap}>
            <div className={styles.bonusGrid}>
              <button
                type="button"
                className={`${styles.betZone} ${styles.bonusZone}`}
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
                className={`${styles.betZone} ${styles.bonusZone}`}
                data-testid="bet-zone-bonus-all"
                disabled={disabled}
                onClick={() => onPlaceBet('bonus_all')}
              >
                <span className={styles.betZoneLabel}>Make &apos;Em All (150:1)</span>
                <span className={styles.betZoneOdds}>
                  {room.bonusProgress.smallHit.length + room.bonusProgress.tallHit.length}/10
                  hit
                </span>
                <ChipStacks bets={betsFor('bonus_all')} playersById={playersById} />
              </button>

              <button
                type="button"
                className={`${styles.betZone} ${styles.bonusZone}`}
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
          </div>
        ) : null}
      </div>
    </section>
  );
}
