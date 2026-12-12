'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { DEFAULT_DICE_SET, type DicePairSet } from '@/lib/craps/diceSet';
import { applyRoomAction, CrapsRuleError } from '@/lib/craps/engine';
import { parseDealerCommand } from '@/lib/craps/nlp';
import type { BetType, CrapsRoom, RoomAction } from '@/lib/craps/schemas';
import type { ThrowTrajectory } from '@/lib/craps/throwPhysics';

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

const CrapsWebGLStage = dynamic(
  () => import('./CrapsWebGLStage').then((m) => m.CrapsWebGLStage),
  { ssr: false },
);

const CHIP_DENOMS = [5, 10, 25, 50, 100] as const;
const CHIP_COLORS: Record<number, string> = {
  5: '#dc2626',
  10: '#2563eb',
  25: '#16a34a',
  50: '#ea580c',
  100: '#1f2937',
};

interface PendingBetAction {
  id: string;
  action: RoomAction;
}

function playChipClick(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1650, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(520, ctx.currentTime + 0.045);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.055);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.06);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 120);
  } catch {
    // Ignore audio errors on restricted devices
  }
}

interface CrapsRoomClientProps {
  initialRoom: CrapsRoom;
}

export function CrapsRoomClient({ initialRoom }: CrapsRoomClientProps) {
  const [serverRoom, setServerRoom] = useState<CrapsRoom>(initialRoom);
  const [pendingBets, setPendingBets] = useState<PendingBetAction[]>([]);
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

  // Mobile portrait rotate-to-landscape prompt dismissal
  const [dismissedRotatePrompt, setDismissedRotatePrompt] = useState(false);

  // 3D WebGL Dice-Setting & Roll Stage state
  const [diceSet, setDiceSet] = useState<DicePairSet>(DEFAULT_DICE_SET);
  const [stageOpen, setStageOpen] = useState(false);
  const [stageMode, setStageMode] = useState<'setting' | 'rolling' | 'result'>('setting');
  const [activeThrowTrajectory, setActiveThrowTrajectory] =
    useState<ThrowTrajectory | null>(null);
  const [revealedRollId, setRevealedRollId] = useState<string | null>(
    initialRoom.lastRoll?.id ?? null,
  );
  const seenRollIdRef = useRef<string | null>(initialRoom.lastRoll?.id ?? null);
  const betQueueRef = useRef<Promise<void>>(Promise.resolve());
  const nextPendingIdRef = useRef(0);
  const inFlightBetsCountRef = useRef(0);
  const deferredSseRoomRef = useRef<CrapsRoom | null>(null);

  // Compute instant optimistic display room from authoritative serverRoom + queued local bets
  const room = useMemo(() => {
    if (pendingBets.length === 0) return serverRoom;
    let current = serverRoom;
    for (const item of pendingBets) {
      try {
        current = applyRoomAction(current, item.action).room;
      } catch {
        // Ignore stale optimistic action that will reconcile when its POST settles
      }
    }
    return current;
  }, [serverRoom, pendingBets]);

  const roomRef = useRef(room);
  roomRef.current = room;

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
        if (inFlightBetsCountRef.current > 0) {
          if (
            !deferredSseRoomRef.current ||
            nextRoom.version >= deferredSseRoomRef.current.version
          ) {
            deferredSseRoomRef.current = nextRoom;
          }
        } else {
          setServerRoom((prev) => (nextRoom.version >= prev.version ? nextRoom : prev));
        }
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

  const me = useMemo(
    () => room.players.find((p) => p.id === playerId) ?? null,
    [room.players, playerId],
  );
  const isHost = Boolean(playerId && room.hostId === playerId);
  const isSeated = me?.status === 'seated';
  const isPending = me?.status === 'pending';

  // Auto-show the 3D WebGL roll stage whenever a new roll lands for seated players;
  // keep results hidden until the 3D dice physics actually settle via handleRollSettled.
  useEffect(() => {
    const currentRollId = serverRoom.lastRoll?.id ?? null;
    if (!currentRollId || currentRollId === seenRollIdRef.current) return;
    seenRollIdRef.current = currentRollId;
    if (!isSeated) {
      setRevealedRollId(currentRollId);
      return;
    }

    setStageMode('rolling');
    setStageOpen(true);

    // Safety fallback only if the user closes the 3D table before animation settles
    const fallbackTimer = window.setTimeout(() => {
      setStageMode((prev) => (prev === 'rolling' ? 'result' : prev));
      setRevealedRollId(currentRollId);
    }, 3200);
    return () => window.clearTimeout(fallbackTimer);
  }, [serverRoom.lastRoll?.id, isSeated]);

  const handleRollSettled = useCallback(() => {
    const latestId = serverRoom.lastRoll?.id ?? null;
    setStageMode('result');
    if (latestId) {
      setRevealedRollId(latestId);
    }
  }, [serverRoom.lastRoll?.id]);

  const postActionRequest = useCallback(
    async (action: RoomAction) => {
      const token = getRoomPlayerToken(serverRoom.roomId);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (token) {
        headers['x-craps-token'] = token;
      }
      const res = await fetch(`/api/craps/rooms/${serverRoom.roomId}/action`, {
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
      return { ok: res.ok, data };
    },
    [serverRoom.roomId],
  );

  // Instant optimistic bet path (<1ms UI feedback, sequential background sync, zero board lock)
  const sendOptimisticBetAction = useCallback(
    (action: RoomAction) => {
      setError(null);
      try {
        const preview = applyRoomAction(roomRef.current, action);
        if (preview.dealerReply) {
          setDealerReply(preview.dealerReply);
        }
      } catch (err) {
        if (err instanceof CrapsRuleError) {
          setError(err.message);
          return;
        }
      }

      playChipClick();
      const pendingId = `bet-${++nextPendingIdRef.current}`;
      inFlightBetsCountRef.current += 1;
      setPendingBets((prev) => [...prev, { id: pendingId, action }]);

      betQueueRef.current = betQueueRef.current
        .then(async () => {
          let nextAuthoritativeRoom: CrapsRoom | null = null;
          let nextDealerReply: string | null = null;
          let nextError: string | null = null;
          try {
            const { ok, data } = await postActionRequest(action);
            if (!ok || !data.room) {
              nextError = data.error ?? 'Bet could not be placed.';
            } else {
              if (data.playerToken) {
                saveRoomPlayerToken(data.room.roomId, data.playerToken);
              }
              nextAuthoritativeRoom = data.room;
              if (data.dealerReply) {
                nextDealerReply = data.dealerReply;
              }
            }
          } catch {
            nextError = 'Connection error — bet could not be synced.';
          }

          inFlightBetsCountRef.current = Math.max(0, inFlightBetsCountRef.current - 1);
          const deferred =
            inFlightBetsCountRef.current === 0 ? deferredSseRoomRef.current : null;
          if (inFlightBetsCountRef.current === 0) {
            deferredSseRoomRef.current = null;
          }
          const reconciledRoom =
            nextAuthoritativeRoom && deferred
              ? deferred.version >= nextAuthoritativeRoom.version
                ? deferred
                : nextAuthoritativeRoom
              : nextAuthoritativeRoom ?? deferred;

          // Batch pending removal + serverRoom update synchronously so bankroll never double-debits
          setPendingBets((prev) => prev.filter((item) => item.id !== pendingId));
          if (reconciledRoom) {
            setServerRoom((prev) =>
              reconciledRoom.version >= prev.version ? reconciledRoom : prev,
            );
          }
          if (nextDealerReply) {
            setDealerReply(nextDealerReply);
          }
          if (nextError) {
            setError(nextError);
          }
        })
        .catch(() => {
          inFlightBetsCountRef.current = Math.max(0, inFlightBetsCountRef.current - 1);
          setPendingBets((prev) => prev.filter((item) => item.id !== pendingId));
        });
    },
    [postActionRequest],
  );

  const sendAction = useCallback(
    async (action: RoomAction) => {
      setIsSubmitting(true);
      setError(null);
      try {
        // Ensure any in-flight optimistic bets land before rolling or structural changes
        await betQueueRef.current;
        const { ok, data } = await postActionRequest(action);
        if (!ok || !data.room) {
          setError(data.error ?? 'Action could not be completed.');
          return;
        }
        if (data.playerToken) {
          saveRoomPlayerToken(data.room.roomId, data.playerToken);
        }
        setServerRoom((prev) =>
          data.room && data.room.version >= prev.version ? data.room : prev,
        );
        if (data.dealerReply) {
          setDealerReply(data.dealerReply);
        }
      } catch {
        setError('Connection error — please try again.');
      } finally {
        setIsSubmitting(false);
      }
    },
    [postActionRequest],
  );

  const pendingCount = room.players.filter((p) => p.status === 'pending').length;
  const seatedPlayers = useMemo(
    () =>
      room.players
        .filter((p) => p.status === 'seated')
        .sort((a, b) => a.seat - b.seat),
    [room.players],
  );

  const canRoll = Boolean(isSeated && (playerId === room.shooterId || isHost));
  const shooter = room.players.find((p) => p.id === room.shooterId);

  const handleCopyInvite = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleRequestLandscape = async () => {
    try {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (mode: string) => Promise<void>;
      };
      if (orientation?.lock) {
        await orientation.lock('landscape');
      }
    } catch {
      // Browsers on iOS Safari disallow programmatic orientation lock; user rotates manually
    }
  };

  const handleTriggerRoll = useCallback(
    (trajectory?: ThrowTrajectory) => {
      if (!playerId || !canRoll) return;
      setActiveThrowTrajectory(trajectory ?? null);
      setStageMode('rolling');
      setStageOpen(true);
      void sendAction({
        kind: 'roll_dice',
        actorId: playerId,
      });
    },
    [playerId, canRoll, sendAction],
  );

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
                host clicks Approve. Tip: rotate your phone sideways for the full landscape
                craps table!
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
      {/* Mobile Portrait Rotate-to-Landscape Prompt */}
      {!dismissedRotatePrompt ? (
        <div
          className={styles.landscapePrompt}
          data-testid="landscape-prompt"
          role="region"
          aria-label="Rotate device to landscape"
        >
          <div className={styles.landscapePromptCard}>
            <div className={styles.rotatePhoneIcon} aria-hidden="true">
              <span className={styles.rotatePhoneBody} />
            </div>
            <h2 className={styles.landscapePromptTitle}>
              Rotate to Landscape for the Full Craps Table
            </h2>
            <p className={styles.landscapePromptSub}>
              Turn your phone sideways to see the authentic casino felt, side-by-side center
              props, and 3D dice-setting table.
            </p>
            <div className={styles.landscapePromptActions}>
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => void handleRequestLandscape()}
              >
                Enter Landscape Mode
              </button>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => setDismissedRotatePrompt(true)}
                data-testid="continue-portrait-btn"
              >
                Continue in Portrait
              </button>
            </div>
          </div>
        </div>
      ) : null}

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
        hideUnsettledRoll={Boolean(room.lastRoll && room.lastRoll.id !== revealedRollId)}
        onOpenSetDice={() => {
          setActiveThrowTrajectory(null);
          setStageMode('setting');
          setStageOpen(true);
        }}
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
        onSendCommand={async (command) => {
          const parsed = parseDealerCommand(command, roomRef.current.settings.minBet);
          const includesRoll =
            parsed.ok && parsed.operations.some((op) => op.kind === 'roll');
          if (includesRoll) {
            await sendAction({
              kind: 'dealer_command',
              actorId: playerId,
              command,
            });
            return;
          }
          sendOptimisticBetAction({
            kind: 'dealer_command',
            actorId: playerId,
            command,
          });
        }}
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
            sendOptimisticBetAction({
              kind: 'clear_bets',
              actorId: playerId,
            })
          }
        >
          Clear My Bets
        </button>
      </div>

      {/* Interactive Authentic Craps Board */}
      <CrapsBoard
        room={room}
        selectedChip={selectedChip}
        disabled={isSubmitting}
        onPlaceBet={(betType: BetType) =>
          sendOptimisticBetAction({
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

      {/* Interactive 3D WebGL Craps Table & Superstitious Dice Setting */}
      <CrapsWebGLStage
        open={stageOpen}
        mode={stageMode}
        canRoll={canRoll}
        isSubmitting={isSubmitting}
        shooterName={shooter?.nickname ?? 'Host'}
        point={room.point}
        lastRoll={room.lastRoll}
        diceSet={diceSet}
        activeThrowTrajectory={activeThrowTrajectory}
        onChangeDiceSet={setDiceSet}
        onThrowDice={handleTriggerRoll}
        onRollSettled={handleRollSettled}
        onResetToSetting={() => {
          setActiveThrowTrajectory(null);
          setStageMode('setting');
        }}
        onClose={() => {
          setStageOpen(false);
          if (serverRoom.lastRoll?.id) {
            setRevealedRollId(serverRoom.lastRoll.id);
          }
        }}
      />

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
