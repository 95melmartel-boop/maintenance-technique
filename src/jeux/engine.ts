/**
 * Moteur des jeux (tranche 8) : fonctions pures, testées sans navigateur.
 * Niveau de piment : le jeu utilise le plus bas des deux. Tirage sans répétition tant que le paquet n'est pas épuisé.
 */
import type { Edition } from '../manifest/schema.ts';
import { AMBIANCES, type Ambiance, type Card, type Level, type Piment } from './schema.ts';

export type Rng = () => number;
export const LEVELS: Array<{ id: Piment; label: string }> = [
  { id: 1, label: '1 · Tendre' },
  { id: 2, label: '2 · Joueur' },
  { id: 3, label: '3 · Brûlant' },
];

/** Niveau effectif : le plus bas des deux. */
export const effectiveLevel = (a: Level, b: Level): Level => (Math.min(a, b) as Level);

/** Niveau personnel : « Sans limite » (4) seulement si la personne l'a activée elle-même ET règle son piment au maximum (3). */
export const ownLevel = (piment: Piment, sansLimite: boolean): Level => (sansLimite && piment === 3 ? 4 : piment);
/** Tous les jeux hors « Sans limite » plafonnent à 3 : le niveau 4 n'existe ni en carte du jour, ni en défi, ni en extérieur. */
export const capLevel = (l: Level): Piment => (l > 3 ? 3 : l) as Piment;

/** Étapes du parcours « Sans limite » : 1 à 100. Reculer / avancer sont bornés. */
export const SL_STEPS = 100;
export const slClamp = (n: number): number => Math.min(SL_STEPS, Math.max(1, Math.trunc(n) || 1));
export const slNext = (n: number): number => slClamp(n + 1);
export const slPrev = (n: number): number => slClamp(n - 1);

/** Cartes jouables au niveau donné. */
export const eligible = <T extends Card>(cards: readonly T[], level: Level): T[] => cards.filter((c) => c.niveau <= level);

/** « hot » est réservée au niveau 3 ; une ambiance sans carte jouable au niveau choisi n'est pas proposée. */
export function ambianceAvailable(a: Ambiance, level: Level, cards: readonly Card[]): boolean {
  if (a === 'hot' && level < 3) return false;
  return eligible(cards, level).some((c) => c.ambiance === a);
}
export const ambianceLabel = (a: Ambiance): string => ({ romantique: 'Romantique', love: 'Love', coquine: 'Coquine', hot: 'Hot' })[a];
export const AMBIANCE_LIST = AMBIANCES;

export interface Draw<T> {
  card: T;
  /** Nouvel état « déjà tirées » (réinitialisé si le paquet était épuisé). */
  used: string[];
  /** Vrai si le paquet avait été épuisé : un nouveau tour commence. */
  cycled: boolean;
}

/**
 * Tire une carte du paquet `pool` parmi celles qui n'ont pas encore été tirées (`used`).
 * Paquet épuisé : nouveau tour (la dernière carte tirée n'ouvre pas le tour suivant si le paquet en compte plusieurs).
 */
export function drawNext<T extends { id: string }>(pool: readonly T[], used: readonly string[], rng: Rng = Math.random, weight?: (c: T) => number): Draw<T> | null {
  if (pool.length === 0) return null;
  const ids = new Set(pool.map((c) => c.id));
  let kept = used.filter((id) => ids.has(id));
  let left = pool.filter((c) => !kept.includes(c.id));
  let cycled = false;
  if (left.length === 0) {
    cycled = true;
    const last = kept[kept.length - 1];
    kept = [];
    left = pool.length > 1 ? pool.filter((c) => c.id !== last) : [...pool];
  }
  const card = weight ? weightedPick(left, weight, rng) : left[Math.min(left.length - 1, Math.floor(rng() * left.length))];
  return { card, used: [...kept, card.id], cycled };
}

/** Tirage pondéré (apprentissage des goûts : simples pondérations, §2 octies). Poids ≤ 0 ou invalide : 1. */
export function weightedPick<T>(list: readonly T[], weight: (c: T) => number, rng: Rng = Math.random): T {
  const ws = list.map((c) => { const w = weight(c); return Number.isFinite(w) && w > 0 ? w : 1; });
  let r = rng() * ws.reduce((a, b) => a + b, 0);
  for (let i = 0; i < list.length; i++) {
    r -= ws[i];
    if (r < 0) return list[i];
  }
  return list[list.length - 1];
}

