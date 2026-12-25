/**
 * Défis complices (tranche 9) : moteur pur (aucun accès au DOM ni à la base). Chacun reçoit SA mission ; l'autre ne la voit jamais.
 *
 * Protocole (fichiers chiffrés par la phrase du couple, canal src/share) :
 *  - « offre » (lanceur → partenaire) : la mission du PARTENAIRE en clair (c'est la sienne), la mission du lanceur SCELLÉE
 *    (AES-GCM, clé aléatoire détenue par le lanceur) : le partenaire ne peut pas la lire ;
 *  - « état » (dans les deux sens) : réglages (niveau, défis photo/vidéo), mission faite ou mise de côté, et la CLÉ de sa propre
 *    mission, seulement quand l'heure de révélation est passée ou que les deux ont validé.
 * Le lanceur ne garde pas la mission du partenaire : il la reçoit scellée à son tour (clé détenue par le partenaire).
 */
import type { Edition } from '../manifest/schema.ts';
import { weightedPick } from '../jeux/engine.ts';
import { sanitizeToyIds, sharedToys } from '../jouets/engine.ts';
import type { Level, Pair } from './schema.ts';

export interface Profile {
  /** Niveau choisi par cette personne (1 non sexuel, 2 sensuel, 3 sexuel). */
  level: Level;
  /** Réglage UNIQUE « Défis photo et vidéo intimes » (désactivable à tout moment). */
  media: boolean;
}
export interface Sealed {
  iv: string;
  ct: string;
}
export interface Entry {
  id: string;
  role: 'launcher' | 'receiver';
  /** AAAA-MM-JJ : jour où la mission est donnée. */
  date: string;
  /** Instant (ms) de la révélation commune. */
  revealAt: number;
  level: Level;
  theme: string;
  moment: string;
  duree: string;
  media: 'photo' | 'video' | null;
  /** Ma mission consiste à capturer la photo/vidéo (sur moi, jamais sur l'autre). */
  capture: boolean;
  /** MA mission (la seule que je voie avant la révélation). */
  mine: string;
  /** Indice neutre sur la mission de l'autre (jamais son texte). */
  hint: string;
  /** Mission de l'autre + texte de révélation, scellés (clé détenue par l'autre). */
  sealed: Sealed;
  /** Clé qui scelle MA mission chez l'autre : envoyée seulement à la révélation. */
  myKey: string;
  otherKey: string | null;
  myDone: boolean;
  otherDone: boolean;
  passed: boolean;
  otherPassed: boolean;
  doneAt: number | null;
  /** Média capturé (identifiant dans le magasin chiffré), envoyé ou non. */
  mediaId: string | null;
  mediaSent: boolean;
  createdAt: number;
}
export interface DefisState {
  me: Profile;
  other: Profile | null;
  entries: Entry[];
  /** Paires déjà lancées (pas de répétition avant d'avoir fait le tour). */
  used: string[];
}
export const emptyState = (): DefisState => ({ me: { level: 1, media: false }, other: null, entries: [], used: [] });

const MAX_ENTRIES = 400;
const lvl = (v: unknown): Level => (v === 2 || v === 3 ? v : 1);
const s = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const B64 = /^[A-Za-z0-9+/=]{1,3000}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

// ------------------------------------------------------------------------- niveaux et réglages

/** Le plus bas des deux s'applique ; sans réglage reçu de l'autre, on reste au niveau 1 (jamais plus haut que ce qu'on sait). */
export const effectiveLevel = (st: Pick<DefisState, 'me' | 'other'>): Level => (st.other ? (Math.min(st.me.level, st.other.level) as Level) : 1);
/** Les défis photo/vidéo n'existent que si le réglage est activé dans LES DEUX apps. */
export const mediaOn = (st: Pick<DefisState, 'me' | 'other'>): boolean => st.me.media && st.other?.media === true;

