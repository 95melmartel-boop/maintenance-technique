/**
 * Quota et budget. Deux plafonds, tous deux vérifiés AVANT chaque import :
 * - budget de l'app : 20 Go maximum (c'est le téléphone du client) ;
 * - quota réel du navigateur : navigator.storage.estimate().
 */
import { BudgetError, QuotaError } from './errors.ts';

/** Budget maximal de l'app : 20 Go (décimal, comme l'affiche Android). */
export const APP_BUDGET = 20_000_000_000;
/** Marge laissée libre dans le quota navigateur (index, journaux IndexedDB). */
export const SAFETY_MARGIN = 64_000_000;

export interface StorageEstimateLike {
  usage?: number;
  quota?: number;
}

export interface ImportPlan {
  ok: boolean;
  /** Ce que le fichier va occuper. */
  fileBytes: number;
  /** Budget app restant après import (peut être négatif si refus). */
  budgetAfter: number;
  /** Quota navigateur restant après import (null si estimate() indisponible). */
  deviceAfter: number | null;
  appUsed: number;
  reason: 'ok' | 'budget' | 'quota' | 'no-estimate';
  message: string;
}

const NOTHING = "Aucun média n'a été modifié.";

type Rounding = 'round' | 'floor' | 'ceil';

/**
 * Octets → « 1,25 Go » (unités décimales, comme Android). 2 décimales en Go, 1 en Mo/ko.
 * `floor` pour un espace RESTANT (jamais surestimé : 20 Go − 87 ko s'affiche « 19,99 Go »),
 * `ceil` pour un espace NÉCESSAIRE.
 */
export function formatBytes(n: number, rounding: Rounding = 'round'): string {
  const sign = n < 0 ? '−' : '';
  const a = Math.abs(n);
  const r = (v: number, d: number) => {
    const k = 10 ** d;
    const f = rounding === 'floor' ? Math.floor : rounding === 'ceil' ? Math.ceil : Math.round;
    return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: d }).format(f(v * k) / k);
  };
  if (a >= 1e9) return `${sign}${r(a / 1e9, 2)} Go`;
  if (a >= 1e6) return `${sign}${r(a / 1e6, 1)} Mo`;
  if (a >= 1e3) return `${sign}${r(a / 1e3, 1)} ko`;
  return `${sign}${a} o`;
}

/** Formulation honnête : quota − usage est ce que le NAVIGATEUR autorise, pas l'espace libre du téléphone. */
export const browserAllowance = (n: number) => `${formatBytes(Math.max(0, n), 'floor')} autorisés par le navigateur (l’espace réel du téléphone peut être inférieur)`;

export async function getEstimate(): Promise<StorageEstimateLike | null> {
  try {
    return (await navigator.storage?.estimate?.()) ?? null;
  } catch {
    return null;
  }
}

/**
 * Calcule si un fichier de `fileBytes` peut être importé. Pur (testable).
 * `posterBytes` : part de `fileBytes` occupée par l'image d'aperçu d'une vidéo (annoncée à part).
 */
export function planImport(fileBytes: number, appUsed: number, est: StorageEstimateLike | null, posterBytes = 0): ImportPlan {
  const budgetAfter = APP_BUDGET - appUsed - fileBytes;
  const deviceFree = est && typeof est.quota === 'number' ? est.quota - (est.usage ?? 0) : null;
  const deviceAfter = deviceFree === null ? null : deviceFree - fileBytes;
  const base = { fileBytes, budgetAfter, deviceAfter, appUsed };
  if (budgetAfter < 0) {
    return {
      ...base,
      ok: false,
      reason: 'budget',
      message: `Import refusé : ce fichier (${formatBytes(fileBytes, 'ceil')}) dépasserait le budget de l'app (${formatBytes(APP_BUDGET)}, dont ${formatBytes(appUsed, 'ceil')} déjà utilisés). ${NOTHING}`,
    };
  }
  if (deviceFree === null) {
    return {
      ...base,
      ok: false,
      reason: 'no-estimate',
      message: `Import refusé : impossible de connaître l'espace que le navigateur autorise pour l'app. ${NOTHING}`,
    };
  }
  if (deviceAfter! < SAFETY_MARGIN) {
    return {
      ...base,
      ok: false,
      reason: 'quota',
      message: `Import refusé : il faut ${formatBytes(fileBytes, 'ceil')} pour le fichier + une réserve de sécurité de ${formatBytes(SAFETY_MARGIN)}, mais il ne reste que ${browserAllowance(deviceFree)}. ${NOTHING}`,
    };
  }
  return {
    ...base,
    ok: true,
    reason: 'ok',
    message: `Ce fichier va occuper ${formatBytes(fileBytes, 'ceil')}${posterBytes > 0 ? ` (dont ${formatBytes(posterBytes, 'ceil')} pour l’image d’aperçu de la vidéo)` : ''}. Après import, il restera ${formatBytes(budgetAfter, 'floor')} sur le budget de ${formatBytes(APP_BUDGET)} de l'app, et ${browserAllowance(deviceAfter!)}.`,
  };
}

export function planError(p: ImportPlan): Error {
  return p.reason === 'budget' ? new BudgetError(p.message) : new QuotaError(p.message);
}

export type PersistState = 'granted' | 'denied' | 'unsupported';

/**
 * Stockage persistant : demandé dès le premier lancement. Chrome Android ne montre pas de dialogue
 * (décision silencieuse selon l'installation / l'engagement) : tant qu'il n'est pas accordé, on
 * redemande à chaque lancement. Le premier résultat est mémorisé en base (meta 'persist-asked').
 */
export async function ensurePersist(
  meta: { getMeta<T>(k: string): Promise<T | undefined>; setMeta(k: string, v: unknown): Promise<void> },
): Promise<{ state: PersistState; asked: boolean }> {
  const s = navigator.storage;
  if (!s?.persist || !s.persisted) return { state: 'unsupported', asked: false };
  if (await s.persisted()) return { state: 'granted', asked: false };
  const first = !(await meta.getMeta('persist-asked'));
  const granted = await s.persist();
  if (first) await meta.setMeta('persist-asked', { at: Date.now(), granted });
  return { state: granted ? 'granted' : 'denied', asked: true };
}
