/**
 * Médias de séance : au premier lancement, chargés depuis le build vers IndexedDB avec
 * fetch(..., { cache: 'no-store' }) — rien n'est conservé dans le cache HTTP — puis affichés
 * UNIQUEMENT depuis IndexedDB. Chaque média est écrit dans sa propre transaction à un identifiant
 * déterministe : un chargement interrompu reprend là où il s'était arrêté, sans doublon.
 */
import type { EditionData } from '../ui/edition.ts';
import type { MediaStore } from './db.ts';
import { BudgetError, MediaError, QuotaError } from './errors.ts';
import { APP_BUDGET, browserAllowance, formatBytes, getEstimate, planImport, SAFETY_MARGIN, type StorageEstimateLike } from './quota.ts';
import { stripMetadata } from './strip/index.ts';

export interface SeedOptions {
  fetchFn?: typeof fetch;
  estimate?: () => Promise<StorageEstimateLike | null>;
  onProgress?: (done: number, total: number) => void;
}

export const sessionId = (month: number, index: number) => `s-${String(month).padStart(2, '0')}-${index + 1}`;

/** Empreinte de la liste des médias de séance du build (change si le photographe relivre). */
export function seedKey(data: EditionData): string {
  return `${data.edition}|${data.months.map((m) => `${m.month}:${m.cover}:${m.media.map((x) => `${x.src}#${x.sha256}`).join(',')}`).join(';')}`;
}

/** Message client (non technique) en cas d'échec du premier chargement ; détail technique en `cause`. */
export const SESSION_LOAD_FAILED =
  'Le chargement de votre calendrier n’a pas abouti. Fermez et rouvrez l’app ; si ça persiste, contactez votre photographe.';

async function fetchBlob(f: typeof fetch, url: string): Promise<Blob> {
  const res = await f(url, { cache: 'no-store', credentials: 'omit' });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.blob();
}

/** Résultat du chargement des médias de séance. */
export interface SeedResult {
  written: number;
  total: number;
  /** Non chargés car le mois était déjà plein (ajouts du client) : signalé, jamais bloquant. */
  skippedFull: number;
  /** Médias de séance relivrés au contenu différent, remplacés (non modifiés par le client). */
  updated: number;
}

/** Message client quand des visuels n'ont pas pu être ajoutés (mois complet), sinon null. */
export function skippedMessage(r: SeedResult): string | null {
  if (!r.skippedFull) return null;
  return r.skippedFull === 1
    ? '1 visuel de votre photographe n’a pas été ajouté car le mois est déjà complet (3 médias).'
    : `${r.skippedFull} visuels de votre photographe n’ont pas été ajoutés car le mois est déjà complet (3 médias).`;
}

function sessionSpaceMessage(n: number, need: number, appUsed: number, est: StorageEstimateLike | null, reason: string): string {
  const free = est?.quota != null ? est.quota - (est.usage ?? 0) : 0;
  if (reason === 'budget') {
    return `Les ${n} médias de votre calendrier demandent ${formatBytes(need, 'ceil')}, ce qui dépasserait le budget de ${formatBytes(APP_BUDGET)} de l'app (${formatBytes(appUsed, 'ceil')} déjà utilisés). Contactez votre photographe.`;
  }
  return (
    `Les ${n} médias de votre calendrier demandent ${formatBytes(need, 'ceil')} (plus une réserve de sécurité de ${formatBytes(SAFETY_MARGIN)}), ` +
    `mais il ne reste que ${browserAllowance(free)}. ` +
    'Libérez de l’espace sur le téléphone et vérifiez que Chrome n’efface pas les données des sites à la fermeture, puis rouvrez l’app.'
  );
}

export async function ensureSessionMedia(store: MediaStore, data: EditionData, opts: SeedOptions = {}): Promise<SeedResult> {
  try {
    return await seed(store, data, opts);
  } catch (e) {
    if (e instanceof QuotaError || e instanceof BudgetError) throw e; // déjà un message client avec consigne
    throw new MediaError('STORAGE', SESSION_LOAD_FAILED, { cause: e });
  }
}

async function seed(store: MediaStore, data: EditionData, opts: SeedOptions): Promise<SeedResult> {
  const key = seedKey(data);
  const total = data.months.reduce((n, m) => n + m.media.length, 0);
  if ((await store.getMeta<string>('seed')) === key) return { written: 0, total, skippedFull: 0, updated: 0 };
  const f = opts.fetchFn ?? fetch.bind(globalThis);
  const dismissed = await store.dismissedSession();

  const todo: Array<{ month: number; index: number; cover: boolean; m: EditionData['months'][number]['media'][number] }> = [];
  for (const entry of data.months) {
    for (const [index, m] of entry.media.entries()) {
      const id = sessionId(entry.month, index);
      if (dismissed.has(id)) continue; // retiré ou remplacé par le client : son choix est respecté
      const cur = await store.get(id);
      // Absent, ou présent mais relivré avec un contenu différent (et non modifié par le client).
      if (!cur || (cur.origin === 'seance' && cur.sourceSha !== m.sha256)) todo.push({ month: entry.month, index, cover: index === entry.cover, m });
    }
  }
  const need = todo.reduce((n, t) => n + t.m.bytes, 0);
  const appUsed = await store.usage();
  const est = await (opts.estimate ?? getEstimate)();
  const plan = planImport(need, appUsed, est);
  // Sans estimation possible, on tente quand même : IndexedDB refusera proprement si l'espace manque.
  if (!plan.ok && plan.reason !== 'no-estimate') {
    const msg = sessionSpaceMessage(todo.length, need, appUsed, est, plan.reason);
    throw plan.reason === 'budget' ? new BudgetError(msg) : new QuotaError(msg);
  }

  let done = total - todo.length;
  opts.onProgress?.(done, total);
  let written = 0;
  let skippedFull = 0;
  let updated = 0;
  for (const t of todo) {
    const s = await stripMetadata(await fetchBlob(f, t.m.src));
    if (s.kind !== t.m.type) throw new Error(`type ${s.kind} au lieu de ${t.m.type} (${t.m.src})`);
    const poster = t.m.poster ? (await stripMetadata(await fetchBlob(f, t.m.poster))).blob : null;
    const r = await store.putSession(
      t.month,
      sessionId(t.month, t.index),
      { kind: s.kind, mime: s.mime, blob: s.blob, poster, caption: t.m.caption, crop: t.m.crop, sourceSha: t.m.sha256 },
      t.cover,
    );
    if (r === 'written') written++;
    else if (r === 'updated') updated++;
    else if (r === 'full') skippedFull++;
    opts.onProgress?.(++done, total);
  }
  await store.setMeta('seed', key);
  return { written, total, skippedFull, updated };
}
