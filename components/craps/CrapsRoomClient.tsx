'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import type { BetType, CrapsRoom, RoomAction } from '@/lib/craps/schemas';

import { CrapsBoard } from './CrapsBoard';
import styles from './craps.module.css';
import { DealerBar } from './DealerBar';
import { DiceTray } from './DiceTray';
import { HostControlsDrawer } from './HostControlsDrawer';
import {
  getOrCreateSessionPlayerId,
  getRoomPlayerToken,
  saveRoomPlayerToken,
} from './session';

const CHIP_DENOMS = [5, 10, 25, 50, 100] as const;
const CHIP_COLORS: Record<number, string> = {
  5: '#dc2626',
  10: '#2563eb',
  25: '#16a34a',
  50: '#ea580c',
  100: '#1f2937',
};

interface CrapsRoomClientProps {
  initialRoom: CrapsRoom;
}

export function CrapsRoomClient({ initialRoom }: CrapsRoomClientProps) {
  const [room, setRoom] = useState<CrapsRoom>(initialRoom);
  const [playerId, setPlayerId] = useState<string>('');
  const [connected, setConnected] = useState(false);
  const [selectedChip, setSelectedChip] = useState<number>(
    Math.max(10, initialRoom.settings.minBet),
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [dealerReply, setDealerReply] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showHostDrawer, setShowHostDrawer] = useState(false);

  // Join form state
  const [joinNickname, setJoinNickname] = useState('');
  const [joinBuyIn, setJoinBuyIn] = useState(String(initialRoom.settings.defaultBuyIn));
  const [selectedSeat, setSelectedSeat] = useState<number>(() => {
    const taken = new Set(
      initialRoom.players
        .filter((p) => p.status === 'seated' || p.status === 'pending')
        .map((p) => p.seat),
    );
    for (let s = 1; s <= 8; s += 1) {
      if (!taken.has(s)) return s;
    }
    return 2;
  });

  useEffect(() => {
    setPlayerId(getOrCreateSessionPlayerId());
  }, []);

  // Live SSE subscription
  useEffect(() => {
    let closed = false;
    const eventSource = new EventSource(`/api/craps/rooms/${room.roomId}/stream`);

    eventSource.onopen = () => {
      if (!closed) setConnected(true);
    };

    eventSource.addEventListener('state', (event) => {
      if (closed) return;
      try {
        const nextRoom = JSON.parse((event as MessageEvent<string>).data) as CrapsRoom;
        setRoom((prev) => (nextRoom.version >= prev.version ? nextRoom : prev));
        setConnected(true);
      } catch {
        // Ignore malformed frame
      }
    });

    eventSource.onerror = () => {
      if (!closed) setConnected(false);
    };

    return () => {
      closed = true;
      eventSource.close();
    };
  }, [room.roomId]);

  const sendAction = useCallback(
    async (action: RoomAction) => {
      setIsSubmitting(true);
      setError(null);
      try {
        const token = getRoomPlayerToken(room.roomId);
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (token) {
          headers['x-craps-token'] = token;
        }
        const res = await fetch(`/api/craps/rooms/${room.roomId}/action`, {
          method: 'POST',
          headers,
          body: JSON.stringify(action),
        });
        const data = (await res.json()) as {
          room?: CrapsRoom;
          dealerReply?: string;
          playerToken?: string;
          error?: string;
        };
        if (!res.ok || !data.room) {
          setError(data.error ?? 'Action could not be completed.');
          return;
        }
        if (data.playerToken) {
          saveRoomPlayerToken(data.room.roomId, data.playerToken);
        }
        setRoom(data.room);
        if (data.dealerReply) {
          setDealerReply(data.dealerReply);
        }
      } catch {
        setError('Connection error — please try again.');
      } finally {
        setIsSubmitting(false);
      }
    },
    [room.roomId],
  );

  const me = useMemo(
    () => room.players.find((p) => p.id === playerId) ?? null,
    [room.players, playerId],
  );
  const isHost = Boolean(playerId && room.hostId === playerId);
  const isSeated = me?.status === 'seated';
  const isPending = me?.status === 'pending';
  const pendingCount = room.players.filter((p) => p.status === 'pending').length;
  const seatedPlayers = useMemo(
    () =>
      room.players
        .filter((p) => p.status === 'seated')
        .sort((a, b) => a.seat - b.seat),
    [room.players],
  );

  const canRoll = Boolean(isSeated && (playerId === room.shooterId || isHost));

  const handleCopyInvite = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  // Join / Waiting for Host Approval view
  if (!isSeated) {
    const takenSeats = new Map(
      room.players
        .filter((p) => p.status === 'seated' || p.status === 'pending')
        .map((p) => [p.seat, p]),
    );

    return (
      <div className={styles.lobbyWrap}>
        <div className={styles.card}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
              marginBottom: 14,
            }}
          >
            <h1 className={styles.cardTitle} style={{ margin: 0, fontSize: 22 }}>
              Join {room.name}
            </h1>
            <span className={styles.roomCodePill}>
              <span className={styles.liveDot} />
              Room {room.roomId}
            </span>
          </div>

          {isPending ? (
            <div>
              <div className={styles.alertInfo}>
                Waiting for host approval — Seat {me?.seat} with ${me?.totalBuyIn} chips.
              </div>
              <p className={styles.rollSub} style={{ marginTop: 12 }}>
                Stay on this screen — you&apos;ll join the table automatically as soon as the
                host clicks Approve.
              </p>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!playerId) return;
                const cleanName = joinNickname.trim();
                if (!cleanName) {
                  setError('Enter your nickname.');
                  return;
                }
                const buyIn = Math.max(
                  10,
                  Number.parseInt(joinBuyIn, 10) || room.settings.defaultBuyIn,
                );
                void sendAction({
                  kind: 'request_join',
                  playerId,
                  nickname: cleanName,
                  seat: selectedSeat,
                  buyIn,
                });
              }}
            >
              {me?.status === 'rejected' ? (
                <div role="alert" className={styles.alertError} style={{ marginBottom: 12 }}>
                  Your previous seat request was declined. You can pick another seat or try
                  again.
                </div>
              ) : null}

              <div className={styles.fieldGrid}>
                <label className={styles.field}>
                  <span className={styles.label}>Nickname</span>
                  <input
                    type="text"
                    className={styles.input}
                    placeholder="Your table name"
                    maxLength={24}
                    required
                    value={joinNickname}
                    onChange={(e) => setJoinNickname(e.target.value)}
                  />
                </label>

                <label className={styles.field}>
                  <span className={styles.label}>Buy-in Chips ($)</span>
                  <input
                    type="number"
                    min={10}
                    className={styles.input}
                    value={joinBuyIn}
                    onChange={(e) => setJoinBuyIn(e.target.value)}
                  />
                </label>
              </div>

              <div className={styles.feltSectionTitle} style={{ marginTop: 6 }}>
                Choose Your Seat
              </div>
              <div className={styles.seatGrid}>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((seatNum) => {
                  const occupant = takenSeats.get(seatNum);
                  const isTaken = Boolean(occupant && occupant.id !== playerId);
                  return (
                    <button
                      key={seatNum}
                      type="button"
                      disabled={isTaken}
                      className={`${styles.seatBtn} ${
                        selectedSeat === seatNum ? styles.seatBtnSelected : ''
                      } ${isTaken ? styles.seatBtnTaken : ''}`}
                      onClick={() => setSelectedSeat(seatNum)}
                    >
                      Seat {seatNum}
                      <div style={{ fontSize: 11, fontWeight: 500, opacity: 0.8 }}>
                        {occupant ? occupant.nickname : 'Open'}
                      </div>
                    </button>
                  );
                })}
              </div>

              <button
                type="submit"
                className={styles.primaryBtn}
                style={{ width: '100%' }}
                disabled={isSubmitting || !playerId}
              >
                {isSubmitting ? 'Requesting Seat...' : 'Request Seat'}
              </button>

              {error ? (
                <div role="alert" className={styles.alertError}>
                  {error}
                </div>
              ) : null}
            </form>
          )}
        </div>
      </div>
    );
  }

  const housePlayer = room.housePlayerId
    ? room.players.find((p) => p.id === room.housePlayerId)
    : null;

  return (
    <div className={styles.container}>
      {/* Top Bar */}
      <header className={styles.topBar}>
        <div className={styles.topLeft}>
          <h1 className={styles.tableTitle}>{room.name}</h1>
          <span className={styles.roomCodePill}>
            <span
              className={styles.liveDot}
              style={{ background: connected ? '#34d399' : '#f59e0b' }}
            />
            {room.roomId}
          </span>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => void handleCopyInvite()}
          >
            {copied ? 'Link Copied!' : 'Copy Invite Link'}
          </button>
        </div>

        <div className={styles.topRight}>
          <div className={styles.statBox}>
            <span className={styles.statLabel}>Your Chips</span>
            <span className={styles.statValue} data-testid="player-bankroll">
              ${me?.bankroll ?? 0}
            </span>
          </div>

          <div className={styles.statBox}>
            <span className={styles.statLabel}>
              House ({housePlayer ? housePlayer.nickname : 'Bank'})
            </span>
            <span className={styles.statValue}>
              {room.houseNet >= 0
                ? `+$${room.houseNet}`
                : `-$${Math.abs(room.houseNet)}`}
            </span>
          </div>

          {isHost ? (
            <button
              type="button"
              className={styles.primaryBtn}
              onClick={() => setShowHostDrawer(true)}
            >
              Host Controls
              {pendingCount > 0 ? (
                <span className={styles.pendingBadge}>{pendingCount}</span>
              ) : null}
            </button>
          ) : null}
        </div>
      </header>

      {/* Seated Players Rail */}
      <div className={styles.playersRail} aria-label="Seated players">
        {seatedPlayers.map((p) => (
          <div key={p.id} className={styles.playerPill}>
            <span
              className={styles.playerColorDot}
              style={{ backgroundColor: p.color }}
            />
            <strong>
              {p.nickname}
              {p.id === playerId ? ' (You)' : ''}
            </strong>
            <span style={{ color: '#b7cfc3' }}>${p.bankroll}</span>
            {p.id === room.shooterId ? (
              <span className={styles.roleTag}>Shooter</span>
            ) : null}
            {p.id === room.housePlayerId ? (
              <span className={styles.roleTag}>House</span>
            ) : null}
            {p.isHost ? <span className={styles.roleTag}>Host</span> : null}
          </div>
        ))}
      </div>

      {/* Dice Tray & Payout Results */}
      <DiceTray
        room={room}
        canRoll={canRoll}
        isSubmitting={isSubmitting}
        onRoll={() =>
          void sendAction({
            kind: 'roll_dice',
            actorId: playerId,
          })
        }
        onPassDice={() =>
          void sendAction({
            kind: 'pass_dice',
            actorId: playerId,
          })
        }
      />

      {/* AI Voice / Natural Language Dealer */}
      <DealerBar
        disabled={isSubmitting}
        dealerReply={dealerReply}
        error={error}
        onSendCommand={(command) =>
          sendAction({
            kind: 'dealer_command',
            actorId: playerId,
            command,
          })
        }
      />

      {/* Chip Denomination Rack */}
      <div className={styles.chipRack}>
        <div className={styles.chipButtons}>
          <span className={styles.label} style={{ marginRight: 4 }}>
            Tap Chip:
          </span>
          {CHIP_DENOMS.map((denom) => (
            <button
              key={denom}
              type="button"
              className={`${styles.chipDenom} ${
                selectedChip === denom ? styles.chipDenomActive : ''
              }`}
              style={{ backgroundColor: CHIP_COLORS[denom] }}
              onClick={() => setSelectedChip(denom)}
            >
              ${denom}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={styles.secondaryBtn}
          disabled={isSubmitting}
          onClick={() =>
            void sendAction({
              kind: 'clear_bets',
              actorId: playerId,
            })
          }
        >
          Clear My Bets
        </button>
      </div>

      {/* Interactive Craps Board */}
      <CrapsBoard
        room={room}
        selectedChip={selectedChip}
        disabled={isSubmitting}
        onPlaceBet={(betType: BetType) =>
          void sendAction({
            kind: 'place_bet',
            actorId: playerId,
            betType,
            amount: selectedChip,
          })
        }
      />

      {/* Roll History & Table Log */}
      <div className={styles.bottomGrid}>
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Roll History</h2>
          {room.rollHistory.length === 0 ? (
            <p className={styles.rollSub}>No rolls yet.</p>
          ) : (
            <ul className={styles.logList}>
              {room.rollHistory.map((r) => (
                <li key={r.id} className={styles.logItem}>
                  <strong>
                    #{r.rollNumber} [{r.die1}+{r.die2}={r.total}]
                  </strong>{' '}
                  {r.callout} ({r.shooterName})
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Table Activity</h2>
          <ul className={styles.logList}>
            {room.activityLog.map((entry, idx) => (
              <li key={idx} className={styles.logItem}>
                {entry}
              </li>
            ))}
          </ul>
        </section>
      </div>

      {/* Host Controls Drawer */}
      {showHostDrawer && isHost ? (
        <HostControlsDrawer
          room={room}
          actorId={playerId}
          onClose={() => setShowHostDrawer(false)}
          onAction={sendAction}
        />
      ) : null}
    </div>
  );
}