export const remaining = (pool: readonly { id: string }[], used: readonly string[]): number => {
  const u = new Set(used);
  return pool.filter((c) => !u.has(c.id)).length;
};

// ------------------------------------------------------------------------- Question ou action

export type Player = Edition;
export const PLAYERS: Player[] = ['madame', 'monsieur'];
export const playerLabel = (p: Player): string => (p === 'madame' ? 'Madame' : 'Monsieur');
export const other = (p: Player): Player => (p === 'madame' ? 'monsieur' : 'madame');

/** Gages doux : tendres, sans risque, toujours faisables. */
export const GAGES = [
  'Un compliment sincère, les yeux dans les yeux.',
  'Un câlin de dix secondes, sans rien dire.',
  'Un baiser sur la joue.',
  'Une chanson fredonnée à l’oreille de l’autre.',
  'Un massage des épaules de trente secondes.',
  'Un « je t’aime » dit avec un drôle d’accent.',
];

export interface QoaGame {
  ambiance: Ambiance;
  turn: Player;
  points: Record<Player, number>;
  /** Un joker par partie et par joueur : « passer » sans conséquence. Ensuite, un gage doux. */
  joker: Record<Player, boolean>;
  rounds: number;
}

/** On tire au sort qui commence. */
export function startQoa(ambiance: Ambiance, rng: Rng = Math.random): QoaGame {
  return { ambiance, turn: rng() < 0.5 ? 'madame' : 'monsieur', points: { madame: 0, monsieur: 0 }, joker: { madame: true, monsieur: true }, rounds: 0 };
}
/** Carte réussie : +1 point, au tour de l'autre. */
export function qoaDone(g: QoaGame): QoaGame {
  return { ...g, points: { ...g.points, [g.turn]: g.points[g.turn] + 1 }, turn: other(g.turn), rounds: g.rounds + 1 };
}
/** « Passer » : sans justification. Premier passage = joker ; ensuite un gage doux (à faire avant de passer la main). */
export function qoaPass(g: QoaGame): { game: QoaGame; gage: boolean } {
  const usesJoker = g.joker[g.turn];
  return {
    game: { ...g, joker: { ...g.joker, [g.turn]: false }, turn: usesJoker ? other(g.turn) : g.turn, rounds: g.rounds + 1 },
    gage: !usesJoker,
  };
}
/** Le gage est fait : la main passe à l'autre. */
export const qoaGageDone = (g: QoaGame): QoaGame => ({ ...g, turn: other(g.turn) });

// ------------------------------------------------------------------------- dates (avent, défi 30 jours, carte du jour)

const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const DAY = 86_400_000;
/** Nombre de jours entiers entre deux dates AAAA-MM-JJ (à midi local : insensible à l'heure d'été). */
export function daysBetween(from: string, to: string): number {
  const f = from.split('-').map(Number);
  const t = to.split('-').map(Number);
  return Math.round((new Date(t[0], t[1] - 1, t[2], 12).getTime() - new Date(f[0], f[1] - 1, f[2], 12).getTime()) / DAY);
}
/** Jour courant d'un parcours commencé à `start` (1 = jour du départ), ou 0 si pas encore commencé. */
export const dayOf = (start: string, today: string): number => Math.max(0, daysBetween(start, today) + 1);
export const validYmd = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && ymd(new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)))) === s;
export const firstOfMonth = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
export const addDays = (s: string, n: number): string => {
  const d = new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)) + n, 12);
  return ymd(d);
};

/** Une case d'un calendrier (avent, défi) : verrouillée avant son jour, ou au-dessus du niveau de piment choisi. */
export type CaseState = 'futur' | 'ouverte' | 'trop-brulante';
export function caseState(c: { jour: number; niveau: Level }, day: number, level: Level): CaseState {
  if (c.jour > day) return 'futur';
  return c.niveau > level ? 'trop-brulante' : 'ouverte';
}

