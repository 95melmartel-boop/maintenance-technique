import type { BlurService } from '../blur/service.ts';
import { nextMonth } from '../blur/service.ts';

interface Entry {
  srcId: string;
  url: string;
  decoded: Promise<boolean>;
}

/** Fonds floutés prêts à l'emploi : lus (ou calculés une fois) en base, URL blob: + image décodée d'avance. */
export class BlurCache {
  private map = new Map<number, Entry>();
  constructor(private readonly svc: BlurService) {}

  /** Fond flou de la couverture du mois `month` ; null si le mois est vide. Résolu seulement quand l'image est décodée. */
  async get(month: number): Promise<{ url: string } | null> {
    const rec = await this.svc.ensure(month);
    if (!rec) return null;
    let e = this.map.get(month);
    if (e && e.srcId !== rec.srcId) {
      URL.revokeObjectURL(e.url); // la couverture source a changé : dérivé périmé
      e = undefined;
    }
    if (!e) {
      const url = URL.createObjectURL(rec.blob);
      const img = new Image();
      img.decoding = 'sync';
      img.src = url;
      e = { srcId: rec.srcId, url, decoded: img.decode().then(() => true, () => false) };
      this.map.set(month, e);
    }
    return (await e.decoded) ? { url: e.url } : null;
  }

  /** Fonds utiles autour de l'écran `s` : celui de s−1 (flou de s), s (flou de s+1), s+1 (flou de s+2). */
  retainAround(s: number): void {
    const keep = new Set([s, nextMonth(s), nextMonth(nextMonth(s))]);
    for (const [m, e] of this.map) {
      if (!keep.has(m)) {
        URL.revokeObjectURL(e.url);
        this.map.delete(m);
      }
    }
  }

  months(): number[] {
    return [...this.map.keys()].sort((a, b) => a - b);
  }
}
