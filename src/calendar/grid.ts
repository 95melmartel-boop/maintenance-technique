import { addDays, daysInMonth, isoWeekday, isoWeekNumber, toIso, type CivilDate } from './date.ts';
import { holidayMap } from './holidays.ts';

export const LOCALE = 'fr-FR';

export interface DayCell {
  date: CivilDate;
  iso: string;
  day: number;
  /** false pour les jours de débordement (mois précédent / suivant). */
  inMonth: boolean;
  /** 1 = lundi … 7 = dimanche */
  weekday: number;
  isWeekend: boolean;
  /** Nom du jour férié, ou null. */
  holiday: string | null;
}

export interface WeekRow {
  isoWeek: number;
  days: DayCell[];
}

export interface MonthGrid {
  year: number;
  month: number;
  /** « janvier », « février »… (fr-FR) */
  monthName: string;
  /** En-têtes lundi → dimanche : « lun. », « mar. »… */
  weekdayLabels: string[];
  weeks: WeekRow[];
}

const monthFmt = new Intl.DateTimeFormat(LOCALE, { month: 'long', timeZone: 'UTC' });
const weekdayFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'short', timeZone: 'UTC' });

export function monthName(month: number): string {
  return monthFmt.format(new Date(Date.UTC(2000, month - 1, 1)));
}

/** Libellés courts lundi → dimanche. 2024-01-01 était un lundi. */
export function weekdayLabels(): string[] {
  return Array.from({ length: 7 }, (_, i) => weekdayFmt.format(new Date(Date.UTC(2024, 0, 1 + i))));
}

/** Grille d'un mois, semaines commençant le lundi, complétée aux bords. */
export function buildMonthGrid(year: number, month: number): MonthGrid {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`Mois invalide : ${month}`);
  }
  const first: CivilDate = { year, month, day: 1 };
  const last: CivilDate = { year, month, day: daysInMonth(year, month) };
  const start = addDays(first, 1 - isoWeekday(first));
  const end = addDays(last, 7 - isoWeekday(last));

  const holidays = new Map<string, string>();
  for (const y of new Set([start.year, year, end.year])) {
    for (const [k, v] of holidayMap(y)) holidays.set(k, v);
  }

  const weeks: WeekRow[] = [];
  let cursor = start;
  while (toIso(cursor) <= toIso(end)) {
    const days: DayCell[] = [];
    for (let i = 0; i < 7; i++) {
      const iso = toIso(cursor);
      const weekday = isoWeekday(cursor);
      days.push({
        date: cursor,
        iso,
        day: cursor.day,
        inMonth: cursor.month === month && cursor.year === year,
        weekday,
        isWeekend: weekday >= 6,
        holiday: holidays.get(iso) ?? null,
      });
      cursor = addDays(cursor, 1);
    }
    weeks.push({ isoWeek: isoWeekNumber(days[0].date), days });
  }

  return { year, month, monthName: monthName(month), weekdayLabels: weekdayLabels(), weeks };
}
