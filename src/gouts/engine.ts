/**
 * Apprentissage local des goûts (§2 octies) : AUCUNE IA, aucun modèle, aucun réseau. De simples règles lisibles :
 * - chaque carte / défi peut recevoir ♥ « on adore », « bof » ou « pas pour nous » ;
 * - le « pas pour nous » d'UN SEUL des deux exclut l'élément pour les deux (le non l'emporte) ; ♥ des deux = favori ;
 * - jamais de montée de niveau automatique (seulement une proposition de redescendre) ;
 * - le « non » de l'autre n'est jamais montré : seul le résultat l'est (l'élément n'apparaît plus) ;
 * - après 3 « pas pour nous » sur une même étiquette, l'app PROPOSE de la mettre de côté (jamais d'exclusion silencieuse) ;
 * - ce ne sont que des pondérations de tirage : les règles de rotation (pas de répétition avant le tour complet) restent inchangées.
 * Module pur (testé sans navigateur).
 */

export type Vote = 'love' | 'bof' | 'non';
export const VOTE_LABELS: Record<Vote, string> = { love: '♥ On adore', bof: 'Bof', non: 'Pas pour nous' };
export type Kind = 'carte' | 'defi';
export const keyOf = (kind: Kind, id: string): string => `${kind}:${id}`;

export interface MyVote {
  v: Vote;
  tags: string[];
  at: number;
}
export interface GoutsState {
  /** Mes votes (clé = `carte:<id>` ou `defi:<thème>`). */
  mine: Record<string, MyVote>;
  /** Votes reçus de l'autre par le canal chiffré. Jamais affichés tels quels : seul le résultat l'est. */
  theirs: Record<string, Vote>;
  /** Étiquettes que l'autre a mises de côté (idem : non montrées individuellement). */
  theirsAside: string[];
  theirsAt: number;
  /** Étiquettes que j'ai choisi de mettre de côté. */
  aside: string[];
  /** Propositions « mettre de côté ? » refusées (on ne redemande pas). */
  refused: string[];
  /** Nombre de « passer » par niveau de piment. */
  passes: Record<'1' | '2' | '3', number>;
  /** Nombre de « passer » au moment où la proposition de redescendre a été refusée (par niveau). */
  lowerDismissed: Record<'1' | '2' | '3', number>;
  modified: number;
}
export const emptyGouts = (): GoutsState => ({
  mine: {}, theirs: {}, theirsAside: [], theirsAt: 0, aside: [], refused: [], passes: { 1: 0, 2: 0, 3: 0 }, lowerDismissed: { 1: 0, 2: 0, 3: 0 }, modified: 0,
});

export const NON_PER_TAG = 3;
export const PASSES_TO_LOWER = 6;
const MAX_VOTES = 4000;
const BAD_KEY = new Set(['__proto__', 'constructor', 'prototype']);
const KEY_RE = /^(carte|defi):.{1,120}$/s;
const TAG_RE = /^[a-z0-9-]{1,40}$/;
export const validKey = (k: unknown): k is string => typeof k === 'string' && KEY_RE.test(k) && !BAD_KEY.has(k);
const isVote = (v: unknown): v is Vote => v === 'love' || v === 'bof' || v === 'non';
const tagList = (v: unknown, max = 60): string[] => (Array.isArray(v) ? [...new Set(v.filter((t): t is string => typeof t === 'string' && TAG_RE.test(t)))].slice(0, max) : []);
const cnt = (v: unknown): number => (Number.isInteger(v) && (v as number) >= 0 ? Math.min(100_000, v as number) : 0);

/** Remet en forme un état lu en base (absent ou abîmé : valeurs par défaut ; entrées invalides écartées). */
export function sanitizeGouts(raw: unknown): GoutsState {
  const st = emptyGouts();
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (typeof o.mine === 'object' && o.mine !== null) {
    for (const [k, x] of Object.entries(o.mine as Record<string, any>).slice(0, MAX_VOTES)) { // eslint-disable-line @typescript-eslint/no-explicit-any
      if (validKey(k) && x && isVote(x.v)) st.mine[k] = { v: x.v, tags: tagList(x.tags, 3), at: Number(x.at) || 0 };
    }
  }
  if (typeof o.theirs === 'object' && o.theirs !== null) {
    for (const [k, v] of Object.entries(o.theirs as Record<string, unknown>).slice(0, MAX_VOTES)) if (validKey(k) && isVote(v)) st.theirs[k] = v;
  }
  st.theirsAside = tagList(o.theirsAside);
  st.theirsAt = Number(o.theirsAt) || 0;
  st.aside = tagList(o.aside);
  st.refused = tagList(o.refused);
  for (const l of ['1', '2', '3'] as const) {
    st.passes[l] = cnt(o.passes?.[l]);
    st.lowerDismissed[l] = cnt(o.lowerDismissed?.[l]);
  }
  st.modified = Number(o.modified) || 0;
  return st;
}

