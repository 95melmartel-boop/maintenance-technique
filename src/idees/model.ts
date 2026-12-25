/**
 * Les idées (tranche 9, 2e partie) : modèle pur. Éléments communs (frise, envies, capsules, surprises à gratter, comptes à rebours,
 * tapotements, bande-son, énigmes, accord secret) fusionnés « le plus récent gagne » ; une suppression est une pierre tombale.
 * Tout voyage par le canal chiffré. Limites assumées : l'ouverture à date dépend de l'horloge du téléphone (jeu, pas coffre-fort) ;
 * le contenu destiné à l'autre est dans le fichier chiffré, masqué par l'interface jusqu'à l'heure (sauf les énigmes : scellées par la réponse).
 */
import type { Edition } from '../manifest/schema.ts';
import { seal, unseal, type Sealed } from '../defis/engine.ts';

export type Kind = 'event' | 'envie' | 'vote' | 'capsule' | 'scratch' | 'countdown' | 'tap' | 'song' | 'escape' | 'accord';
export type Vote = 'oui' | 'peut-etre' | 'non';
export interface Data {
  event: { title: string; date: string; note: string; since?: boolean };
  envie: { text: string };
  vote: { envie: string; v: Vote };
  capsule: { to: Edition | 'both'; openOn: string; text: string };
  scratch: { to: Edition; text: string };
  countdown: { to: Edition; title: string; end: string; cases: string[] };
  tap: { to: Edition; label: string; pattern: number[] };
  song: { month: number; title: string; artist: string; link: string };
  escape: { to: Edition; riddle: string; salt: string; sealed: Sealed };
  accord: { window: string };
}
export interface Item<K extends Kind = Kind> {
  id: string;
  kind: K;
  by: Edition;
  modified: number;
  deleted: boolean;
  d: Data[K];
}
export const MAX_ITEMS = 1500;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const B64 = /^[A-Za-z0-9+/=]{1,3000}$/;

const s = (v: unknown, max: number, min = 0): string => {
  if (typeof v !== 'string' || v.length > max || v.trim().length < min) throw new Error('champ');
  return v;
};
const ed = (v: unknown): Edition => {
  if (v !== 'madame' && v !== 'monsieur') throw new Error('édition');
  return v;
};
const date = (v: unknown): string => {
  const t = s(v, 10);
  if (!DATE.test(t) || Number.isNaN(new Date(`${t}T12:00:00`).getTime()) || new Date(`${t}T12:00:00`).getDate() !== Number(t.slice(8))) throw new Error('date');
  return t;
};
/** Seuls les liens https sont acceptés (jamais ouverts automatiquement). */
export const safeLink = (v: string): string => {
  if (v === '') return '';
  let u: URL;
  try { u = new URL(v); } catch { throw new Error('lien'); }
  if (u.protocol !== 'https:' || v.length > 300) throw new Error('lien');
  return u.href;
};

