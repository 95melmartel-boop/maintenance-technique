/**
 * Export .ics (« Ajouter à mon agenda »). L'agenda du téléphone peut se synchroniser dans un cloud : le fichier ne
 * contient donc JAMAIS le titre secret. Quel que soit le rendez-vous (discret ou non, toute catégorie), il n'emporte que date, heure et titre public (jamais lieu,
 * note, tenue ni catégorie). Nom de fichier neutre, sans titre.
 */
import { startOf, type RdvData } from './model.ts';

export const ALARMS: Array<{ min: number; label: string }> = [
  { min: 15, label: '15 minutes avant' },
  { min: 60, label: '1 heure avant' },
  { min: 1440, label: '1 jour avant' },
  { min: 2880, label: '2 jours avant' },
];

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const p2 = (n: number) => String(n).padStart(2, '0');
const local = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}T${p2(d.getHours())}${p2(d.getMinutes())}00`;
};
const utc = (t: number) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
/** Pliage des lignes à 75 OCTETS UTF-8 (RFC 5545), sans jamais couper un caractère (émoji compris). */
const enc = new TextEncoder();
export function fold(line: string): string {
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  let max = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > max) {
      out.push(cur);
      cur = '';
      bytes = 0;
      max = 74; // la ligne de suite commence par une espace
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

export function buildIcs(id: string, d: RdvData, opts: { alarmMin: number; now: number; durationMin?: number }): string {
  const start = startOf(d);
  if (!Number.isFinite(start)) throw new Error('date invalide');
  const end = start + (opts.durationMin ?? 120) * 60_000;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Agenda//FR',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${id}@agenda.local`,
    `DTSTAMP:${utc(opts.now)}`,
    `DTSTART:${local(start)}`,
    `DTEND:${local(end)}`,
    `SUMMARY:${esc(d.publicTitle || 'RDV')}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${esc(d.publicTitle || 'RDV')}`,
    `TRIGGER:-PT${Math.max(0, Math.round(opts.alarmMin))}M`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** Nom neutre : rdv-AAAA-MM-JJ.ics (jamais le titre). */
export const icsFileName = (d: Pick<RdvData, 'date'>): string => `rdv-${d.date}.ics`;
