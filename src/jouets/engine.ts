/**
 * Boîte à jouets : fonctions pures (testées sans navigateur).
 * Règle d'or : un jouet n'existe dans les cartes et le dé que si LES DEUX l'ont coché. Rien de ce que l'autre n'a pas coché
 * n'est jamais calculé pour l'affichage : seule l'intersection sort de ce module.
 */
import type { Edition } from '../manifest/schema.ts';
import type { Level } from '../jeux/schema.ts';
import { TOY_ID_RE, type Toy, type ToyCard } from './schema.ts';

export const MAX_TOYS = 64;
const BAD = new Set(['__proto__', 'constructor', 'prototype']);

/** Liste d'identifiants lue en base ou reçue : dédoublonnée, bornée, formes invalides écartées (jamais d'erreur : une liste douteuse est vide). */
export function sanitizeToyIds(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) if (typeof x === 'string' && TOY_ID_RE.test(x) && !BAD.has(x) && !out.includes(x)) out.push(x);
  return out.slice(0, MAX_TOYS);
}

/**
 * Jouets communs : l'inventaire doit être activé des DEUX côtés (seul `true` compte), puis intersection.
 * Les identifiants inconnus du catalogue sont ignorés.
 */
export function commonToys(known: readonly Toy[], me: { on: boolean; ids: readonly string[] }, other: { on: boolean; ids: readonly string[] }): Toy[] {
  if (me.on !== true || other.on !== true) return [];
  const a = new Set(me.ids);
  const b = new Set(other.ids);
  return known.filter((t) => a.has(t.id) && b.has(t.id));
}

/** Cartes jouables : jouet commun et niveau atteint (niveau 3 dès le piment 3, niveau 4 seulement en « sans limite »). */
export function toyCards(cards: readonly ToyCard[], common: readonly Toy[], level: Level): ToyCard[] {
  const ids = new Set(common.map((t) => t.id));
  return cards.filter((c) => ids.has(c.jouet) && c.niveau <= level);
}

/** Jouets que le dé « accessoire » peut tirer : communs, et niveau minimum atteint (le dé n'existe pas sous le piment 3). */
export function diceToys(common: readonly Toy[], level: Level): Toy[] {
  return level >= 3 ? common.filter((t) => t.niveau_min <= level) : [];
}

export const REMINDER_STOP = 'Un mot d’arrêt, et tout s’arrête : on retire, on libère, on cesse. Chaque carte peut être passée, sans avoir à se justifier.';
export const REMINDER_DESIGNED = 'Jamais d’objet qui n’est pas conçu pour cet usage : seulement des jouets prévus pour ça.';
export const REMINDER_CLEAN = 'Nettoyez le jouet avant et après (eau tiède et savon doux, ou nettoyant pour jouets) et séchez-le.';

/** Rappel « lubrifiant compatible avec la matière », ou null si le jouet n'en demande pas. */
export function lubricantReminder(t: Pick<Toy, 'lubrifiant'>): string | null {
  if (t.lubrifiant === 'eau') return 'Lubrifiant à base d’eau seulement : le silicone abîme un jouet en silicone.';
  if (t.lubrifiant === 'compatible') return 'Lubrifiant compatible avec la matière du jouet : à base d’eau, ou au silicone sur le métal, le verre et le plastique dur.';
  return null;
}
/** Tous les rappels de sécurité affichés sous une carte de jouet. */
export const safetyLines = (t: Toy): string[] => [REMINDER_STOP, ...(lubricantReminder(t) ? [lubricantReminder(t)!] : []), REMINDER_CLEAN, REMINDER_DESIGNED, t.rappel];

/** Mon inventaire tel qu'il part dans le fichier d'état chiffré : liste vide si l'inventaire est désactivé. */
export const sharedToys = (on: boolean, ids: readonly string[]): { jeuxJouetsOn: boolean; jeuxJouets: string[] } => ({ jeuxJouetsOn: on === true, jeuxJouets: on === true ? sanitizeToyIds(ids) : [] });

export type ToyInventory = Record<Edition, string[]>;
