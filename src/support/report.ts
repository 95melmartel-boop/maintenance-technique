/**
 * Rapport de problème ANONYME : un texte que l'utilisateur relit, copie ou partage lui-même. Aucune requête, jamais d'envoi automatique.
 * Liste blanche stricte : version de l'app, navigateur (nom et version majeure), écran (parmi une liste fixe), code d'erreur (forme
 * contrôlée), espace utilisé, nombre de médias par mois. JAMAIS : contenu du couple, média, titre, nom de fichier, PIN, phrase, texte.
 */
import { formatBytes } from '../media/quota.ts';

export const SCREENS = ['calendrier', 'couverture', 'album-et-messages', 'notre-coin', 'rendez-vous', 'notes', 'jeux', 'defis', 'idees', 'synchroniser', 'reglages', 'assistant', 'gouts', 'nouveautes', 'verrou', 'inconnu'] as const;
export type Screen = (typeof SCREENS)[number];

export interface ReportInput {
  version: string;
  userAgent: string;
  screen: string;
  errorCode: string | null;
  usedBytes: number;
  /** Médias par mois, index 0 = janvier. */
  perMonth: readonly number[];
  now: number;
}

const CODE_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,39}$/;
/** Un code d'erreur est un nom de classe ou un code court (« QuotaError », « STORAGE »), jamais un message : sinon « inconnu ». */
export const safeCode = (c: unknown): string | null => (typeof c === 'string' && CODE_RE.test(c) ? c : null);
export const safeScreen = (s: unknown): Screen => ((SCREENS as readonly string[]).includes(s as string) ? (s as Screen) : 'inconnu');

/** « Chrome 131 sur Android 15 » : seulement des numéros de version, jamais le modèle du téléphone. */
export function browserOf(ua: string): string {
  const chrome = /(?:Chrome|CriOS)\/(\d{1,3})/.exec(ua)?.[1];
  const android = /Android (\d{1,2})/.exec(ua)?.[1];
  const os = android ? `Android ${android}` : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'système inconnu';
  return `${chrome ? `Chrome ${chrome}` : 'navigateur inconnu'} sur ${os}`;
}

const ymdOf = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
export const reportFileName = (now: number): string => `rapport-${ymdOf(now)}.txt`;

export function buildReport(i: ReportInput): string {
  const per = Array.from({ length: 12 }, (_, k) => {
    const n = Number(i.perMonth[k]);
    return Number.isInteger(n) && n >= 0 && n <= 99 ? n : 0;
  });
  const used = Number.isFinite(i.usedBytes) && i.usedBytes >= 0 ? formatBytes(i.usedBytes) : 'inconnu';
  const version = /^\d{1,3}\.\d{1,3}(\.\d{1,3})?$/.test(i.version) ? i.version : 'inconnue';
  return [
    'Rapport de problème (anonyme)',
    `Date : ${ymdOf(i.now)}`,
    `Version de l’app : ${version}`,
    `Navigateur : ${browserOf(i.userAgent)}`,
    `Écran : ${safeScreen(i.screen)}`,
    `Code d’erreur : ${safeCode(i.errorCode) ?? 'aucun'}`,
    `Espace utilisé par l’app : ${used}`,
    `Médias par mois (janvier à décembre) : ${per.join(', ')}`,
    '',
    'Ce rapport ne contient aucune photo, aucun texte, aucun titre, aucun message, aucun code ni aucune phrase secrète.',
  ].join('\n');
}

// ------------------------------------------------------------------------- dernier code d'erreur (mémoire seulement)

let last: string | null = null;
/** Retient le NOM de l'erreur (jamais son message, qui pourrait contenir un nom de fichier ou un texte). */
export function noteError(e: unknown): void {
  const o = e as { code?: unknown; name?: unknown } | null;
  last = (typeof o === 'object' && o !== null ? safeCode(o.code) ?? safeCode(o.name) : null) ?? 'Error';
}
export const lastErrorCode = (): string | null => last;
export const clearLastError = (): void => { last = null; };
