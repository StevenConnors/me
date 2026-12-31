'use client';

import {
  formatAccessibleDate,
  groupDatesIntoMonths,
  isWeekend,
  WEEKDAY_HEADERS,
} from '@/lib/poker-schedule/dates';
import s from './schedule.module.css';

type CalendarPickerProps = {
  dates: string[];
  selected: ReadonlySet<string>;
  onToggle: (date: string) => void;
  onReplace: (dates: string[]) => void;
  tallyByDate?: ReadonlyMap<string, number>;
};

export function CalendarPicker({
  dates,
  selected,
  onToggle,
  onReplace,
  tallyByDate,
}: CalendarPickerProps) {
  const months = groupDatesIntoMonths(dates);

  if (dates.length === 0) {
    return (
      <p className={s.subtitle}>
        Choose a valid start and end date (up to 60 days) to pick your free days.
      </p>
    );
  }

  return (
    <div className={s.months}>
      <div className={s.quickRow}>
        <span className={s.selectedCount}>
          {selected.size === 0
            ? 'Tap days you’re free'
            : `${selected.size} ${selected.size === 1 ? 'day' : 'days'} selected`}
        </span>
        <div className={s.quickActions}>
          <button
            type="button"
            className={s.chipButton}
            onClick={() => onReplace(dates.filter(isWeekend))}
          >
            Fri–Sun
          </button>
          <button
            type="button"
            className={s.chipButton}
            onClick={() => onReplace(dates)}
          >
            All days
          </button>
          <button
            type="button"
            className={s.chipButton}
            onClick={() => onReplace([])}
          >
            Clear
          </button>
        </div>
      </div>

      {months.map((month) => (
        <div key={month.key} className={s.monthBlock}>
          <h3 className={s.monthTitle}>{month.label}</h3>
          <div className={s.calendarGrid}>
            {WEEKDAY_HEADERS.map((dayName) => (
              <div key={dayName} className={s.weekdayHeader} aria-hidden="true">
                {dayName}
              </div>
            ))}
            {month.cells.map((cell) => {
              if (cell.kind === 'pad') {
                return <div key={cell.key} className={s.padCell} aria-hidden="true" />;
              }
              const pressed = selected.has(cell.date);
              const existingCount = tallyByDate?.get(cell.date) ?? 0;
              return (
                <button
                  key={cell.date}
                  type="button"
                  className={s.dayButton}
                  aria-pressed={pressed}
                  aria-label={formatAccessibleDate(cell.date)}
                  onClick={() => onToggle(cell.date)}
                >
                  <span>{cell.day}</span>
                  {existingCount > 0 && (
                    <span className={s.dayTallyBadge} aria-hidden="true">
                      {existingCount} free
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
