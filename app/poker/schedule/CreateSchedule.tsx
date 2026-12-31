'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  defaultDateRange,
  enumerateDates,
  MAX_RANGE_DAYS,
} from '@/lib/poker-schedule/dates';
import {
  DEFAULT_EXPECTED_COUNT,
  MAX_EXPECTED_COUNT,
  MIN_EXPECTED_COUNT,
} from '@/lib/poker-schedule/schemas';
import { CalendarPicker } from './CalendarPicker';
import s from './schedule.module.css';

export function CreateSchedule() {
  const router = useRouter();
  const initialRange = useMemo(() => defaultDateRange(), []);

  const [title, setTitle] = useState('');
  const [startDate, setStartDate] = useState(initialRange.startDate);
  const [endDate, setEndDate] = useState(initialRange.endDate);
  const [expectedCount, setExpectedCount] = useState(String(DEFAULT_EXPECTED_COUNT));
  const [name, setName] = useState('');
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const rangeDates = useMemo(() => {
    const all = enumerateDates(startDate, endDate);
    return all.length <= MAX_RANGE_DAYS ? all : [];
  }, [startDate, endDate]);

  const validSelected = useMemo(() => {
    const allowed = new Set(rangeDates);
    return new Set(selectedDates.filter((d) => allowed.has(d)));
  }, [rangeDates, selectedDates]);

  function toggleDate(date: string) {
    setSelectedDates((prev) =>
      prev.includes(date) ? prev.filter((d) => d !== date) : [...prev, date],
    );
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');

    const parsedCount = Number.parseInt(expectedCount, 10);
    if (
      !Number.isInteger(parsedCount) ||
      parsedCount < MIN_EXPECTED_COUNT ||
      parsedCount > MAX_EXPECTED_COUNT
    ) {
      setError(
        `Enter between ${MIN_EXPECTED_COUNT} and ${MAX_EXPECTED_COUNT} players.`,
      );
      return;
    }

    if (rangeDates.length === 0) {
      setError(`Choose a valid date range up to ${MAX_RANGE_DAYS} days.`);
      return;
    }

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Enter your name.');
      return;
    }

    setBusy(true);
    try {
      const response = await fetch('/api/poker/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim() || undefined,
          startDate,
          endDate,
          expectedCount: parsedCount,
          name: trimmedName,
          availableDates: Array.from(validSelected).sort(),
        }),
      });
      const payload = (await response.json()) as { id?: string; error?: string };
      if (!response.ok || !payload.id) {
        setError(payload.error ?? 'Could not create schedule.');
        return;
      }
      router.push(`/poker/schedule/${payload.id}?created=1`);
    } catch {
      setError('Network error while creating schedule.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={s.container}>
      <nav className={s.topBar} aria-label="Poker navigation">
        <Link href="/poker" className={s.topLink}>
          ← Nakano Poker table
        </Link>
      </nav>

      <header className={s.header}>
        <div className={s.suits} aria-hidden="true">
          ♠ ♥ ♦ ♣
        </div>
        <h1 className={s.title}>
          Poker <span className={s.titleAccent}>Schedule</span>
        </h1>
        <p className={s.subtitle}>
          Pick the date range and mark the days you’re free. Share the link — once
          everyone fills in their dates, the best nights appear automatically.
        </p>
      </header>

      <form className={s.panel} onSubmit={handleSubmit}>
        <div className={s.fieldGrid}>
          <label className={s.field}>
            <span className={s.fieldLabel}>Start date</span>
            <input
              type="date"
              className={s.input}
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              required
            />
          </label>

          <label className={s.field}>
            <span className={s.fieldLabel}>End date</span>
            <input
              type="date"
              className={s.input}
              value={endDate}
              min={startDate}
              onChange={(e) => setEndDate(e.target.value)}
              required
            />
          </label>

          <label className={s.field}>
            <span className={s.fieldLabel}>Number of players</span>
            <input
              type="number"
              className={s.input}
              min={MIN_EXPECTED_COUNT}
              max={MAX_EXPECTED_COUNT}
              value={expectedCount}
              onChange={(e) => setExpectedCount(e.target.value)}
              required
            />
          </label>
        </div>

        <label className={s.field}>
          <span className={s.fieldLabel}>Title (optional)</span>
          <input
            type="text"
            className={s.input}
            maxLength={48}
            placeholder="Poker Night"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>

        <label className={s.field}>
          <span className={s.fieldLabel}>Your name</span>
          <input
            type="text"
            className={s.input}
            maxLength={24}
            placeholder="Your name"
            autoComplete="nickname"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </label>

        <div className={s.field}>
          <span className={s.fieldLabel}>Days you’re free</span>
          <CalendarPicker
            dates={rangeDates}
            selected={validSelected}
            onToggle={toggleDate}
            onReplace={setSelectedDates}
          />
        </div>

        {error && (
          <div role="alert" className={s.errorBox}>
            {error}
          </div>
        )}

        <button type="submit" className={s.goldButton} disabled={busy}>
          {busy ? 'Creating schedule…' : 'Create schedule & get link'}
        </button>
      </form>
    </div>
  );
}
