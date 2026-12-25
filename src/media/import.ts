/**
 * Import d'un fichier du client. Jamais d'arrayBuffer()/text() sur le fichier : seules de petites
 * tranches sont lues (strip/), et le Blob stocké est recomposé à partir de tranches du fichier.
 *
 * prepareClientImport (rien n'est écrit) : plafond du mois (ou média à remplacer) → format + structure
 * (retrait des métadonnées « à blanc ») → photo décodable (createImageBitmap, sans réencodage) / vidéo :
 * extraction du poster (prouve que le téléphone la décode) → estimation (budget 20 Go + quota, poster inclus).
 * Un fichier refusé l'est AVANT l'annonce et le bouton « Importer ».
 * commitClientImport : re-vérifie l'espace juste avant d'écrire, puis écriture transactionnelle.
 * Toute erreur → rien d'écrit, base intacte.
 */
import type { MediaRecord, MediaStore } from './db.ts';
import { CANCELLED, MAX_PER_MONTH } from './db.ts';
import { MediaError, MonthFullError, UnsupportedFormatError } from './errors.ts';
import { extractPoster } from './poster.ts';
import { getEstimate, planError, planImport, type ImportPlan, type StorageEstimateLike } from './quota.ts';
import { stripMetadata, type StripResult } from './strip/index.ts';

export const NOTHING_CHANGED = "Aucun média n'a été modifié.";

export interface ImportOptions {
  estimate?: () => Promise<StorageEstimateLike | null>;
  caption?: string;
  /**
   * Vérifie qu'une photo se décode. Par défaut : createImageBitmap (navigateur) ; sans cette API
   * (tests Node), pas de vérification. Doit rejeter si l'image est indécodable.
   */
  decode?: ((b: Blob) => Promise<void>) | null;
  /**
   * Extrait le poster d'une vidéo. Par défaut : extractPoster (navigateur) ; sans DOM (tests Node),
   * pas de poster. Doit rejeter si la vidéo est indécodable sur ce téléphone.
   */
  poster?: ((b: Blob) => Promise<Blob>) | null;
  /** Remplacer ce média (même mois) au lieu d'ajouter : utilisé quand le mois est plein (3/3). */
  replaceId?: string | null;
}

export interface PreparedImport {
  plan: ImportPlan;
  stripped: StripResult;
  month: number;
  poster: Blob | null;
  /** Média qui sera écrasé (remplacement), avec sa position pour l'annoncer. */
  replace: { id: string; index: number; count: number; size: number } | null;
}

export const VIDEO_UNREADABLE =
  'Ce téléphone ne parvient pas à lire cette vidéo (format ou fichier endommagé) : elle ne pourrait pas être affichée. Exportez-la en MP4 (H.264 ou H.265, 4:2:0) puis réessayez.';

declare const __CB_TEST__: boolean;

export function defaultPoster(): ((b: Blob) => Promise<Blob>) | null {
  // Crochet de test : le bloc n'existe QUE dans un build de test (CB_TEST=1, constante __CB_TEST__ vraie) ;
  // dans un build de production la constante vaut false et le bloc est supprimé du bundle.
  if (typeof __CB_TEST__ !== 'undefined' && __CB_TEST__) {
    const o = (globalThis as { __cbPosterOverride?: (b: Blob) => Promise<Blob> }).__cbPosterOverride;
    if (typeof o === 'function') return o;
  }
  return typeof document === 'undefined' ? null : extractPoster;
}

export async function defaultDecode(b: Blob): Promise<void> {
  if (typeof createImageBitmap !== 'function') return;
  const bm = await createImageBitmap(b);
  bm.close();
}

