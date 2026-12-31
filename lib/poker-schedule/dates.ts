export const MAX_RANGE_DAYS = 60;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const WEEKDAY_LONG = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const MONTH_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export type IsoDateParts = {
  year: number;
  month: number;
  day: number;
  weekday: number;
};

export function parseIsoDateParts(value: string): IsoDateParts | null {
  const match = ISO_DATE_RE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day, weekday: utc.getUTCDay() };
}

export function isValidIsoDate(value: string): boolean {
  return parseIsoDateParts(value) !== null;
}

export function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function defaultDateRange(today: Date = new Date()): {
  startDate: string;
  endDate: string;
} {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 14);
  return { startDate: toIsoDate(start), endDate: toIsoDate(end) };
}

export function enumerateDates(startDate: string, endDate: string): string[] {
  const startParts = parseIsoDateParts(startDate);
  const endParts = parseIsoDateParts(endDate);
  if (!startParts || !endParts) return [];
  const startMs = Date.UTC(startParts.year, startParts.month - 1, startParts.day);
  const endMs = Date.UTC(endParts.year, endParts.month - 1, endParts.day);
  if (endMs < startMs) return [];

  const dates: string[] = [];
  const dayMs = 86_400_000;
  for (let ms = startMs; ms <= endMs; ms += dayMs) {
    const d = new Date(ms);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    dates.push(`${y}-${m}-${day}`);
    if (dates.length > MAX_RANGE_DAYS + 1) break;
  }
  return dates;
}

export function formatAccessibleDate(iso: string): string {
  const parts = parseIsoDateParts(iso);
  if (!parts) return iso;
  return `${WEEKDAY_LONG[parts.weekday]}, ${MONTH_LONG[parts.month - 1]} ${parts.day}, ${parts.year}`;
}

export function formatShortDate(iso: string): string {
  const parts = parseIsoDateParts(iso);
  if (!parts) return iso;
  return `${WEEKDAY_SHORT[parts.weekday]}, ${MONTH_SHORT[parts.month - 1]} ${parts.day}`;
}

export function formatRangeLabel(startDate: string, endDate: string): string {
  const s = parseIsoDateParts(startDate);
  const e = parseIsoDateParts(endDate);
  if (!s || !e) return `${startDate} – ${endDate}`;
  if (s.year === e.year && s.month === e.month) {
    return `${MONTH_SHORT[s.month - 1]} ${s.day}–${e.day}, ${s.year}`;
  }
  if (s.year === e.year) {
    return `${MONTH_SHORT[s.month - 1]} ${s.day} – ${MONTH_SHORT[e.month - 1]} ${e.day}, ${s.year}`;
  }
  return `${MONTH_SHORT[s.month - 1]} ${s.day}, ${s.year} – ${MONTH_SHORT[e.month - 1]} ${e.day}, ${e.year}`;
}

export function isWeekend(iso: string): boolean {
  const parts = parseIsoDateParts(iso);
  if (!parts) return false;
  return parts.weekday === 0 || parts.weekday === 5 || parts.weekday === 6;
}

export type CalendarCell =
  | { kind: 'pad'; key: string }
  | { kind: 'day'; date: string; day: number; weekday: number };

export type CalendarMonth = {
  key: string;
  label: string;
  cells: CalendarCell[];
};

export function groupDatesIntoMonths(dates: string[]): CalendarMonth[] {
  const groups = new Map<string, { label: string; items: { date: string; day: number; weekday: number }[] }>();
  for (const date of dates) {
    const parts = parseIsoDateParts(date);
    if (!parts) continue;
    const key = `${parts.year}-${String(parts.month).padStart(2, '0')}`;
    let group = groups.get(key);
    if (!group) {
      group = { label: `${MONTH_LONG[parts.month - 1]} ${parts.year}`, items: [] };
      groups.set(key, group);
    }
    group.items.push({ date, day: parts.day, weekday: parts.weekday });
  }

  const months: CalendarMonth[] = [];
  for (const [key, group] of Array.from(groups.entries())) {
    const cells: CalendarCell[] = [];
    const first = group.items[0];
    if (first) {
      for (let i = 0; i < first.weekday; i++) {
        cells.push({ kind: 'pad', key: `${key}-pad-${i}` });
      }
    }
    for (const item of group.items) {
      cells.push({ kind: 'day', date: item.date, day: item.day, weekday: item.weekday });
    }
    months.push({ key, label: group.label, cells });
  }
  return months;
}

export const WEEKDAY_HEADERS = WEEKDAY_SHORT;