// ------------------------------------------------------------------------- mes votes

export function setVote(st: GoutsState, key: string, v: Vote, tags: readonly string[], now: number): void {
  if (!validKey(key)) return;
  st.mine[key] = { v, tags: tagList(tags, 3), at: now };
  st.modified = now;
}
/** « Corriger » : retire mon vote. */
export function clearVote(st: GoutsState, key: string, now: number): void {
  delete st.mine[key];
  st.modified = now;
}
export const myVote = (st: GoutsState, key: string): Vote | null => st.mine[key]?.v ?? null;

// ------------------------------------------------------------------------- étiquettes

/** Étiquettes pour lesquelles j'ai dit « pas pour nous » au moins 3 fois, ni mises de côté ni déjà refusées : on PROPOSE. */
export function tagProposals(st: GoutsState): string[] {
  const n = new Map<string, number>();
  for (const m of Object.values(st.mine)) if (m.v === 'non') for (const t of m.tags) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n].filter(([t, c]) => c >= NON_PER_TAG && !st.aside.includes(t) && !st.refused.includes(t)).map(([t]) => t).sort();
}
export function putAside(st: GoutsState, tag: string, now: number): void {
  if (TAG_RE.test(tag) && !st.aside.includes(tag)) st.aside.push(tag);
  st.refused = st.refused.filter((t) => t !== tag);
  st.modified = now;
}
export function restoreTag(st: GoutsState, tag: string, now: number): void {
  st.aside = st.aside.filter((t) => t !== tag);
  if (!st.refused.includes(tag)) st.refused.push(tag); // restauré : on ne le re-propose pas aussitôt
  st.modified = now;
}
export function refuseTag(st: GoutsState, tag: string, now: number): void {
  if (TAG_RE.test(tag) && !st.refused.includes(tag)) st.refused.push(tag);
  st.modified = now;
}

// ------------------------------------------------------------------------- résultat (jamais le non de l'autre en clair)

export function isExcluded(st: GoutsState, key: string, tags: readonly string[]): boolean {
  if (st.mine[key]?.v === 'non' || st.theirs[key] === 'non') return true;
  return tags.some((t) => st.aside.includes(t) || st.theirsAside.includes(t));
}
export const isFavorite = (st: GoutsState, key: string): boolean => st.mine[key]?.v === 'love' && st.theirs[key] === 'love';

const score = (v: Vote | null | undefined): number => (v === 'love' ? 1 : v === 'bof' ? -1 : 0);
/** Poids de tirage : favori 3 ; un ♥ 2 ; neutre 1 ; un « bof » 0,5 (moins souvent, jamais exclu). Les étiquettes aimées ajoutent jusqu'à +0,75. */
export function weightOf(st: GoutsState, key: string, tags: readonly string[], tagLove?: ReadonlyMap<string, number>): number {
  const s = score(st.mine[key]?.v) + score(st.theirs[key]);
  const base = s >= 2 ? 3 : s === 1 ? 2 : s === 0 ? 1 : 0.5;
  const lv = tagLove ?? loveByTag(st);
  const boost = Math.min(0.75, 0.25 * tags.filter((t) => (lv.get(t) ?? 0) > 0).length);
  return base + (base >= 1 ? boost : boost / 2);
}
export function loveByTag(st: GoutsState): Map<string, number> {
  const m = new Map<string, number>();
  for (const x of Object.values(st.mine)) if (x.v === 'love') for (const t of x.tags) m.set(t, (m.get(t) ?? 0) + 1);
  return m;
}