export const sanitizeProfile = (raw: unknown): Profile | null => {
  const o = raw as Record<string, unknown> | null;
  return typeof o === 'object' && o !== null ? { level: lvl(o.level), media: o.media === true } : null;
};

// ------------------------------------------------------------------------- scellés (AES-GCM)

const b64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b));
const unb64 = (t: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
const aesKey = (k: string, usage: KeyUsage): Promise<CryptoKey> => crypto.subtle.importKey('raw', unb64(k), 'AES-GCM', false, [usage]);

export const newKey = (): string => b64(crypto.getRandomValues(new Uint8Array(32)));

export async function seal(key: string, payload: { m: string; rev: string }): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(key, 'encrypt'), new TextEncoder().encode(JSON.stringify(payload))));
  return { iv: b64(iv), ct: b64(ct) };
}
export async function unseal(key: string, sl: Sealed): Promise<{ m: string; rev: string } | null> {
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(sl.iv) }, await aesKey(key, 'decrypt'), unb64(sl.ct));
    const o = JSON.parse(new TextDecoder().decode(plain)) as { m?: unknown; rev?: unknown };
    return typeof o.m === 'string' && typeof o.rev === 'string' ? { m: o.m, rev: o.rev } : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------------- tirage

type Rng = () => number;

/** Paires jouables : niveau ≤ niveau commun ; les défis photo/vidéo seulement si le réglage est activé dans les deux apps. */
export function eligiblePairs(bank: readonly Pair[], st: Pick<DefisState, 'me' | 'other'>): Pair[] {
  const lv = effectiveLevel(st);
  const media = mediaOn(st);
  return bank.filter((p) => p.niveau <= lv && (!p.media || media));
}

/** Tire `n` paires distinctes, sans répéter celles déjà lancées avant d'avoir fait le tour. Au plus une paire photo/vidéo par lancement. */
export function pickPairs(pool: readonly Pair[], used: readonly string[], n: number, rng: Rng = Math.random, weight?: (p: Pair) => number): Pair[] {
  const out: Pair[] = [];
  let fresh = pool.filter((p) => !used.includes(p.id));
  let cycled = false;
  while (out.length < n && pool.length > 0) {
    if (fresh.length === 0) {
      if (cycled) break;
      cycled = true; // tour complet : on recommence (sauf ce qui vient d'être tiré)
      fresh = pool.filter((p) => !out.some((o) => o.id === p.id));
      if (fresh.length === 0) break;
    }
    const p = weight ? weightedPick(fresh, weight, rng) : fresh[Math.min(fresh.length - 1, Math.floor(rng() * fresh.length))];
    fresh.splice(fresh.indexOf(p), 1);
    if (p.media && out.some((o) => o.media)) continue;
    out.push(p);
  }
  return out;
}

/** Heure de la révélation commune selon le moment de la journée. */
export function revealTimeFor(date: string, moment: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const h = moment === 'nuit' ? 23 : moment === 'journee' ? 18 : moment === 'week-end' ? 20 : 21;
  return new Date(y, m - 1, d, h, 0, 0, 0).getTime();
}

export const newId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, '0')).join('');

// ------------------------------------------------------------------------- lancement (côté lanceur)

export interface OfferEntry {
  id: string;
  date: string;
  revealAt: number;
  level: Level;
  theme: string;
  moment: string;
  duree: string;
  media: 'photo' | 'video' | null;
  /** Qui capture : « me » côté lanceur = le lanceur ; ici exprimé pour le DESTINATAIRE. */
  capture: boolean;
  /** La mission du DESTINATAIRE, en clair (c'est la sienne). */
  mine: string;
  hint: string;
  /** La mission du lanceur, scellée : illisible pour le destinataire tant que le lanceur n'a pas envoyé sa clé. */
  sealed: Sealed;
  /** Clé qui scelle la mission du destinataire chez le lanceur (le destinataire la renverra à la révélation). */
  key: string;
}
export interface Offer {
  entries: OfferEntry[];
}