/** Vérifications préalables, sans rien écrire : à afficher au client avant confirmation. */
export async function prepareClientImport(store: MediaStore, file: Blob, month: number, opts: ImportOptions = {}): Promise<PreparedImport> {
  const existing = await store.listMonth(month);
  let replace: PreparedImport['replace'] = null;
  if (opts.replaceId) {
    const index = existing.findIndex((r) => r.id === opts.replaceId);
    if (index < 0) throw new MediaError('NOT_FOUND', 'Le média à remplacer est introuvable.');
    replace = { id: opts.replaceId, index, count: existing.length, size: existing[index].size };
  } else if (existing.length >= MAX_PER_MONTH) {
    throw new MonthFullError(month, MAX_PER_MONTH);
  }
  const stripped = await stripMetadata(file); // structure validée ici : un fichier corrompu est refusé avant l'annonce
  if (stripped.kind === 'photo') {
    const decode = opts.decode === undefined ? defaultDecode : opts.decode;
    if (decode) {
      try {
        await decode(stripped.blob);
      } catch {
        throw new UnsupportedFormatError("Cette photo ne peut pas être affichée par ce téléphone (format ou fichier endommagé). Exportez-la en JPEG ou AVIF puis réessayez.");
      }
    }
  }
  let poster: Blob | null = null;
  if (stripped.kind === 'video') {
    const make = opts.poster === undefined ? defaultPoster() : opts.poster;
    if (make) {
      try {
        poster = await make(stripped.blob);
      } catch (e) {
        throw new UnsupportedFormatError(VIDEO_UNREADABLE, { cause: e });
      }
    }
  }
  const p: PreparedImport = { plan: undefined as unknown as ImportPlan, stripped, month, poster, replace };
  p.plan = await planFor(store, p, opts);
  return p;
}

/** Espace : vidéo + poster ; en remplacement, le budget compte la place libérée par l'ancien média. */
async function planFor(store: MediaStore, p: PreparedImport, opts: ImportOptions): Promise<ImportPlan> {
  const posterBytes = p.poster?.size ?? 0;
  const used = (await store.usage()) - (p.replace?.size ?? 0);
  const plan = planImport(p.stripped.blob.size + posterBytes, used, await (opts.estimate ?? getEstimate)(), posterBytes);
  if (plan.ok && p.replace) {
    plan.message = `${plan.message} Il remplacera le média ${p.replace.index + 1} / ${p.replace.count}, qui sera effacé de ce téléphone.`;
  }
  return plan;
}

/** Écriture effective d'un import préparé (re-vérifie l'espace juste avant). */
export async function commitClientImport(store: MediaStore, p: PreparedImport, opts: ImportOptions = {}): Promise<MediaRecord> {
  const plan = await planFor(store, p, opts);
  if (!plan.ok) throw planError(plan);
  const s = p.stripped;
  const m = { origin: 'client' as const, kind: s.kind, mime: s.mime, blob: s.blob, poster: p.poster, caption: opts.caption ?? '' };
  return p.replace ? store.replace(p.replace.id, m) : store.add(p.month, m);
}

export async function importClientFile(store: MediaStore, file: Blob, month: number, opts: ImportOptions = {}): Promise<MediaRecord> {
  const p = await prepareClientImport(store, file, month, opts);
  if (!p.plan.ok) throw planError(p.plan);
  return commitClientImport(store, p, opts);
}

/** Message de refus pour le client : français non technique, toujours terminé par « Aucun média n'a été modifié. ». */
export function refusalMessage(e: unknown): string {
  let m: string;
  if (e instanceof MediaError) {
    switch (e.code) {
      case 'MALFORMED':
        m = 'Ce fichier semble endommagé ou incomplet : il ne peut pas être importé.';
        break;
      case 'STORAGE':
        m = `L'enregistrement sur le téléphone a échoué. ${CANCELLED}`;
        break;
      case 'NOT_FOUND':
        m = 'Ce média est introuvable.';
        break;
      default:
        m = e.message;
    }
  } else {
    m = "L'import n'a pas pu aboutir.";
  }
  m = m.trim();
  // Une seule formule de fin, jamais répétée.
  return /aucun média n'a été modifié\.$/i.test(m) ? m : `${m} ${NOTHING_CHANGED}`;
}