export interface Picker<T> {
  /** Écarte les éléments exclus (par le non de l'un des deux ou par une étiquette mise de côté). */
  ok: (c: T) => boolean;
  /** Pondération de tirage (≥ 0,25). */
  w: (c: T) => number;
  /** Favori des deux. */
  fav: (c: T) => boolean;
  /** Au moins un ♥ de ma part. */
  lovedByMe: (c: T) => boolean;
}
/** Outil de tirage pour une liste de cartes ({ id, tags }) ; `kind` choisit l'espace de clés. `keyFn` : clé personnalisée (défis : thème). */
export function pickerFor<T extends { id: string; tags: string[] }>(st: GoutsState, kind: Kind, keyFn?: (c: T) => string): Picker<T> {
  const k = keyFn ?? ((c: T) => keyOf(kind, c.id));
  const tl = loveByTag(st);
  return {
    ok: (c) => !isExcluded(st, k(c), c.tags),
    w: (c) => weightOf(st, k(c), c.tags, tl),
    fav: (c) => isFavorite(st, k(c)),
    lovedByMe: (c) => st.mine[k(c)]?.v === 'love',
  };
}

// ------------------------------------------------------------------------- niveau : on propose de redescendre, jamais de monter

export function recordPass(st: GoutsState, level: 1 | 2 | 3, now: number): void {
  const l = String(level) as '1' | '2' | '3';
  st.passes[l] += 1;
  st.modified = now;
}
/** Vrai si les « passer » s'accumulent à ce niveau : l'app PROPOSE de redescendre (le niveau 1 est le plancher). */
export const shouldSuggestLower = (st: GoutsState, level: 1 | 2 | 3): boolean => {
  const l = String(level) as '1' | '2' | '3';
  return level > 1 && st.passes[l] - st.lowerDismissed[l] >= PASSES_TO_LOWER;
};
export function dismissLower(st: GoutsState, level: 1 | 2 | 3, now: number): void {
  const l = String(level) as '1' | '2' | '3';
  st.lowerDismissed[l] = st.passes[l];
  st.modified = now;
}

// ------------------------------------------------------------------------- dates qui comptent

/** Saint-Valentin ou anniversaire d'un événement de « Notre histoire » (dates AAAA-MM-JJ). */
export function isSpecialDay(today: string, eventDates: readonly string[]): boolean {
  const md = today.slice(5);
  return md === '02-14' || eventDates.some((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d.slice(5) === md && d.slice(0, 4) < today.slice(0, 4));
}

// ------------------------------------------------------------------------- canal chiffré (type « gouts-sync »)

export interface SyncBody {
  votes: Record<string, Vote>;
  aside: string[];
}
/** Ce qui voyage : MES votes seulement (jamais ceux de l'autre, jamais de texte de carte). */
export function buildBody(st: GoutsState): SyncBody {
  return { votes: Object.fromEntries(Object.entries(st.mine).map(([k, m]) => [k, m.v])), aside: [...st.aside] };
}
/** Validation stricte d'un fichier reçu ; lève une erreur si le format n'est pas celui attendu. */
export function parseBody(raw: unknown): SyncBody {
  const bad = () => new Error('gouts');
  const o = raw as { votes?: unknown; aside?: unknown } | null;
  if (typeof o !== 'object' || o === null || typeof o.votes !== 'object' || o.votes === null || Array.isArray(o.votes)) throw bad();
  const entries = Object.entries(o.votes as Record<string, unknown>);
  if (entries.length > MAX_VOTES) throw bad();
  const votes: Record<string, Vote> = {};
  for (const [k, v] of entries) {
    if (!validKey(k) || !isVote(v)) throw bad();
    votes[k] = v;
  }
  if (!Array.isArray(o.aside) || o.aside.length > 60 || o.aside.some((t) => typeof t !== 'string' || !TAG_RE.test(t))) throw bad();
  return { votes, aside: [...new Set(o.aside as string[])] };
}
/** Remplace les votes de l'autre par ceux du fichier si celui-ci est plus récent. Renvoie le nombre de votes différents. */
export function applyBody(st: GoutsState, body: SyncBody, modified: number): number {
  if (modified < st.theirsAt) return 0;
  let n = 0;
  for (const [k, v] of Object.entries(body.votes)) if (st.theirs[k] !== v) n++;
  for (const k of Object.keys(st.theirs)) if (!(k in body.votes)) n++;
  st.theirs = body.votes;
  st.theirsAside = body.aside;
  st.theirsAt = modified;
  return n;
}

/** « Tout effacer » : mes votes, ceux reçus, les étiquettes, les compteurs. */
export const resetGouts = (): GoutsState => emptyGouts();
