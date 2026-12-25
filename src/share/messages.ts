/**
 * Messages personnels du partenaire (§2 quater) : règles pures (sans base, sans DOM).
 * Réception : un message dont la date est atteinte passe AVANT la rotation des 30 ; plusieurs en attente →
 * le plus ancien d'abord (date de mise à disposition, puis date d'écriture), un seul par ouverture.
 */
import type { Edition } from '../manifest/schema.ts';
import { MAX_MESSAGE_CHARS } from './envelope.ts';

export interface InboxMessage {
  id: string;
  from: Edition;
  text: string;
  /** null = « à sa prochaine ouverture » (disponible dès la réception). */
  notBefore: number | null;
  modified: number;
  receivedAt: number;
  state: 'pending' | 'shown';
  shownAt?: number;
}

export interface OutboxMessage {
  id: string;
  text: string;
  notBefore: number | null;
  modified: number;
  /** scheduled : programmé, annulable ; sent : fichier produit et remis au partage (annulation non garantie). */
  state: 'scheduled' | 'sent';
  sentAt?: number;
}

/** Instant à partir duquel un message en attente est affichable. */
export const availableAt = (m: Pick<InboxMessage, 'notBefore' | 'receivedAt'>): number => m.notBefore ?? m.receivedAt;

/** Le message à afficher à cette ouverture (ou undefined : on retombe sur la rotation des 30). */
export function nextDue(list: readonly InboxMessage[], now: number): InboxMessage | undefined {
  return list
    .filter((m) => m.state === 'pending' && availableAt(m) <= now)
    .sort((a, b) => availableAt(a) - availableAt(b) || a.modified - b.modified || (a.id < b.id ? -1 : 1))[0];
}

export function validateText(text: string): string | null {
  const t = text.trim();
  if (t === '') return 'Écrivez un message.';
  if ([...t].length > MAX_MESSAGE_CHARS) return `Ce message est trop long : ${MAX_MESSAGE_CHARS} caractères au maximum.`;
  return null;
}

/** « 2027-03-14 » + « 20:30 » (optionnelle ; sinon minuit) → instant local en ms ; null si invalide. */
export function parseWhen(date: string, time: string): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!d) return null;
  const t = time ? /^(\d{2}):(\d{2})$/.exec(time) : ['', '00', '00'];
  if (!t) return null;
  const [y, mo, da, h, mi] = [Number(d[1]), Number(d[2]), Number(d[3]), Number(t[1]), Number(t[2])];
  const dt = new Date(y, mo - 1, da, h, mi, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== da || h > 23 || mi > 59) return null;
  return dt.getTime();
}

/** « ♥ de lui » / « ♥ d'elle » : mention discrète sous le message du partenaire. */
export const fromLabel = (from: Edition): string => (from === 'monsieur' ? '♥ de lui' : '♥ d’elle');

/** Le destinataire est toujours l'AUTRE édition (aucune détection : c'est l'édition qui fait foi). */
export const recipientOf = (edition: Edition): Edition => (edition === 'madame' ? 'monsieur' : 'madame');
