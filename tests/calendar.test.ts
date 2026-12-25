import { describe, expect, it } from 'vitest';
import { buildMonthGrid, easterSunday, frenchHolidays, isoWeekNumber, monthName, toIso, weekdayLabels } from '../src/calendar/index.ts';

describe('Pâques', () => {
  it.each([
    [2024, '2024-03-31'],
    [2025, '2025-04-20'],
    [2026, '2026-04-05'],
    [2027, '2027-03-28'],
    [2028, '2028-04-16'],
    [2038, '2038-04-25'],
  ])('%i → %s', (y, iso) => expect(toIso(easterSunday(y))).toBe(iso));
});

describe('Jours fériés 2027 (France métropolitaine)', () => {
  const h = new Map(frenchHolidays(2027).map((x) => [x.iso, x.name]));
  it('compte 11 jours fériés légaux', () => expect(h.size).toBe(11));
  it('fériés mobiles calculés depuis Pâques (28 mars 2027)', () => {
    expect(h.get('2027-03-29')).toBe('Lundi de Pâques');
    expect(h.get('2027-05-06')).toBe('Ascension');
    expect(h.get('2027-05-17')).toBe('Lundi de Pentecôte');
  });
  it('fériés fixes', () => {
    expect([...h.keys()]).toEqual(expect.arrayContaining([
      '2027-01-01', '2027-05-01', '2027-05-08', '2027-07-14', '2027-08-15', '2027-11-01', '2027-11-11', '2027-12-25',
    ]));
  });
  it("n'inclut pas les dimanches de Pâques / Pentecôte", () => {
    expect(h.has('2027-03-28')).toBe(false);
    expect(h.has('2027-05-16')).toBe(false);
  });
});

describe('Grille fr-FR, semaine commençant lundi', () => {
  it('libellés lundi → dimanche', () => {
    expect(weekdayLabels()).toEqual(['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.']);
  });
  it('noms de mois en français', () => {
    expect(monthName(1)).toBe('janvier');
    expect(monthName(8)).toBe('août');
    expect(monthName(12)).toBe('décembre');
  });
  it('janvier 2027 : le 1er est un vendredi, grille démarre lundi 28 déc. 2026', () => {
    const g = buildMonthGrid(2027, 1);
    expect(g.weeks[0].days[0].iso).toBe('2026-12-28');
    expect(g.weeks[0].days[4]).toMatchObject({ iso: '2027-01-01', inMonth: true, weekday: 5, holiday: "Jour de l'an" });
    expect(g.weeks[0].days[0].inMonth).toBe(false);
    expect(g.weeks).toHaveLength(5);
    expect(g.weeks.at(-1)!.days[6].iso).toBe('2027-01-31');
  });
  it('février 2027 : commence un lundi, exactement 4 semaines', () => {
    const g = buildMonthGrid(2027, 2);
    expect(g.weeks).toHaveLength(4);
    expect(g.weeks[0].days[0].iso).toBe('2027-02-01');
    expect(g.weeks.flatMap((w) => w.days).every((d) => d.inMonth)).toBe(true);
  });
  it('mars 2027 : lundi de Pâques le 29 marqué', () => {
    const d = buildMonthGrid(2027, 3).weeks.flatMap((w) => w.days).find((x) => x.iso === '2027-03-29')!;
    expect(d).toMatchObject({ weekday: 1, holiday: 'Lundi de Pâques', inMonth: true });
  });
  it('mai 2027 : 1er, 8, Ascension 6 (jeudi), Pentecôte 17 (lundi)', () => {
    const days = buildMonthGrid(2027, 5).weeks.flatMap((w) => w.days).filter((d) => d.inMonth && d.holiday);
    expect(days.map((d) => [d.day, d.weekday, d.holiday])).toEqual([
      [1, 6, 'Fête du Travail'],
      [6, 4, 'Ascension'],
      [8, 6, 'Victoire 1945'],
      [17, 1, 'Lundi de Pentecôte'],
    ]);
  });
  it('chaque semaine a 7 jours lundi→dimanche, tous les jours du mois présents une fois', () => {
    for (let m = 1; m <= 12; m++) {
      const g = buildMonthGrid(2027, m);
      for (const w of g.weeks) expect(w.days.map((d) => d.weekday)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      const inMonth = g.weeks.flatMap((w) => w.days).filter((d) => d.inMonth).map((d) => d.day);
      expect(inMonth).toEqual(Array.from({ length: inMonth.length }, (_, i) => i + 1));
      expect([28, 30, 31]).toContain(inMonth.length);
    }
  });
  it('décembre 2027 déborde sur janvier 2028 avec le férié du 1er janvier 2028', () => {
    const g = buildMonthGrid(2027, 12);
    const last = g.weeks.at(-1)!.days;
    expect(last[6].iso).toBe('2028-01-02');
    expect(last.find((d) => d.iso === '2028-01-01')).toMatchObject({ inMonth: false, holiday: "Jour de l'an" });
  });
  it('numéros de semaine ISO', () => {
    expect(isoWeekNumber({ year: 2027, month: 1, day: 4 })).toBe(1);
    expect(isoWeekNumber({ year: 2027, month: 1, day: 1 })).toBe(53); // semaine 53 de 2026
  });
  it('mois invalide rejeté', () => expect(() => buildMonthGrid(2027, 13)).toThrow(RangeError));
});
