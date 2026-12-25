/** État persistant des jeux (IndexedDB, clé `meta` locale à l'appareil). Jamais synchronisé, jamais dans un nom de fichier. */
import type { MediaStore } from '../media/db.ts';
import type { Edition } from '../manifest/schema.ts';
import { validYmd, type BonEntry, type SoirState } from './engine.ts';
import type { Piment } from './schema.ts';
import { sanitizeToyIds } from '../jouets/engine.ts';

export interface Lettre {
  id: string;
  quand: string;
  texte: string;
  from: Edition;
  date: string;
  opened: boolean;
}
export interface JeuxState {
  piment: Record<Edition, Piment>;
  /** Niveau 4 « Sans limite » : activé par CHAQUE personne dans sa propre app (jamais par défaut). Celui de l'autre ne vient que du canal chiffré. */
  sansLimite: Record<Edition, boolean>;
  /** Réglage « Lieux audacieux » (fantasmes de lieux en paroles, actions en lieux privés « excitants ») : désactivé par défaut, activé par chacun, effectif seulement si les deux l'ont activé. */
  lieuxAudacieux: Record<Edition, boolean>;
  /** « Notre boîte à jouets » : inventaire opt-in, désactivé par défaut, activé par CHAQUE personne chez elle. Celui de l'autre ne vient que du canal chiffré (seul `true` active). */
  jouetsOn: Record<Edition, boolean>;
  /** Jouets cochés (identifiants du catalogue). Ceux de l'autre : jamais affichés, seule l'intersection sert. */
  jouets: Record<Edition, string[]>;
  /** Parcours « Sans limite » : étape en cours (1 à 100). */
  slStep: number;
  /** Le niveau de l'AUTRE a été reçu par le canal chiffré (sinon : niveau 1 par défaut, saisi à la main ici). */
  otherSynced: boolean;
  /** Cartes déjà tirées, par paquet (clé = jeu|ambiance|type) : pas de répétition avant le tour complet. */
  used: Record<string, string[]>;
  bons: BonEntry[];
  soir: SoirState | null;
  soirDone: SoirState[];
  lettres: Lettre[];
  avent: { start: string | null };
  defi: { start: string | null; faits: number[] };
  signaux: Array<{ id: string; sid: string; from: Edition; at: number }>;
  /** Cartes du jour « passées » : date → nombre. */
  skips: Record<string, number>;
}
export const KEY = 'jeux-state';
export const emptyState = (): JeuxState => ({
  piment: { madame: 1, monsieur: 1 }, sansLimite: { madame: false, monsieur: false }, lieuxAudacieux: { madame: false, monsieur: false }, jouetsOn: { madame: false, monsieur: false }, jouets: { madame: [], monsieur: [] }, slStep: 1, otherSynced: false, used: {}, bons: [], soir: null, soirDone: [], lettres: [], avent: { start: null }, defi: { start: null, faits: [] }, signaux: [], skips: {},
});

const lvl = (v: unknown): Piment => (v === 2 || v === 3 ? v : 1);
const arr = <T>(v: unknown, max: number): T[] => (Array.isArray(v) ? (v.slice(-max) as T[]) : []);
const str = (v: unknown, max = 600): string => (typeof v === 'string' ? v.slice(0, max) : '');
const ed = (v: unknown): Edition => (v === 'monsieur' ? 'monsieur' : 'madame');

/** Remet en forme un état lu en base (valeur absente ou abîmée => valeurs par défaut). */
export function sanitize(raw: unknown): JeuxState {
  const s = emptyState();
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  s.piment = { madame: lvl(o.piment?.madame), monsieur: lvl(o.piment?.monsieur) };
  s.sansLimite = { madame: o.sansLimite?.madame === true, monsieur: o.sansLimite?.monsieur === true };
  s.lieuxAudacieux = { madame: o.lieuxAudacieux?.madame === true, monsieur: o.lieuxAudacieux?.monsieur === true };
  s.jouetsOn = { madame: o.jouetsOn?.madame === true, monsieur: o.jouetsOn?.monsieur === true };
  s.jouets = { madame: sanitizeToyIds(o.jouets?.madame), monsieur: sanitizeToyIds(o.jouets?.monsieur) };
  s.slStep = Number.isInteger(o.slStep) ? Math.min(100, Math.max(1, o.slStep as number)) : 1;
  s.otherSynced = o.otherSynced === true;
  if (typeof o.used === 'object' && o.used !== null) {
    for (const [k, v] of Object.entries(o.used as Record<string, unknown>)) if (Array.isArray(v)) s.used[str(k, 80)] = v.filter((x) => typeof x === 'string').slice(-1000) as string[];
  }
  s.bons = arr<BonEntry>(o.bons, 500).filter((b) => b && typeof b.id === 'string' && typeof b.bonId === 'string' && validYmd(b.expires) && validYmd(b.offeredOn)).map((b) => ({ id: b.id, bonId: b.bonId, from: ed(b.from), offeredOn: b.offeredOn, expires: b.expires, cashedOn: validYmd(b.cashedOn) ? b.cashedOn : null }));
  const soir = (x: any): SoirState | null => // eslint-disable-line @typescript-eslint/no-explicit-any
    x && typeof x.qid === 'string' && validYmd(x.date) ? { qid: x.qid, date: x.date, answers: { ...(x.answers?.madame ? { madame: str(x.answers.madame, 500) } : {}), ...(x.answers?.monsieur ? { monsieur: str(x.answers.monsieur, 500) } : {}) } } : null;
  s.soir = soir(o.soir);
  s.soirDone = arr<unknown>(o.soirDone, 400).map(soir).filter((x): x is SoirState => !!x);
  s.lettres = arr<Lettre>(o.lettres, 300).filter((l) => l && typeof l.id === 'string' && validYmd(l.date)).map((l) => ({ id: l.id, quand: str(l.quand, 120), texte: str(l.texte, 3000), from: ed(l.from), date: l.date, opened: l.opened === true }));
  s.avent = { start: validYmd(o.avent?.start) ? o.avent.start : null };
  s.defi = { start: validYmd(o.defi?.start) ? o.defi.start : null, faits: arr<number>(o.defi?.faits, 31).filter((n) => Number.isInteger(n) && n >= 1 && n <= 30) };
  s.signaux = arr<JeuxState['signaux'][number]>(o.signaux, 200).filter((x) => x && typeof x.id === 'string' && typeof x.sid === 'string').map((x) => ({ id: x.id, sid: x.sid, from: ed(x.from), at: Number(x.at) || 0 }));
  if (typeof o.skips === 'object' && o.skips !== null) for (const [k, v] of Object.entries(o.skips as Record<string, unknown>)) if (validYmd(k) && Number.isInteger(v)) s.skips[k] = Math.min(1000, Math.max(0, v as number));
  return s;
}

export type StateStore = Pick<MediaStore, 'getMeta' | 'setMeta'>;
export async function loadState(store: StateStore): Promise<JeuxState> {
  return sanitize(await store.getMeta<unknown>(KEY));
}
export function saveState(store: StateStore, s: JeuxState): Promise<void> {
  return store.setMeta(KEY, s);
}