export function validateItem(raw: unknown): Item {
  const o = raw as Record<string, unknown> | null;
  if (typeof o !== 'object' || o === null) throw new Error('élément');
  const id = s(o.id, 80, 1);
  if (!ID.test(id) || ['__proto__', 'constructor', 'prototype'].includes(id)) throw new Error('id');
  if (typeof o.modified !== 'number' || !Number.isFinite(o.modified) || o.modified < 0 || o.modified > 1e14) throw new Error('modified');
  if (typeof o.deleted !== 'boolean') throw new Error('deleted');
  const by = ed(o.by);
  const base = { id, by, modified: o.modified, deleted: o.deleted };
  const d = (o.d ?? {}) as Record<string, unknown>;
  if (typeof d !== 'object') throw new Error('d');
  const dead = o.deleted; // une pierre tombale est vidée : on n'exige plus rien
  const k = o.kind as Kind;
  switch (k) {
    case 'event': return { ...base, kind: k, d: dead ? { title: '', date: '2000-01-01', note: '' } : { title: s(d.title, 80, 1), date: date(d.date), note: s(d.note ?? '', 300), ...(d.since === true ? { since: true } : {}) } };
    case 'envie': return { ...base, kind: k, d: { text: dead ? '' : s(d.text, 120, 1) } };
    case 'vote': return { ...base, kind: k, d: { envie: s(d.envie, 80, 1), v: ['oui', 'peut-etre', 'non'].includes(d.v as string) ? (d.v as Vote) : (() => { throw new Error('vote'); })() } };
    case 'capsule': return { ...base, kind: k, d: dead ? { to: 'both', openOn: '2000-01-01', text: '' } : { to: d.to === 'both' ? 'both' : ed(d.to), openOn: date(d.openOn), text: s(d.text, 1500, 1) } };
    case 'scratch': return { ...base, kind: k, d: { to: ed(d.to), text: dead ? '' : s(d.text, 300, 1) } };
    case 'countdown': {
      if (dead) return { ...base, kind: k, d: { to: ed(d.to ?? 'madame'), title: '', end: '2000-01-01', cases: [] } };
      if (!Array.isArray(d.cases) || d.cases.length < 1 || d.cases.length > 31) throw new Error('cases');
      return { ...base, kind: k, d: { to: ed(d.to), title: s(d.title, 80), end: date(d.end), cases: d.cases.map((c) => s(c, 200, 1)) } };
    }
    case 'tap': {
      if (dead) return { ...base, kind: k, d: { to: ed(d.to ?? 'madame'), label: '', pattern: [] } };
      if (!Array.isArray(d.pattern) || d.pattern.length < 1 || d.pattern.length > 24 || d.pattern.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 20 || n > 1500)) throw new Error('motif');
      return { ...base, kind: k, d: { to: ed(d.to), label: s(d.label, 60), pattern: d.pattern as number[] } };
    }
    case 'song': {
      const month = d.month;
      if (!Number.isInteger(month) || (month as number) < 0 || (month as number) > 12) throw new Error('mois');
      return { ...base, kind: k, d: dead ? { month: month as number, title: '', artist: '', link: '' } : { month: month as number, title: s(d.title, 100, 1), artist: s(d.artist, 100), link: safeLink(s(d.link ?? '', 300)) } };
    }
    case 'escape': {
      const sl = d.sealed as Record<string, unknown> | null;
      if (dead) return { ...base, kind: k, d: { to: ed(d.to ?? 'madame'), riddle: '', salt: 'AAAA', sealed: { iv: 'AAAA', ct: 'AAAA' } } };
      if (!sl || typeof sl.iv !== 'string' || typeof sl.ct !== 'string' || !B64.test(sl.iv) || !B64.test(sl.ct)) throw new Error('scellé');
      const salt = s(d.salt, 64, 4);
      if (!B64.test(salt)) throw new Error('sel');
      return { ...base, kind: k, d: { to: ed(d.to), riddle: s(d.riddle, 300, 1), salt, sealed: { iv: sl.iv, ct: sl.ct } } };
    }
    case 'accord': return { ...base, kind: k, d: { window: dead ? '' : s(d.window, 30, 1) } };
    default: throw new Error('kind');
  }
}

export interface IdeesState {
  items: Record<string, Item>;
  /** Local seulement : tapotements déjà ressentis, surprises déjà grattées, énigmes résolues, histoire en cours. */
  played: string[];
  scratched: string[];
  solved: string[];
  story: { decor: string; sentences: string[]; done: boolean } | null;
  qDone: number;
}
export const emptyIdees = (): IdeesState => ({ items: {}, played: [], scratched: [], solved: [], story: null, qDone: 0 });

export function sanitizeIdees(raw: unknown): IdeesState {
  const st = emptyIdees();
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  if (typeof o.items === 'object' && o.items !== null) {
    for (const v of Object.values(o.items as Record<string, unknown>).slice(0, MAX_ITEMS)) {
      try { const it = validateItem(v); st.items[it.id] = it; } catch { /* élément abîmé écarté */ }
    }
  }
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(-500) : []);
  st.played = ids(o.played);
  st.scratched = ids(o.scratched);
  st.solved = ids(o.solved);
  const sy = o.story as { decor?: unknown; sentences?: unknown; done?: unknown } | null;
  if (sy && typeof sy.decor === 'string' && Array.isArray(sy.sentences)) st.story = { decor: sy.decor.slice(0, 220), sentences: sy.sentences.filter((x): x is string => typeof x === 'string').slice(0, 200).map((x) => x.slice(0, 300)), done: sy.done === true };
  st.qDone = Number.isInteger(o.qDone) ? Math.min(36, Math.max(0, o.qDone as number)) : 0;
  return st;
}

/** Fusionne des éléments reçus : le plus récent gagne (égalité : départage stable par auteur). Renvoie le nombre de changements. */
export function mergeItems(st: IdeesState, incoming: readonly Item[]): number {
  let n = 0;
  for (const it of incoming) {
    const cur = st.items[it.id];
    if (!cur || it.modified > cur.modified || (it.modified === cur.modified && it.by > cur.by)) {
      if (!cur && Object.keys(st.items).length >= MAX_ITEMS) continue;
      if (cur && JSON.stringify(cur) === JSON.stringify(it)) continue;
      st.items[it.id] = it;
      n++;
    }
  }
  return n;
}

export function put<K extends Kind>(st: IdeesState, kind: K, d: Data[K], by: Edition, now: number, id?: string): Item<K> {
  const prev = id ? st.items[id] : undefined;
  const it = { id: id ?? Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, '0')).join(''), kind, by, modified: Math.max(now, (prev?.modified ?? 0) + 1), deleted: false, d } as Item<K>;
  st.items[it.id] = it as unknown as Item;
  return it;
}
export function drop(st: IdeesState, id: string, by: Edition, now: number): void {
  const cur = st.items[id];
  if (!cur) return;
  st.items[id] = validateItem({ id, kind: cur.kind, by, modified: Math.max(now, cur.modified + 1), deleted: true, d: {} });
  if (cur.kind === 'envie') for (const v of Object.values(st.items)) if (v.kind === 'vote' && (v.d as Data['vote']).envie === id) delete st.items[v.id];
}
export const list = <K extends Kind>(st: IdeesState, kind: K): Array<Item<K>> =>
  (Object.values(st.items).filter((i) => i.kind === kind && !i.deleted) as unknown as Array<Item<K>>).sort((a, b) => a.modified - b.modified);

