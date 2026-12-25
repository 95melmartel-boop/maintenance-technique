/** Accès aux fonds floutés : lecture en base, calcul une seule fois si absent ou périmé, décodage avant usage. */
import type { BlurRecord, MediaRecord, MediaStore } from '../media/db.ts';
import { BLUR_MIME, blurSource, computeBlur } from './compute.ts';

export function coverOf(list: MediaRecord[]): MediaRecord | undefined {
  return list.find((r) => r.cover) ?? list[0];
}

/** Mois dont la grille est derrière lequel s'affiche le flou de `month` : le précédent, en boucle. */
export const nextMonth = (m: number) => (m % 12) + 1;
export const prevMonth = (m: number) => ((m + 10) % 12) + 1;

export class BlurService {
  private inflight = new Map<string, Promise<BlurRecord | null>>();
  constructor(
    private readonly store: MediaStore,
    /** Rapport largeur/hauteur de la zone média de l'écran. */
    public aspect: number,
  ) {}

  /** Flou stocké de la couverture du mois `month` (calculé et stocké s'il manque). null si le mois est vide. */
  async ensure(month: number): Promise<BlurRecord | null> {
    const cover = coverOf(await this.store.listMonth(month));
    if (!cover) return null;
    const key = `${month}:${cover.id}:${this.aspect.toFixed(3)}`;
    let p = this.inflight.get(key);
    if (!p) {
      p = (async () => {
        const have = await this.store.getBlur(month, cover.id, this.aspect);
        if (have) return have;
        const blob = await computeBlur(await blurSource(cover), this.aspect, month);
        const rec: BlurRecord = { month, srcId: cover.id, aspect: this.aspect, blob, mime: BLUR_MIME };
        await this.store.putBlur(rec); // refusé silencieusement si la couverture a changé entre-temps
        return rec;
      })().finally(() => this.inflight.delete(key));
      this.inflight.set(key, p);
    }
    return p;
  }

  /** Calcule tous les flous manquants (pendant le chargement initial). */
  async ensureAll(onProgress?: (done: number, total: number) => void): Promise<void> {
    for (let m = 1; m <= 12; m++) {
      await this.ensure(m);
      onProgress?.(m, 12);
    }
  }
}
