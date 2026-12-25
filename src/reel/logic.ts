/**
 * Logique pure de la roulette (testée par vitest, sans DOM) : plafond, remplacement, couverture, ordre.
 */
import { MAX_PER_MONTH } from '../media/db.ts';

export interface ReelItem {
  id: string;
  order: number;
  cover: boolean;
}

/** Ce que fait le bouton d'ajout : ajouter tant qu'il reste de la place, sinon remplacer (jamais d'échec silencieux). */
export type AddMode = { mode: 'add'; label: string } | { mode: 'replace'; label: string };

export function addMode(count: number, max = MAX_PER_MONTH): AddMode {
  return count >= max ? { mode: 'replace', label: 'Remplacer' } : { mode: 'add', label: 'Ajouter' };
}

/** Compteur « 2 / 3 » (positions comptées à partir de 1). Vide si aucun média. */
export function counterText(index: number, count: number): string {
  if (count <= 0) return '';
  return `${clampIndex(index, count) + 1} / ${count}`;
}

export function clampIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(count - 1, Math.max(0, Math.round(index)));
}

/** Position de la couverture (par défaut : le premier). */
export function coverIndex(items: readonly ReelItem[]): number {
  const i = items.findIndex((r) => r.cover);
  return i < 0 ? 0 : i;
}

/** Index du média sur lequel la roulette s'ouvre : le média demandé s'il existe, sinon la couverture. */
export function startIndex(items: readonly ReelItem[], focusId?: string | null): number {
  if (focusId) {
    const i = items.findIndex((r) => r.id === focusId);
    if (i >= 0) return i;
  }
  return coverIndex(items);
}

/** Index de la diapositive alignée, d'après la position de défilement (snap). */
export function indexFromScroll(scrollLeft: number, slideWidth: number, count: number): number {
  if (slideWidth <= 0) return 0;
  return clampIndex(scrollLeft / slideWidth, count);
}

/** Ordre résultant d'un déplacement (échange avec le voisin) ; identique aux extrémités. */
export function moved<T extends ReelItem>(items: readonly T[], id: string, delta: -1 | 1): T[] {
  const list = [...items].sort((a, b) => a.order - b.order);
  const i = list.findIndex((r) => r.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= list.length) return list;
  [list[i], list[j]] = [list[j], list[i]];
  return list.map((r, k) => ({ ...r, order: k }));
}

/** Libellé d'un média dans le sélecteur « lequel sera écrasé ». */
export function slotLabel(index: number, count: number, cover: boolean): string {
  return `${index + 1} / ${count}${cover ? ' · couverture' : ''}`;
}