export interface Planned {
  pair: Pair;
  date: string;
  /** Mission du partenaire écrite par le lanceur (« je choisis sa mission »), sinon celle de la paire. */
  customOther?: string;
}

/**
 * Prépare un lancement. Renvoie les entrées du lanceur (il ne garde PAS la mission du partenaire en clair) et l'offre à envoyer.
 * `me` = édition du lanceur.
 */
export async function buildLaunch(plan: readonly Planned[], me: Edition, now: number): Promise<{ mine: Entry[]; offer: Offer }> {
  const other: Edition = me === 'madame' ? 'monsieur' : 'madame';
  const mine: Entry[] = [];
  const entries: OfferEntry[] = [];
  for (const { pair, date, customOther } of plan) {
    const kMe = newKey();
    const kOther = newKey();
    const myText = pair[`mission_${me}`] as string;
    const otherText = customOther?.trim() || (pair[`mission_${other}`] as string);
    const rev = pair.revelation;
    const revealAt = revealTimeFor(date, pair.moment);
    const media = pair.media ?? null;
    const id = newId();
    const common = { id, date, revealAt, level: pair.niveau, theme: pair.theme, moment: pair.moment, duree: pair.duree_prevue, media };
    entries.push({
      ...common,
      capture: media !== null && pair.qui_capture === other,
      mine: otherText,
      hint: pair[`indice_neutre_${other}`] as string,
      sealed: await seal(kMe, { m: myText, rev }),
      key: kOther,
    });
    mine.push({
      ...common, role: 'launcher', capture: media !== null && pair.qui_capture === me, mine: myText, hint: pair[`indice_neutre_${me}`] as string,
      // La mission du partenaire est scellée sous une clé que SEUL le partenaire détient (il l'a reçue dans l'offre) : le lanceur ne la relit pas.
      sealed: await seal(kOther, { m: otherText, rev }), myKey: kMe, otherKey: null,
      myDone: false, otherDone: false, passed: false, otherPassed: false, doneAt: null, mediaId: null, mediaSent: false, createdAt: now,
    });
  }
  return { mine, offer: { entries } };
}

// ------------------------------------------------------------------------- réception (validation stricte)

export function parseOffer(raw: unknown): Offer {
  const bad = () => new Error('offre');
  const o = raw as { entries?: unknown } | null;
  if (typeof o !== 'object' || o === null || !Array.isArray(o.entries) || o.entries.length === 0 || o.entries.length > 31) throw bad();
  const ids = new Set<string>();
  const entries = o.entries.map((x: Record<string, unknown>): OfferEntry => {
    if (typeof x !== 'object' || x === null) throw bad();
    const id = s(x.id, 64);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || ids.has(id) || ['__proto__', 'constructor', 'prototype'].includes(id)) throw bad();
    ids.add(id);
    if (typeof x.date !== 'string' || !DAY_RE.test(x.date)) throw bad();
    if (typeof x.revealAt !== 'number' || !Number.isFinite(x.revealAt) || x.revealAt < 0 || x.revealAt > 1e14) throw bad();
    const sl = x.sealed as Record<string, unknown> | null;
    if (typeof sl !== 'object' || sl === null || typeof sl.iv !== 'string' || typeof sl.ct !== 'string' || !B64.test(sl.iv) || !B64.test(sl.ct)) throw bad();
    if (typeof x.key !== 'string' || !B64.test(x.key)) throw bad();
    const mine = s(x.mine, 400);
    if (!mine.trim()) throw bad();
    if (x.media !== null && x.media !== 'photo' && x.media !== 'video') throw bad();
    return {
      id, date: x.date, revealAt: x.revealAt, level: lvl(x.level), theme: s(x.theme, 80), moment: s(x.moment, 20), duree: s(x.duree, 40),
      media: x.media as 'photo' | 'video' | null, capture: x.capture === true && x.media !== null, mine, hint: s(x.hint, 200), sealed: { iv: sl.iv, ct: sl.ct }, key: x.key,
    };
  });
  return { entries };
}

