import { enumerateDates, formatShortDate } from './dates';
import type { PokerScheduleDocument } from './schemas';

export type DayTally = {
  date: string;
  available: string[];
  unavailable: string[];
  count: number;
};

export type ScheduleResults =
  | { kind: 'waiting'; remaining: number }
  | { kind: 'all_free'; bestDays: DayTally[]; runnerUpDays: DayTally[] }
  | { kind: 'partial'; bestCount: number; bestDays: DayTally[] };

export type PublicResponse = {
  name: string;
  availableDates: string[];
  updatedAt: string;
};

export type ScheduleView = {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  dates: string[];
  expectedCount: number;
  responses: PublicResponse[];
  isComplete: boolean;
  dayTallies: DayTally[];
  results: ScheduleResults;
  createdAt: string;
  updatedAt: string;
};

export function normalizeParticipantName(name: string): string {
  return name.trim().toLowerCase();
}

export function dedupeSortedDates(dates: string[]): string[] {
  return Array.from(new Set(dates)).sort();
}

export function buildScheduleView(doc: PokerScheduleDocument): ScheduleView {
  const dates = enumerateDates(doc.startDate, doc.endDate);
  const responses: PublicResponse[] = doc.responses.map((entry) => ({
    name: entry.name,
    availableDates: dedupeSortedDates(entry.availableDates),
    updatedAt: entry.updatedAt,
  }));

  const responseSets = responses.map((entry) => ({
    name: entry.name,
    dates: new Set(entry.availableDates),
  }));

  const dayTallies: DayTally[] = dates.map((date) => {
    const available: string[] = [];
    const unavailable: string[] = [];
    for (const entry of responseSets) {
      if (entry.dates.has(date)) available.push(entry.name);
      else unavailable.push(entry.name);
    }
    return { date, available, unavailable, count: available.length };
  });

  const respondedCount = responses.length;
  const isComplete = respondedCount >= doc.expectedCount;

  let results: ScheduleResults;
  if (!isComplete) {
    results = { kind: 'waiting', remaining: doc.expectedCount - respondedCount };
  } else {
    const allFree = dayTallies.filter((tally) => tally.count === respondedCount);
    if (allFree.length > 0) {
      const runnerUpThreshold = Math.max(1, respondedCount - 1);
      const runnerUpDays = dayTallies.filter(
        (tally) => tally.count === runnerUpThreshold && tally.count < respondedCount,
      );
      results = { kind: 'all_free', bestDays: allFree, runnerUpDays };
    } else {
      const bestCount = dayTallies.reduce((max, tally) => Math.max(max, tally.count), 0);
      const bestDays =
        bestCount > 0 ? dayTallies.filter((tally) => tally.count === bestCount) : [];
      results = { kind: 'partial', bestCount, bestDays };
    }
  }

  return {
    id: doc._id,
    title: doc.title,
    startDate: doc.startDate,
    endDate: doc.endDate,
    dates,
    expectedCount: doc.expectedCount,
    responses,
    isComplete,
    dayTallies,
    results,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export function formatShareSummary(view: ScheduleView, shareUrl: string): string {
  const { results } = view;
  const total = view.responses.length;
  if (results.kind === 'all_free') {
    const days = results.bestDays.map((d) => `• ${formatShortDate(d.date)} (${d.count}/${total} free)`).join('\n');
    return `${view.title} — everyone is free on:\n${days}\n${shareUrl}`;
  }
  if (results.kind === 'partial') {
    if (results.bestDays.length === 0) {
      return `${view.title} — no days had anyone free yet.\n${shareUrl}`;
    }
    const days = results.bestDays
      .map(
        (d) =>
          `• ${formatShortDate(d.date)} (${d.count}/${total} free — out: ${d.unavailable.join(', ')})`,
      )
      .join('\n');
    return `${view.title} — no day works for all ${total}, closest options:\n${days}\n${shareUrl}`;
  }
  return `${view.title} — ${total}/${view.expectedCount} responded. Add your free days: ${shareUrl}`;
}
