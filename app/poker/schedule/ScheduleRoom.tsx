'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  formatShareSummary,
  normalizeParticipantName,
  type ScheduleView,
} from '@/lib/poker-schedule/compute';
import { formatRangeLabel, formatShortDate } from '@/lib/poker-schedule/dates';
import { CalendarPicker } from './CalendarPicker';
import s from './schedule.module.css';

type ScheduleRoomProps = {
  initialSchedule: ScheduleView;
};

export function ScheduleRoom({ initialSchedule }: ScheduleRoomProps) {
  const searchParams = useSearchParams();
  const justCreated = searchParams.get('created') === '1';

  const [schedule, setSchedule] = useState<ScheduleView>(initialSchedule);
  const [submittedName, setSubmittedName] = useState<string | null>(() =>
    justCreated ? (initialSchedule.responses[0]?.name ?? null) : null,
  );
  const [showForm, setShowForm] = useState<boolean>(
    () => !justCreated && !initialSchedule.isComplete,
  );

  const [name, setName] = useState('');
  const [editingOriginalName, setEditingOriginalName] = useState<string | null>(null);
  const [autoLoadedFor, setAutoLoadedFor] = useState<string | null>(null);
  const [datesTouched, setDatesTouched] = useState(false);
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [shareUrl, setShareUrl] = useState('');

  useEffect(() => {
    setShareUrl(`${window.location.origin}/poker/schedule/${schedule.id}`);
  }, [schedule.id]);

  const tallyByDate = useMemo(() => {
    const map = new Map<string, number>();
    for (const tally of schedule.dayTallies) {
      map.set(tally.date, tally.count);
    }
    return map;
  }, [schedule.dayTallies]);

  const selectedSet = useMemo(() => new Set(selectedDates), [selectedDates]);

  const bestDateSet = useMemo(() => {
    if (schedule.results.kind === 'all_free' || schedule.results.kind === 'partial') {
      return new Set(schedule.results.bestDays.map((d) => d.date));
    }
    return new Set<string>();
  }, [schedule.results]);

  function toggleDate(date: string) {
    setDatesTouched(true);
    setSelectedDates((prev) =>
      prev.includes(date) ? prev.filter((d) => d !== date) : [...prev, date],
    );
  }

  function replaceDates(dates: string[]) {
    setDatesTouched(true);
    setSelectedDates(dates);
  }

  function handleNameChange(nextName: string) {
    setName(nextName);
    if (editingOriginalName === null && !datesTouched) {
      const normalized = normalizeParticipantName(nextName);
      const existing = normalized
        ? schedule.responses.find(
            (entry) => normalizeParticipantName(entry.name) === normalized,
          )
        : undefined;
      if (existing) {
        setSelectedDates(existing.availableDates);
        setAutoLoadedFor(existing.name);
      } else if (autoLoadedFor !== null) {
        setSelectedDates([]);
        setAutoLoadedFor(null);
      }
    }
  }

  function openEditFor(targetName: string | null) {
    if (targetName) {
      const normalized = normalizeParticipantName(targetName);
      const existing = schedule.responses.find(
        (entry) => normalizeParticipantName(entry.name) === normalized,
      );
      setName(existing?.name ?? targetName);
      setEditingOriginalName(existing?.name ?? null);
      setSelectedDates(existing?.availableDates ?? []);
    } else {
      setName('');
      setEditingOriginalName(null);
      setSelectedDates([]);
    }
    setAutoLoadedFor(null);
    setDatesTouched(false);
    setError('');
    setShowForm(true);
  }

  async function handleCopyLink() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  async function handleCopySummary() {
    const text = formatShareSummary(schedule, shareUrl);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSummary(true);
      window.setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Enter your name.');
      return;
    }

    setBusy(true);
    try {
      const response = await fetch(`/api/poker/schedule/${schedule.id}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          previousName: editingOriginalName ?? undefined,
          availableDates: selectedDates.slice().sort(),
        }),
      });
      const payload = (await response.json()) as ScheduleView & { error?: string };
      if (!response.ok || !payload.id) {
        setError(payload.error ?? 'Could not save availability.');
        return;
      }
      setSchedule(payload);
      setSubmittedName(trimmedName);
      setEditingOriginalName(null);
      setAutoLoadedFor(null);
      setDatesTouched(false);
      setShowForm(false);
    } catch {
      setError('Network error while saving availability.');
    } finally {
      setBusy(false);
    }
  }

  const respondedCount = schedule.responses.length;
  const totalLabel = `${respondedCount} of ${schedule.expectedCount} responded`;

  return (
    <div className={s.container}>
      <nav className={s.topBar} aria-label="Poker navigation">
        <Link href="/poker/schedule" className={s.topLink}>
          + New schedule
        </Link>
        <Link href="/poker" className={s.topLink}>
          Nakano Poker table →
        </Link>
      </nav>

      <header className={s.header}>
        <div className={s.suits} aria-hidden="true">
          ♠ ♥ ♦ ♣
        </div>
        <h1 className={s.title}>{schedule.title}</h1>
        <div className={s.metaRow}>
          <span className={s.pill}>
            {formatRangeLabel(schedule.startDate, schedule.endDate)}
          </span>
          <span
            className={
              schedule.isComplete ? `${s.pill} ${s.pillComplete}` : s.pill
            }
          >
            {totalLabel}
          </span>
        </div>
        {schedule.responses.length > 0 && (
          <div className={s.playerList} aria-label="Responded players">
            {schedule.responses.map((entry) => (
              <span key={entry.name} className={s.playerChip}>
                {entry.name}
              </span>
            ))}
          </div>
        )}
      </header>

      {schedule.results.kind === 'all_free' && (
        <section
          className={s.resultsPanel}
          aria-label="Schedule results"
        >
          <p className={s.sectionLabel}>Everyone’s in</p>
          <h2 className={s.resultsHeading}>
            {schedule.results.bestDays.length === 1
              ? 'Here is the day that works for everyone'
              : 'Here are the days that work for everyone'}
          </h2>

          <div className={s.optionCards}>
            {schedule.results.bestDays.map((day) => (
              <div key={day.date} className={s.optionCard}>
                <div className={s.optionTop}>
                  <span className={s.optionDate}>{formatShortDate(day.date)}</span>
                  <span className={s.optionCount}>
                    {day.count} / {respondedCount} free
                  </span>
                </div>
                <div className={s.optionNames}>
                  Everyone: {day.available.join(', ')}
                </div>
              </div>
            ))}
          </div>

          {schedule.results.runnerUpDays.length > 0 && (
            <p className={s.resultsSubtext}>
              Also close ({respondedCount - 1}/{respondedCount} free):{' '}
              {schedule.results.runnerUpDays
                .map((d) => formatShortDate(d.date))
                .join(' · ')}
            </p>
          )}

          <div className={s.actionsRow}>
            <button
              type="button"
              className={s.goldButton}
              onClick={handleCopySummary}
            >
              {copiedSummary ? 'Summary copied!' : 'Copy summary'}
            </button>
            <Link href="/poker" className={`${s.button} ${s.linkButton}`}>
              Open a poker table
            </Link>
          </div>
        </section>
      )}

      {schedule.results.kind === 'partial' && (
        <section
          className={`${s.resultsPanel} ${s.resultsPanelPartial}`}
          aria-label="Schedule results"
        >
          <p className={s.sectionLabel}>Everyone’s in</p>
          <h2 className={s.resultsHeading}>
            No day works for all {respondedCount} players
          </h2>
          <p className={s.resultsSubtext}>
            {schedule.results.bestDays.length > 0
              ? 'Here are the closest options:'
              : 'No one marked any free days in this range.'}
          </p>

          {schedule.results.bestDays.length > 0 && (
            <div className={s.optionCards}>
              {schedule.results.bestDays.map((day) => (
                <div
                  key={day.date}
                  className={`${s.optionCard} ${s.optionCardPartial}`}
                >
                  <div className={s.optionTop}>
                    <span className={s.optionDate}>{formatShortDate(day.date)}</span>
                    <span className={s.optionCount}>
                      {day.count} / {respondedCount} free
                    </span>
                  </div>
                  <div className={s.optionNames}>
                    Free: {day.available.join(', ')}
                  </div>
                  {day.unavailable.length > 0 && (
                    <div className={s.optionMissing}>
                      Can’t make it: {day.unavailable.join(', ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className={s.actionsRow}>
            <button
              type="button"
              className={s.goldButton}
              onClick={handleCopySummary}
            >
              {copiedSummary ? 'Summary copied!' : 'Copy summary'}
            </button>
            <Link href="/poker/schedule" className={`${s.button} ${s.linkButton}`}>
              Try another date range
            </Link>
          </div>
        </section>
      )}

      <section className={s.panel} aria-label="Share schedule">
        <div className={s.sectionHeader}>
          <h2 className={s.sectionLabel}>
            {schedule.results.kind === 'waiting'
              ? `Share with friends (${schedule.results.remaining} more to go)`
              : 'Share link'}
          </h2>
        </div>
        <div className={s.shareBox}>
          <input
            type="text"
            readOnly
            className={s.shareInput}
            aria-label="Shareable schedule link"
            value={shareUrl || `/poker/schedule/${schedule.id}`}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button type="button" className={s.button} onClick={handleCopyLink}>
            {copiedLink ? 'Copied!' : 'Copy link'}
          </button>
        </div>
      </section>

      {showForm ? (
        <form className={s.panel} onSubmit={handleSubmit}>
          <div className={s.sectionHeader}>
            <h2 className={s.sectionLabel}>
              {editingOriginalName ? `Update ${editingOriginalName}’s availability` : 'Add your availability'}
            </h2>
            {schedule.isComplete && (
              <button
                type="button"
                className={s.chipButton}
                onClick={() => setShowForm(false)}
              >
                Cancel
              </button>
            )}
          </div>

          {schedule.responses.length > 0 && schedule.isComplete && (
            <div className={s.field}>
              <span className={s.fieldLabel}>Load saved dates for</span>
              <div className={s.quickActions}>
                {schedule.responses.map((entry) => (
                  <button
                    key={entry.name}
                    type="button"
                    className={s.chipButton}
                    onClick={() => openEditFor(entry.name)}
                  >
                    {entry.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <label className={s.field}>
            <span className={s.fieldLabel}>Your name</span>
            <input
              type="text"
              className={s.input}
              maxLength={24}
              placeholder="Your name"
              autoComplete="nickname"
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              required
            />
          </label>

          <div className={s.field}>
            <span className={s.fieldLabel}>Days you’re free</span>
            <CalendarPicker
              dates={schedule.dates}
              selected={selectedSet}
              onToggle={toggleDate}
              onReplace={replaceDates}
              tallyByDate={tallyByDate}
            />
          </div>

          {error && (
            <div role="alert" className={s.errorBox}>
              {error}
            </div>
          )}

          <button type="submit" className={s.goldButton} disabled={busy}>
            {busy ? 'Saving…' : 'Save availability'}
          </button>
        </form>
      ) : (
        <section className={s.panel}>
          <div className={s.savedBanner}>
            <p className={s.savedText}>
              {submittedName
                ? `${submittedName}, your dates are saved.`
                : 'Need to change someone’s availability?'}
            </p>
            <div className={s.actionsRow}>
              <button
                type="button"
                className={s.button}
                onClick={() => openEditFor(submittedName)}
              >
                {submittedName ? 'Update my dates' : 'Update dates'}
              </button>
              {!schedule.isComplete && (
                <button
                  type="button"
                  className={s.chipButton}
                  onClick={() => openEditFor(null)}
                >
                  Add another player
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      <section className={s.panel} aria-label="All days breakdown">
        <div className={s.sectionHeader}>
          <h2 className={s.sectionLabel}>Day-by-day availability</h2>
        </div>
        <div className={s.breakdownList}>
          {schedule.dayTallies.map((day) => {
            const isBest = bestDateSet.has(day.date);
            return (
              <div
                key={day.date}
                className={
                  isBest ? `${s.breakdownRow} ${s.breakdownRowBest}` : s.breakdownRow
                }
              >
                <span className={s.breakdownDate}>{formatShortDate(day.date)}</span>
                <span className={s.breakdownNames}>
                  {day.available.length > 0 ? day.available.join(', ') : 'No one yet'}
                </span>
                <span className={s.breakdownCount}>
                  {day.count} / {respondedCount}
                </span>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
