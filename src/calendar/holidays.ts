import { addDays, toIso, type CivilDate } from './date.ts';

/** Dimanche de Pâques (calendrier grégorien), algorithme de Meeus/Jones/Butcher. */
export function easterSunday(year: number): CivilDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { year, month, day };
}

export interface Holiday {
  date: CivilDate;
  iso: string;
  name: string;
}

/**
 * Les 11 jours fériés légaux de France métropolitaine (Code du travail, art. L3133-1),
 * hors Alsace-Moselle. Pâques et Pentecôte (dimanches) ne sont pas des fériés légaux.
 */
export function frenchHolidays(year: number): Holiday[] {
  const easter = easterSunday(year);
  const fixed: Array<[number, number, string]> = [
    [1, 1, "Jour de l'an"],
    [5, 1, 'Fête du Travail'],
    [5, 8, 'Victoire 1945'],
    [7, 14, 'Fête nationale'],
    [8, 15, 'Assomption'],
    [11, 1, 'Toussaint'],
    [11, 11, 'Armistice 1918'],
    [12, 25, 'Noël'],
  ];
  const list: Array<{ date: CivilDate; name: string }> = [
    ...fixed.map(([month, day, name]) => ({ date: { year, month, day }, name })),
    { date: addDays(easter, 1), name: 'Lundi de Pâques' },
    { date: addDays(easter, 39), name: 'Ascension' },
    { date: addDays(easter, 50), name: 'Lundi de Pentecôte' },
  ];
  return list
    .map((h) => ({ ...h, iso: toIso(h.date) }))
    .sort((x, y) => x.iso.localeCompare(y.iso));
}

/** Index iso -> nom, pour une année. */
export function holidayMap(year: number): Map<string, string> {
  return new Map(frenchHolidays(year).map((h) => [h.iso, h.name]));
}