/** Intègre une offre reçue : une entrée par identifiant (un rejeu n'ajoute rien). Renvoie le nombre d'ajouts. */
export function applyOffer(st: DefisState, offer: Offer, now: number): number {
  let n = 0;
  for (const e of offer.entries) {
    if (st.entries.some((x) => x.id === e.id)) continue;
    st.entries.push({
      id: e.id, role: 'receiver', date: e.date, revealAt: e.revealAt, level: e.level, theme: e.theme, moment: e.moment, duree: e.duree, media: e.media, capture: e.capture,
      mine: e.mine, hint: e.hint, sealed: e.sealed, myKey: e.key, otherKey: null, myDone: false, otherDone: false, passed: false, otherPassed: false, doneAt: null,
      mediaId: null, mediaSent: false, createdAt: now,
    });
    n++;
  }
  st.entries = st.entries.slice(-MAX_ENTRIES);
  return n;
}

// ------------------------------------------------------------------------- états

export interface StateBody {
  profile: Profile;
  /** Niveau de piment choisi par l'expéditeur pour les jeux (synchronisé : « le plus bas des deux »). */
  jeux?: Level;
  /** « Sans limite » activé par l'expéditeur dans son app (absent = désactivé). */
  jeuxSL?: boolean;
  /** « Lieux audacieux » activé par l'expéditeur (absent = désactivé). */
  jeuxLA?: boolean;
  /** « Boîte à jouets » activée par l'expéditeur (absent = désactivée) et ses jouets cochés (vide si désactivée). */
  jeuxJouetsOn?: boolean;
  jeuxJouets?: string[];
  entries: Array<{ id: string; done: boolean; passed: boolean; key?: string }>;
}

/** Peut-on révéler (chez moi) ? À l'heure fixée, ou quand les deux ont validé. */
export const revealDue = (e: Entry, now: number): boolean => now >= e.revealAt || (e.myDone && e.otherDone);

/** Fichier d'état : réglages + avancement. La clé de MA mission n'y figure que si la révélation est due. Jamais le texte d'une mission. */
export function buildStateBody(st: DefisState, now: number, jeux?: Level, sansLimite?: boolean, lieuxAudacieux?: boolean, jouets?: { on: boolean; ids: readonly string[] }): StateBody {
  return {
    profile: st.me,
    ...(jeux ? { jeux, jeuxSL: sansLimite === true, jeuxLA: lieuxAudacieux === true, ...sharedToys(jouets?.on === true, jouets?.ids ?? []) } : {}),
    entries: st.entries.map((e) => ({ id: e.id, done: e.myDone, passed: e.passed, ...(revealDue(e, now) ? { key: e.myKey } : {}) })),
  };
}
export function parseStateBody(raw: unknown): StateBody {
  const bad = () => new Error('état');
  const o = raw as { profile?: unknown; entries?: unknown } | null;
  const profile = sanitizeProfile(o?.profile);
  if (!profile || !Array.isArray(o?.entries) || o.entries.length > MAX_ENTRIES) throw bad();
  const entries = (o.entries as Array<Record<string, unknown>>).map((x) => {
    if (typeof x !== 'object' || x === null || typeof x.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(x.id) || typeof x.done !== 'boolean' || typeof x.passed !== 'boolean') throw bad();
    if (x.key !== undefined && (typeof x.key !== 'string' || !B64.test(x.key))) throw bad();
    return { id: x.id, done: x.done, passed: x.passed, ...(typeof x.key === 'string' ? { key: x.key } : {}) };
  });
  const jeux = (o as { jeux?: unknown }).jeux;
  const jeuxSL = (o as { jeuxSL?: unknown }).jeuxSL;
  const jeuxLA = (o as { jeuxLA?: unknown }).jeuxLA;
  const jouetsOn = (o as { jeuxJouetsOn?: unknown }).jeuxJouetsOn === true;
  const jouets = jouetsOn ? sanitizeToyIds((o as { jeuxJouets?: unknown }).jeuxJouets) : [];
  return { profile, ...(jeux === 1 || jeux === 2 || jeux === 3 ? { jeux: jeux as Level, jeuxSL: jeuxSL === true, jeuxLA: jeuxLA === true, jeuxJouetsOn: jouetsOn, jeuxJouets: jouets } : {}), entries };
}
export function applyState(st: DefisState, body: StateBody): void {
  st.other = body.profile;
  for (const b of body.entries) {
    const e = st.entries.find((x) => x.id === b.id);
    if (!e) continue;
    e.otherDone = e.otherDone || b.done;
    e.otherPassed = b.passed;
    if (b.key && !e.otherKey) e.otherKey = b.key;
  }
}