// ----------------------------------------------------------------------------- dates, jalons

const day = (t: string) => new Date(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 1, Number(t.slice(8, 10)), 12).getTime();
export const daysBetween = (a: string, b: string): number => Math.round((day(b) - day(a)) / 86_400_000);
export const MILESTONES = [100, 200, 300, 365, 500, 730, 1000, 1500, 2000, 3000, 3650, 5000, 7500, 10000];
export function togetherInfo(since: string, today: string): { days: number; today: number | null; next: { days: number; in: number } | null } {
  const days = daysBetween(since, today);
  const next = MILESTONES.find((m) => m > days);
  return { days, today: MILESTONES.includes(days) ? days : null, next: next ? { days: next, in: next - days } : null };
}
/** Anniversaires d'un événement de la frise tombant `today` (même jour et même mois, année passée). */
export const isAnniversary = (ev: string, today: string): boolean => ev.slice(5) === today.slice(5) && ev.slice(0, 4) < today.slice(0, 4);

// ----------------------------------------------------------------------------- règles d'affichage

/** Capsule : visible par son destinataire seulement à partir de la date ; l'auteur voit toujours la sienne. */
export const capsuleOpen = (c: Item<'capsule'>, me: Edition, today: string): boolean => c.by === me || today >= c.d.openOn;
/** Cases d'un compte à rebours : la case i s'ouvre (end − (n−1−i)) jours ; en retour, le nombre de cases ouvertes aujourd'hui. */
export function openCases(c: Data['countdown'], today: string): number {
  const n = c.cases.length;
  const left = daysBetween(today, c.end); // jours restants (0 = le jour J)
  return Math.max(0, Math.min(n, n - left));
}
/** Envie commune : seulement si LES DEUX ont dit « oui ». Jamais le « non » ou le « peut-être » de l'autre. */
export function envieState(st: IdeesState, envieId: string, me: Edition): { mine: Vote | null; both: boolean } {
  const votes = list(st, 'vote').filter((v) => v.d.envie === envieId);
  const mine = votes.find((v) => v.by === me)?.d.v ?? null;
  const other = votes.find((v) => v.by !== me)?.d.v ?? null;
  return { mine, both: mine === 'oui' && other === 'oui' };
}
export const setVote = (st: IdeesState, envie: string, v: Vote, me: Edition, now: number): void => void put(st, 'vote', { envie, v }, me, now, `v-${me}-${envie}`);
/** Accord secret : vrai seulement si les deux ont choisi la MÊME fenêtre. */
export function accordMatch(st: IdeesState, me: Edition): string | null {
  const a = st.items[`accord-${me}`];
  const b = st.items[`accord-${me === 'madame' ? 'monsieur' : 'madame'}`];
  return a && b && !a.deleted && !b.deleted && (a.d as Data['accord']).window === (b.d as Data['accord']).window ? (a.d as Data['accord']).window : null;
}
export const windowKey = (today: string, part: 'soir' | 'we'): string => {
  if (part === 'soir') return `${today}|soir`;
  const d = new Date(day(today));
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}|we`;
};

/** Motif de tapotements : « c » court, « l » long, « p » pause → durées de vibration alternées vibre/pause. */
export function toPattern(code: string): number[] {
  const out: number[] = [];
  for (const ch of code) {
    if (ch === 'p') {
      if (out.length % 2 === 1) out.push(250); // pause après une vibration
      else if (out.length > 0) out[out.length - 1] += 250; // pause prolongée
      continue;
    }
    if (out.length % 2 === 1) out.push(120); // petit silence entre deux vibrations
    out.push(ch === 'l' ? 450 : 120);
  }
  return out.slice(0, 24).map((n) => Math.min(1500, Math.max(20, n)));
}

// ----------------------------------------------------------------------------- énigme : la récompense est scellée par la réponse
const norm = (a: string) => a.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
async function answerKey(answer: string, salt: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}|${norm(answer)}`)));
  return btoa(String.fromCharCode(...h));
}
export async function makeEscape(riddle: string, answer: string, reward: string, to: Edition): Promise<Data['escape']> {
  const salt = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12))));
  return { to, riddle, salt, sealed: await seal(await answerKey(answer, salt), { m: reward, rev: '' }) };
}
export async function tryEscape(d: Data['escape'], answer: string): Promise<string | null> {
  return (await unseal(await answerKey(answer, d.salt), d.sealed))?.m ?? null;
}
