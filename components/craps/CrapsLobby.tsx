'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import type { HouseMode, RotationMode } from '@/lib/craps/schemas';

import styles from './craps.module.css';
import { getOrCreateSessionPlayerId, saveRoomPlayerToken } from './session';

export function CrapsLobby() {
  const router = useRouter();
  const [nickname, setNickname] = useState('');
  const [tableName, setTableName] = useState('');
  const [minBet, setMinBet] = useState('10');
  const [defaultBuyIn, setDefaultBuyIn] = useState('500');
  const [shooterMode, setShooterMode] = useState<RotationMode>('rotating');
  const [houseMode, setHouseMode] = useState<HouseMode>('bank');
  const [bonusesEnabled, setBonusesEnabled] = useState(true);
  const [joinCode, setJoinCode] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = nickname.trim();
    if (!cleanName) {
      setError('Enter your nickname to open a table.');
      return;
    }

    setCreating(true);
    setError(null);
    try {
      const hostId = getOrCreateSessionPlayerId();
      const res = await fetch('/api/craps/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostId,
          nickname: cleanName,
          tableName: tableName.trim() || `${cleanName}'s Craps Table`,
          minBet: Math.max(1, Number.parseInt(minBet, 10) || 10),
          defaultBuyIn: Math.max(10, Number.parseInt(defaultBuyIn, 10) || 500),
          shooterMode,
          houseMode,
          enabledBets: {
            bonuses: bonusesEnabled,
          },
        }),
      });
      const data = (await res.json()) as {
        room?: { roomId: string };
        playerToken?: string;
        error?: string;
      };
      if (!res.ok || !data.room) {
        setError(data.error ?? 'Could not create table.');
        setCreating(false);
        return;
      }
      if (data.playerToken) {
        saveRoomPlayerToken(data.room.roomId, data.playerToken);
      }
      router.push(`/craps/${data.room.roomId}`);
    } catch {
      setError('Network error while creating table.');
      setCreating(false);
    }
  };

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      setError('Enter a valid 6-character room code.');
      return;
    }
    router.push(`/craps/${code}`);
  };

  return (
    <div className={styles.lobbyWrap}>
      <header className={styles.hero}>
        <span className={styles.heroEyebrow}>Friends Table • Live Sync • Voice Dealer</span>
        <h1 className={styles.heroTitle}>House Craps</h1>
        <p className={styles.heroSub}>
          Open a private table, drop the invite link in your group chat, call out bets like
          &ldquo;put 30 on 4&rdquo;, and roll together in real time.
        </p>
      </header>

      <div className={styles.lobbyGrid}>
        <form className={styles.card} onSubmit={handleCreate}>
          <h2 className={styles.cardTitle}>Open a New Table</h2>

          <div className={styles.fieldGrid}>
            <label className={styles.field}>
              <span className={styles.label}>Your Nickname</span>
              <input
                type="text"
                className={styles.input}
                placeholder="e.g. Yuji"
                maxLength={24}
                required
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
              />
            </label>

            <label className={styles.field}>
              <span className={styles.label}>Table Name</span>
              <input
                type="text"
                className={styles.input}
                placeholder="Friday Craps"
                maxLength={48}
                value={tableName}
                onChange={(e) => setTableName(e.target.value)}
              />
            </label>
          </div>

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
              <span className={styles.label}>Starting Buy-in ($)</span>
              <input
                type="number"
                min={10}
                className={styles.input}
                value={defaultBuyIn}
                onChange={(e) => setDefaultBuyIn(e.target.value)}
              />
            </label>
          </div>

          <div className={styles.fieldGrid}>
            <label className={styles.field}>
              <span className={styles.label}>Shooter Rotation</span>
              <select
                className={styles.select}
                value={shooterMode}
                onChange={(e) =>
                  setShooterMode(
                    e.target.value === 'designated' ? 'designated' : 'rotating',
                  )
                }
              >
                <option value="rotating">Rotating (on Seven-Out)</option>
                <option value="designated">Designated Shooter</option>
              </select>
            </label>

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
          </div>

          <label className={styles.toggleRow} style={{ marginBottom: 14 }}>
            <span>Enable Bonus Bets (All / Tall / Small)</span>
            <input
              type="checkbox"
              checked={bonusesEnabled}
              onChange={(e) => setBonusesEnabled(e.target.checked)}
            />
          </label>

          <button
            type="submit"
            className={styles.primaryBtn}
            style={{ width: '100%' }}
            disabled={creating}
          >
            {creating ? 'Opening Table...' : 'Create Table'}
          </button>
        </form>

        <form className={styles.card} onSubmit={handleJoin}>
          <h2 className={styles.cardTitle}>Join a Friend&apos;s Table</h2>
          <p className={styles.rollSub} style={{ marginTop: 0, marginBottom: 14 }}>
            Enter the 6-character room code or open the invite link your host shared.
          </p>

          <label className={styles.field}>
            <span className={styles.label}>Room Code</span>
            <input
              type="text"
              className={styles.input}
              placeholder="e.g. K7M2P9"
              maxLength={6}
              style={{ textTransform: 'uppercase', letterSpacing: '0.12em', fontWeight: 700 }}
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
            />
          </label>

          <button
            type="submit"
            className={styles.secondaryBtn}
            style={{ width: '100%' }}
          >
            Join Table
          </button>

          {error ? (
            <div role="alert" className={styles.alertError}>
              {error}
            </div>
          ) : null}
        </form>
      </div>
    </div>
  );
}
