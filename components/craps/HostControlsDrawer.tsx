'use client';

import { useState } from 'react';

import type {
  CrapsRoom,
  EnabledBets,
  HouseMode,
  RotationMode,
  RoomAction,
} from '@/lib/craps/schemas';

import styles from './craps.module.css';

interface HostControlsDrawerProps {
  room: CrapsRoom;
  actorId: string;
  onClose: () => void;
  onAction: (action: RoomAction) => Promise<void>;
}

const BET_CATEGORY_LABELS: Array<{ key: keyof EnabledBets; label: string }> = [
  { key: 'passLine', label: 'Pass / Don\'t Pass & Odds' },
  { key: 'come', label: 'Come / Don\'t Come' },
  { key: 'place', label: 'Place Bets (4, 5, 6, 8, 9, 10)' },
  { key: 'field', label: 'Field' },
  { key: 'hardways', label: 'Hardways (4, 6, 8, 10)' },
  { key: 'props', label: 'Center Props (Any 7, Craps, Horn)' },
  { key: 'bonuses', label: 'Bonus Bets (All / Tall / Small)' },
];

export function HostControlsDrawer({
  room,
  actorId,
  onClose,
  onAction,
}: HostControlsDrawerProps) {
  const [minBet, setMinBet] = useState(String(room.settings.minBet));
  const [defaultBuyIn, setDefaultBuyIn] = useState(String(room.settings.defaultBuyIn));
  const [shooterMode, setShooterMode] = useState<RotationMode>(room.settings.shooterMode);
  const [houseMode, setHouseMode] = useState<HouseMode>(room.settings.houseMode);
  const [designatedShooterId, setDesignatedShooterId] = useState<string>(
    room.settings.designatedShooterId ?? room.shooterId,
  );
  const [designatedHouseId, setDesignatedHouseId] = useState<string>(
    room.settings.designatedHouseId ?? room.housePlayerId ?? room.hostId,
  );
  const [enabledBets, setEnabledBets] = useState<EnabledBets>(room.settings.enabledBets);

  const pendingPlayers = room.players.filter((p) => p.status === 'pending');
  const seatedPlayers = room.players
    .filter((p) => p.status === 'seated')
    .sort((a, b) => a.seat - b.seat);

  const saveSettings = async () => {
    const parsedMin = Math.max(1, Number.parseInt(minBet, 10) || room.settings.minBet);
    const parsedBuyIn = Math.max(
      10,
      Number.parseInt(defaultBuyIn, 10) || room.settings.defaultBuyIn,
    );
    await onAction({
      kind: 'update_settings',
      actorId,
      settings: {
        minBet: parsedMin,
        defaultBuyIn: parsedBuyIn,
        shooterMode,
        houseMode,
        designatedShooterId:
          shooterMode === 'designated' ? designatedShooterId : null,
        designatedHouseId: houseMode === 'designated' ? designatedHouseId : null,
        enabledBets,
      },
    });
  };

  return (
    <div className={styles.drawerBackdrop} role="dialog" aria-label="Host controls">
      <div className={styles.drawerPanel}>
        <div className={styles.drawerHeader}>
          <h2 className={styles.cardTitle} style={{ margin: 0 }}>
            Host Controls
          </h2>
          <button
            type="button"
            className={styles.secondaryBtn}
            aria-label="Close host controls"
            onClick={onClose}
          >
            Close
          </button>
        </div>

        {/* Pending Seat Requests */}
        <div className={styles.drawerSection}>
          <div className={styles.feltSectionTitle}>
            Pending Seat Requests ({pendingPlayers.length})
          </div>
          {pendingPlayers.length === 0 ? (
            <div className={styles.rollSub}>No pending requests right now.</div>
          ) : (
            pendingPlayers.map((player) => (
              <div
                key={player.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '8px 0',
                  borderBottom: '1px solid rgba(255,255,255,0.08)',
                }}
              >
                <div>
                  <strong>{player.nickname}</strong>
                  <div className={styles.rollSub}>
                    Seat {player.seat} • Buy-in ${player.totalBuyIn}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    style={{ padding: '6px 10px', fontSize: 12 }}
                    aria-label={`Approve ${player.nickname}`}
                    onClick={() =>
                      void onAction({
                        kind: 'approve_player',
                        actorId,
                        targetPlayerId: player.id,
                      })
                    }
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    aria-label={`Reject ${player.nickname}`}
                    onClick={() =>
                      void onAction({
                        kind: 'reject_player',
                        actorId,
                        targetPlayerId: player.id,
                      })
                    }
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Seated Players */}
        <div className={styles.drawerSection}>
          <div className={styles.feltSectionTitle}>
            Seated Players ({seatedPlayers.length})
          </div>
          {seatedPlayers.map((player) => (
            <div
              key={player.id}
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                padding: '8px 0',
                borderBottom: '1px solid rgba(255,255,255,0.08)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  className={styles.playerColorDot}
                  style={{ backgroundColor: player.color }}
                />
                <div>
                  <strong>{player.nickname}</strong> (Seat {player.seat})
                  <div className={styles.rollSub}>Chips: ${player.bankroll}</div>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  style={{ padding: '5px 8px', fontSize: 12 }}
                  onClick={() =>
                    void onAction({
                      kind: 'adjust_chips',
                      actorId,
                      targetPlayerId: player.id,
                      delta: 100,
                    })
                  }
                >
                  +$100
                </button>
                {!player.isHost ? (
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    onClick={() =>
                      void onAction({
                        kind: 'kick_player',
                        actorId,
                        targetPlayerId: player.id,
                      })
                    }
                  >
                    Kick
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>

        {/* Table Settings */}
        <div className={styles.drawerSection}>
          <div className={styles.feltSectionTitle}>Table Rules &amp; Roles</div>

          <div className={styles.fieldGrid}>
            <label className={styles.field}>
              <span className={styles.label}>Minimum Bet ($)</span>
              <input
                type="number"
                min={1}
                className={styles.input}
                value={minBet}
                onChange={(e) => setMinBet(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.label}>Default Buy-in ($)</span>
              <input
                type="number"
                min={10}
                className={styles.input}
                value={defaultBuyIn}
                onChange={(e) => setDefaultBuyIn(e.target.value)}
              />
            </label>
          </div>

          <label className={styles.field}>
            <span className={styles.label}>Shooter Rotation</span>
            <select
              className={styles.select}
              value={shooterMode}
              onChange={(e) =>
                setShooterMode(e.target.value === 'designated' ? 'designated' : 'rotating')
              }
            >
              <option value="rotating">Rotating (passes on Seven-Out)</option>
              <option value="designated">Designated Shooter</option>
            </select>
          </label>

          {shooterMode === 'designated' ? (
            <label className={styles.field}>
              <span className={styles.label}>Designated Shooter</span>
              <select
                className={styles.select}
                value={designatedShooterId}
                onChange={(e) => setDesignatedShooterId(e.target.value)}
              >
                {seatedPlayers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nickname} (Seat {p.seat})
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <label className={styles.field}>
            <span className={styles.label}>House Mode</span>
            <select
              className={styles.select}
              value={houseMode}
              onChange={(e) => {
                const v = e.target.value;
                setHouseMode(
                  v === 'rotating' || v === 'designated' ? v : 'bank',
                );
              }}
            >
              <option value="bank">Virtual House Bank</option>
              <option value="rotating">Rotating Player House</option>
              <option value="designated">Designated Player House</option>
            </select>
          </label>

          {houseMode === 'designated' ? (
            <label className={styles.field}>
              <span className={styles.label}>Designated House</span>
              <select
                className={styles.select}
                value={designatedHouseId}
                onChange={(e) => setDesignatedHouseId(e.target.value)}
              >
                {seatedPlayers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nickname} (Seat {p.seat})
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <div className={styles.feltSectionTitle} style={{ marginTop: 12 }}>
            Enabled Bet Types
          </div>
          {BET_CATEGORY_LABELS.map(({ key, label }) => (
            <label key={key} className={styles.toggleRow}>
              <span>{label}</span>
              <input
                type="checkbox"
                checked={enabledBets[key]}
                onChange={(e) =>
                  setEnabledBets((prev) => ({ ...prev, [key]: e.target.checked }))
                }
              />
            </label>
          ))}

          <button
            type="button"
            className={styles.primaryBtn}
            style={{ width: '100%', marginTop: 12 }}
            onClick={() => void saveSettings()}
          >
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
}