// ------------------------------------------------------------------------- affichage

export type EntryView = 'futur' | 'mission' | 'attente' | 'revelation' | 'ecarte';

/** Ce que cette personne a le droit de voir MAINTENANT. */
export function viewOf(e: Entry, st: Pick<DefisState, 'me' | 'other'>, now: number, today: string): EntryView {
  if (e.passed || e.otherPassed) return 'ecarte';
  if (e.level > effectiveLevel(st)) return 'ecarte';
  if (e.media && !mediaOn(st)) return 'ecarte'; // réglage retiré par l'un ou l'autre : le défi disparaît aussitôt
  if (e.date > today) return 'futur';
  if (revealDue(e, now)) return 'revelation';
  return e.myDone ? 'attente' : 'mission';
}

export function visible(st: DefisState, now: number, today: string): Array<{ e: Entry; view: EntryView }> {
  return st.entries.map((e) => ({ e, view: viewOf(e, st, now, today) })).filter((x) => x.view !== 'ecarte').sort((a, b) => b.e.date.localeCompare(a.e.date) || b.e.createdAt - a.e.createdAt);
}

/** La mission de l'autre + le texte commun, seulement si l'heure est venue ET que sa clé est arrivée. */
export async function reveal(e: Entry, now: number): Promise<{ m: string; rev: string } | 'attente-cle' | 'trop-tot'> {
  if (!revealDue(e, now)) return 'trop-tot';
  if (!e.otherKey) return 'attente-cle';
  return (await unseal(e.otherKey, e.sealed)) ?? 'attente-cle';
}

// ------------------------------------------------------------------------- points, série, trophées

export interface Stats {
  points: number;
  done: number;
  streak: number;
  trophies: Array<{ id: string; label: string }>;
}
const ymdOf = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export function statsOf(entries: readonly Entry[], today: string): Stats {
  const done = entries.filter((e) => e.myDone && !e.passed);
  const both = done.filter((e) => e.otherDone);
  const days = new Set(done.map((e) => e.date));
  let streak = 0;
  for (let d = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, Number(today.slice(8, 10)), 12); ; d.setDate(d.getDate() - 1)) {
    if (days.has(ymdOf(d.getTime()))) streak++;
    else if (streak > 0 || ymdOf(d.getTime()) !== today) break; // aujourd'hui pas encore fait ne casse pas la série
    if (streak > 400) break;
  }
  const trophies: Stats['trophies'] = [];
  const add = (cond: boolean, id: string, label: string) => cond && trophies.push({ id, label });
  add(done.length >= 1, 'premier', 'Première mission accomplie');
  add(both.length >= 1, 'duo', 'Une mission à deux, révélée ensemble');
  add(done.length >= 7, 'sept', '7 missions accomplies');
  add(done.length >= 30, 'trente', '30 missions accomplies');
  add(streak >= 3, 'serie3', '3 jours de suite');
  add(streak >= 7, 'serie7', 'Une semaine complice');
  add(done.some((e) => e.media), 'media', 'Un défi en images');
  return { points: done.length * 10 + both.length * 5, done: done.length, streak, trophies };
}