/** Préférences appliquées à la carte du jour (voir src/gouts) : exclusions, fréquence, favoris aux dates qui comptent. */
export interface DayPrefs<T> {
  ok?: (c: T) => boolean;
  /** Poids de fréquence : ≥ 2 → la carte revient plusieurs fois par tour ; < 1 → un tour sur deux. */
  w?: (c: T) => number;
  /** Date qui compte (Saint-Valentin, anniversaire) : on propose un favori. */
  special?: boolean;
  fav?: (c: T) => boolean;
}

/**
 * Carte du jour : une par jour et par niveau, stable dans la journée, parcourant tout le paquet avant de se répéter.
 * Avec des préférences : les éléments exclus ne sortent jamais ; un ♥ revient 2 ou 3 fois par tour ; un « bof » un tour sur deux ;
 * à une date qui compte, un favori est proposé s'il y en a. Sans préférence, le résultat est identique à l'ancien.
 */
export function cardOfDay<T extends Card>(cards: readonly T[], level: Level, today: string, skips = 0, prefs: DayPrefs<T> = {}): T | null {
  let pool = cards.filter((c) => c.niveau === level && (prefs.ok?.(c) ?? true)).sort((a, b) => a.id.localeCompare(b.id));
  if (!pool.length) return null;
  if (prefs.special && prefs.fav) {
    const favs = pool.filter(prefs.fav);
    if (favs.length) pool = favs;
  }
  const epoch = daysBetween('2024-01-01', today);
  let n = (((epoch + skips) % 1_000_000) + 1_000_000) % 1_000_000;
  if (!prefs.w) return pool[n % pool.length];
  const w = prefs.w;
  const copies = (c: T) => { const x = w(c); return x >= 2.5 ? 3 : x >= 1.5 ? 2 : 1; };
  for (let cycle = 0; cycle < 100_000; cycle++) {
    // Un « bof » (poids < 1) ne sort qu'un tour sur deux ; un favori sort aux « manches » 0, 1 (et 2).
    const inCycle = pool.filter((c) => w(c) >= 1 || cycle % 2 === 0);
    const seq: T[] = [];
    for (let round = 0; round < 3; round++) for (const c of inCycle) if (copies(c) > round) seq.push(c);
    if (n < seq.length) return seq[n];
    n -= seq.length;
  }
  return pool[0];
}

// ------------------------------------------------------------------------- Bons d'amour

export interface BonEntry {
  id: string;
  bonId: string;
  from: Player;
  offeredOn: string;
  /** Dernier jour de validité (AAAA-MM-JJ). */
  expires: string;
  cashedOn: string | null;
}
export function offerBon(list: readonly BonEntry[], bon: { id: string; validite_jours: number }, from: Player, today: string, idGen: () => string): BonEntry[] {
  return [...list, { id: idGen(), bonId: bon.id, from, offeredOn: today, expires: addDays(today, bon.validite_jours), cashedOn: null }];
}
export const isExpired = (b: BonEntry, today: string): boolean => b.cashedOn === null && today > b.expires;
export function cashBon(list: readonly BonEntry[], id: string, today: string): BonEntry[] {
  return list.map((b) => (b.id === id && b.cashedOn === null && !isExpired(b, today) ? { ...b, cashedOn: today } : b));
}

// ------------------------------------------------------------------------- Question du soir

export interface SoirState {
  qid: string;
  date: string;
  answers: Partial<Record<Player, string>>;
}
/** Les réponses ne sont révélées que lorsque les DEUX ont répondu. */
export const soirRevealed = (s: SoirState): boolean => !!s.answers.madame && !!s.answers.monsieur;
export function soirAnswer(s: SoirState, who: Player, text: string): SoirState {
  const t = text.trim().slice(0, 500);
  return t ? { ...s, answers: { ...s.answers, [who]: t } } : s;
}
/** Réponses visibles pour l'affichage : aucune tant que les deux n'ont pas répondu. */
export const soirVisible = (s: SoirState): Partial<Record<Player, string>> => (soirRevealed(s) ? s.answers : {});

// ------------------------------------------------------------------------- Roue des sorties / dés

export function pick<T>(list: readonly T[], rng: Rng = Math.random): T {
  return list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
}
