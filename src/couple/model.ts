/**
 * Le coin du couple (tranche 7) : modèle de données partagé par les deux éditions.
 * Un élément = un rendez-vous ou une note. Chaque élément a un identifiant stable, une date de modification, une
 * « révision » (rev) et la liste des révisions dont il descend (hist) : c'est ce qui permet à la fusion de distinguer
 * « l'autre a simplement modifié » de « nous avons tous les deux modifié » (conflit visible, rien n'est perdu).
 * Une suppression est un élément « pierre tombale » (deleted) : elle voyage et se propage comme une modification.
 */
import type { Edition } from '../manifest/schema.ts';

export type Cat = 'sortie' | 'soiree' | 'surprise' | 'coquine';
export const CATS: Array<{ id: Cat; label: string }> = [
  { id: 'sortie', label: 'Sortie' },
  { id: 'soiree', label: 'Soirée à deux' },
  { id: 'surprise', label: 'Surprise' },
  { id: 'coquine', label: '🔥 Coquine' },
];
export type Topic = 'sorties' | 'envies' | 'cadeaux' | 'voyages' | 'postit';
export const TOPICS: Array<{ id: Topic; label: string }> = [
  { id: 'sorties', label: 'Idées de sorties' },
  { id: 'envies', label: 'Envies' },
  { id: 'cadeaux', label: 'Cadeaux' },
  { id: 'voyages', label: 'Voyages' },
  { id: 'postit', label: 'Post-it' },
];

export interface RdvData {
  cat: Cat;
  /** Titre PUBLIC, neutre (« Dîner », « RDV ») : le seul qui sorte de l'app (couverture, .ics, compte à rebours). */
  publicTitle: string;
  /** Titre SECRET : visible seulement dans l'app déverrouillée (vide si le rendez-vous n'est pas discret). */
  secretTitle: string;
  discreet: boolean;
  /** AAAA-MM-JJ */
  date: string;
  /** HH:MM */
  time: string;
  place: string;
  note: string;
  /** Tenue / consigne d'une surprise (« habille-toi chic »). */
  outfit: string;
  /** Surprise : instant (ms) à partir duquel le lieu peut être dévoilé ; null sinon. */
  revealAt: number | null;
  /** Surprise : un lieu secret existe mais n'a pas (encore) été envoyé. Le lieu lui-même ne voyage jamais avant. */
  placeHidden: boolean;
  /** Édition qui a créé le rendez-vous (seule à pouvoir fixer et dévoiler le lieu d'une surprise). */
  owner: Edition;
}
export interface ListEntry {
  id: string;
  text: string;
  done: boolean;
}
export interface NoteData {
  topic: Topic;
  tone: 'doux' | 'coquin';
  title: string;
  /** Texte du post-it. */
  text: string;
  list: ListEntry[];
}

interface Meta {
  id: string;
  modified: number;
  rev: string;
  hist: string[];
  by: Edition;
  deleted: boolean;
}
export type RdvItem = Meta & { kind: 'rdv'; d: RdvData; conflicts: Item[] };
export type NoteItem = Meta & { kind: 'note'; d: NoteData; conflicts: Item[] };
export type Item = RdvItem | NoteItem;

export const MAX_HIST = 500;
/** Borne d'une date de modification (an 5138) : au-delà, le fichier est refusé. */
export const MAX_MODIFIED = 1e14;
export const LIM = { title: 80, place: 120, note: 500, text: 500, entry: 120, entries: 100, items: 2000 };

export const newId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, '0')).join('');
export const makeRev = (modified: number, by: Edition): string => `${modified}.${by}`;

export const emptyRdv = (owner: Edition): RdvData => ({ cat: 'sortie', publicTitle: '', secretTitle: '', discreet: false, date: '', time: '20:00', place: '', note: '', outfit: '', revealAt: null, placeHidden: false, owner });
export const emptyNote = (): NoteData => ({ topic: 'sorties', tone: 'doux', title: '', text: '', list: [] });

export function create(kind: 'rdv', d: RdvData, by: Edition, now: number): RdvItem;
export function create(kind: 'note', d: NoteData, by: Edition, now: number): NoteItem;
export function create(kind: 'rdv' | 'note', d: RdvData | NoteData, by: Edition, now: number): Item {
  return { id: newId(), kind, d, modified: now, rev: makeRev(now, by), hist: [], by, deleted: false, conflicts: [] } as Item;
}

const nextMod = (it: Item, now: number) => Math.max(now, it.modified + 1);
const pushHist = (hist: string[], ...revs: string[]) => [...new Set([...hist, ...revs])].slice(-MAX_HIST);

/** Nouvelle version d'un élément (la précédente devient son ancêtre). */
export function edit<T extends Item>(it: T, d: T['d'], by: Edition, now: number): T {
  const modified = nextMod(it, now);
  return { ...it, d, modified, rev: makeRev(modified, by), hist: pushHist(it.hist, it.rev), by };
}

/** Suppression = pierre tombale : le contenu est vidé (un titre secret supprimé ne traîne pas), la suppression se propage. */
export function tombstone<T extends Item>(it: T, by: Edition, now: number): T {
  const blank = it.kind === 'rdv' ? emptyRdv((it.d as RdvData).owner) : emptyNote();
  return { ...edit(it, blank as T['d'], by, now), deleted: true, conflicts: it.conflicts };
}

