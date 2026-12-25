import { startOf, type Item, type RdvItem } from './model.ts';

/** Prochain rendez-vous (non supprimé, pas encore commencé). */
export function nextRdv(items: Item[], now: number): RdvItem | null {
  let best: RdvItem | null = null;
  let bt = Infinity;
  for (const i of items) {
    if (i.kind !== 'rdv' || i.deleted) continue;
    const t = startOf(i.d);
    if (Number.isFinite(t) && t >= now && t < bt) {
      best = i;
      bt = t;
    }
  }
  return best;
}

export function countdown(start: number, now: number): string {
  const m = Math.max(0, Math.floor((start - now) / 60_000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  if (d >= 1) return `dans ${d} j ${h} h`;
  if (h >= 1) return `dans ${h} h ${String(m % 60).padStart(2, '0')} min`;
  return m >= 1 ? `dans ${m} min` : 'c’est maintenant';
}

/** Texte de la couverture : TITRE PUBLIC seulement (jamais le titre secret, le lieu ni la catégorie). */
export function coverLine(items: Item[], now: number): string | null {
  const n = nextRdv(items, now);
  return n ? `${n.d.publicTitle || 'RDV'} · ${countdown(startOf(n.d), now)}` : null;
}
