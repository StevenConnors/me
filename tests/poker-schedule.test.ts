import { describe, expect, it } from 'vitest';
import { buildScheduleView, formatShareSummary } from '@/lib/poker-schedule/compute';
import {
  enumerateDates,
  formatAccessibleDate,
  formatRangeLabel,
  groupDatesIntoMonths,
  isValidIsoDate,
} from '@/lib/poker-schedule/dates';
import {
  createScheduleInputSchema,
  type PokerScheduleDocument,
} from '@/lib/poker-schedule/schemas';

describe('poker schedule date helpers', () => {
  it('validates real calendar dates and rejects impossible ones', () => {
    expect(isValidIsoDate('2027-01-15')).toBe(true);
    expect(isValidIsoDate('2028-02-29')).toBe(true);
    expect(isValidIsoDate('2027-02-29')).toBe(false);
    expect(isValidIsoDate('2027-13-01')).toBe(false);
    expect(isValidIsoDate('not-a-date')).toBe(false);
  });

  it('enumerates inclusive ranges across month boundaries', () => {
    expect(enumerateDates('2027-01-30', '2027-02-02')).toEqual([
      '2027-01-30',
      '2027-01-31',
      '2027-02-01',
      '2027-02-02',
    ]);
    expect(enumerateDates('2027-02-05', '2027-02-01')).toEqual([]);
  });

  it('formats accessible dates and groups months with leading weekday padding', () => {
    expect(formatAccessibleDate('2027-01-10')).toBe('Sunday, January 10, 2027');
    expect(formatRangeLabel('2027-01-08', '2027-01-12')).toBe('Jan 8–12, 2027');
    const months = groupDatesIntoMonths(['2027-01-08', '2027-01-09', '2027-01-10']);
    expect(months).toHaveLength(1);
    expect(months[0].label).toBe('January 2027');
    // 2027-01-08 is Friday (weekday 5) -> 5 pad cells before day 8
    expect(months[0].cells.slice(0, 5).every((c) => c.kind === 'pad')).toBe(true);
    expect(months[0].cells[5]).toMatchObject({ kind: 'day', date: '2027-01-08', day: 8 });
  });
});

describe('poker schedule schemas', () => {
  it('defaults expectedCount to 5 and rejects out-of-range dates or inverted ranges', () => {
    const ok = createScheduleInputSchema.safeParse({
      startDate: '2027-01-08',
      endDate: '2027-01-12',
      name: 'Steven',
      availableDates: ['2027-01-09'],
    });
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data.expectedCount).toBe(5);

    const inverted = createScheduleInputSchema.safeParse({
      startDate: '2027-01-12',
      endDate: '2027-01-08',
      name: 'Steven',
      availableDates: [],
    });
    expect(inverted.success).toBe(false);

    const outside = createScheduleInputSchema.safeParse({
      startDate: '2027-01-08',
      endDate: '2027-01-12',
      name: 'Steven',
      availableDates: ['2027-01-20'],
    });
    expect(outside.success).toBe(false);
  });
});

describe('buildScheduleView', () => {
  const baseDoc: PokerScheduleDocument = {
    _id: 'abc12345',
    title: 'Poker Night',
    startDate: '2027-01-08',
    endDate: '2027-01-10',
    expectedCount: 3,
    responses: [
      {
        name: 'Steven',
        normalizedName: 'steven',
        availableDates: ['2027-01-09', '2027-01-10'],
        updatedAt: '2027-01-01T00:00:00.000Z',
      },
      {
        name: 'Kenji',
        normalizedName: 'kenji',
        availableDates: ['2027-01-08', '2027-01-10'],
        updatedAt: '2027-01-01T00:01:00.000Z',
      },
    ],
    version: 1,
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:01:00.000Z',
  };

  it('stays waiting until expectedCount responses arrive', () => {
    const view = buildScheduleView(baseDoc);
    expect(view.isComplete).toBe(false);
    expect(view.results).toEqual({ kind: 'waiting', remaining: 1 });
  });

  it('reveals all_free days when everyone shares at least one day', () => {
    const fullDoc: PokerScheduleDocument = {
      ...baseDoc,
      responses: [
        ...baseDoc.responses,
        {
          name: 'Mika',
          normalizedName: 'mika',
          availableDates: ['2027-01-10'],
          updatedAt: '2027-01-01T00:02:00.000Z',
        },
      ],
    };
    const view = buildScheduleView(fullDoc);
    expect(view.isComplete).toBe(true);
    expect(view.results.kind).toBe('all_free');
    if (view.results.kind === 'all_free') {
      expect(view.results.bestDays.map((d) => d.date)).toEqual(['2027-01-10']);
      expect(view.results.bestDays[0].available).toEqual(['Steven', 'Kenji', 'Mika']);
    }
    expect(formatShareSummary(view, 'https://example.com/poker/schedule/abc12345')).toContain(
      'Sun, Jan 10 (3/3 free)',
    );
  });

  it('reveals partial bestDays when no day works for everyone', () => {
    const partialDoc: PokerScheduleDocument = {
      ...baseDoc,
      responses: [
        ...baseDoc.responses,
        {
          name: 'Mika',
          normalizedName: 'mika',
          availableDates: ['2027-01-08'],
          updatedAt: '2027-01-01T00:02:00.000Z',
        },
      ],
    };
    const view = buildScheduleView(partialDoc);
    expect(view.isComplete).toBe(true);
    expect(view.results.kind).toBe('partial');
    if (view.results.kind === 'partial') {
      expect(view.results.bestCount).toBe(2);
      expect(view.results.bestDays.map((d) => d.date)).toEqual([
        '2027-01-08',
        '2027-01-10',
      ]);
    }
  });
});