/** Choix d'une version dans un conflit : la version choisie devient la nouvelle version, descendante de toutes les autres. */
export function resolve<T extends Item>(it: T, chosen: Item, by: Edition, now: number): T {
  const modified = Math.max(nextMod(it, now), ...it.conflicts.map((c) => c.modified + 1));
  const all = [it, ...it.conflicts];
  return {
    ...it,
    d: chosen.d,
    deleted: chosen.deleted,
    modified,
    rev: makeRev(modified, by),
    hist: pushHist(it.hist, ...all.flatMap((x) => [...x.hist, x.rev])),
    by,
    conflicts: [],
  } as T;
}

export const strip = (it: Item): Item => ({ ...it, conflicts: [] }) as Item;

// ----------------------------------------------------------------------------- validation (fichier reçu)

const str = (v: unknown, max: number): string => {
  if (typeof v !== 'string' || [...v].length > max) throw new Error('champ');
  return v;
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const REV = /^\d{1,16}\.(madame|monsieur)$/;

export function validateItem(raw: unknown, nested = false): Item {
  const o = raw as Record<string, unknown> | null;
  if (typeof o !== 'object' || o === null) throw new Error('élément');
  const id = str(o.id, 64);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || ['__proto__', 'constructor', 'prototype'].includes(id)) throw new Error('id');
  if (o.kind !== 'rdv' && o.kind !== 'note') throw new Error('kind');
  if (typeof o.modified !== 'number' || !Number.isFinite(o.modified) || o.modified < 0 || o.modified > MAX_MODIFIED) throw new Error('modified');
  if (typeof o.rev !== 'string' || !REV.test(o.rev)) throw new Error('rev');
  if (!Array.isArray(o.hist) || o.hist.length > MAX_HIST || !o.hist.every((r) => typeof r === 'string' && REV.test(r))) throw new Error('hist');
  if (o.by !== 'madame' && o.by !== 'monsieur') throw new Error('by');
  if (typeof o.deleted !== 'boolean') throw new Error('deleted');
  const base = { id, modified: o.modified, rev: o.rev, hist: o.hist as string[], by: o.by as Edition, deleted: o.deleted };
  const d = o.d as Record<string, unknown> | null;
  if (typeof d !== 'object' || d === null) throw new Error('d');
  if (o.kind === 'rdv') {
    if (!CATS.some((c) => c.id === d.cat)) throw new Error('cat');
    const date = str(d.date, 10);
    const time = str(d.time, 5);
    if (!o.deleted && (!DATE.test(date) || !TIME.test(time) || !Number.isFinite(startOf({ date, time })))) throw new Error('date');
    if (d.owner !== 'madame' && d.owner !== 'monsieur') throw new Error('owner');
    if (d.revealAt !== null && (typeof d.revealAt !== 'number' || !Number.isFinite(d.revealAt))) throw new Error('revealAt');
    if (typeof d.discreet !== 'boolean' || typeof d.placeHidden !== 'boolean') throw new Error('bool');
    const data: RdvData = {
      cat: d.cat as Cat, publicTitle: str(d.publicTitle, LIM.title), secretTitle: str(d.secretTitle, LIM.title), discreet: d.discreet, date, time,
      place: str(d.place, LIM.place), note: str(d.note, LIM.note), outfit: str(d.outfit, LIM.note), revealAt: d.revealAt as number | null, placeHidden: d.placeHidden, owner: d.owner,
    };
    return { ...base, kind: 'rdv', d: data, conflicts: nested ? [] : validateConflicts(o.conflicts) };
  }
  if (!TOPICS.some((t) => t.id === d.topic) || (d.tone !== 'doux' && d.tone !== 'coquin')) throw new Error('topic');
  if (!Array.isArray(d.list) || d.list.length > LIM.entries) throw new Error('list');
  const list = d.list.map((e: Record<string, unknown>) => {
    if (typeof e?.done !== 'boolean') throw new Error('entry');
    return { id: str(e.id, 64), text: str(e.text, LIM.entry), done: e.done };
  });
  const data: NoteData = { topic: d.topic as Topic, tone: d.tone, title: str(d.title, LIM.title), text: str(d.text, LIM.text), list };
  return { ...base, kind: 'note', d: data, conflicts: nested ? [] : validateConflicts(o.conflicts) };
}
function validateConflicts(raw: unknown): Item[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 8) throw new Error('conflicts');
  return raw.map((c) => validateItem(c, true));
}

// ----------------------------------------------------------------------------- dates

export function startOf(d: Pick<RdvData, 'date' | 'time'>): number {
  const [y, m, day] = d.date.split('-').map(Number);
  const [h, mi] = d.time.split(':').map(Number);
  const t = new Date(y, m - 1, day, h, mi, 0, 0);
  return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === day ? t.getTime() : NaN;
}

/** Instant (ms) à partir duquel le lieu d'une surprise peut s'afficher chez le destinataire. */
export const revealTime = (d: RdvData): number => d.revealAt ?? startOf(d);

/** Le lieu d'un rendez-vous, tel que l'autre personne a le droit de le voir MAINTENANT (surprise : pas avant l'heure). */
export function visiblePlace(d: RdvData, me: Edition, now: number): { text: string; hidden: boolean } {
  if (d.cat !== 'surprise') return { text: d.place, hidden: false };
  if (d.owner === me) return { text: d.place, hidden: false }; // l'organisateur voit son propre lieu (local)
  if (d.placeHidden || !d.place || now < revealTime(d)) return { text: '', hidden: true };
  return { text: d.place, hidden: false };
}
