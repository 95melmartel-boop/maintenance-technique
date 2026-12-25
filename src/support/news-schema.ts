/** Format et validation du journal « Nouveautés » (module pur : build, app, tests). */
export interface NewsItem {
  version: string;
  titre: string;
  points: string[];
}

/** Erreurs du fichier (vide = valide). Module pur : utilisé par le build, l'app et les tests. */
export function validateNews(raw: unknown): string[] {
  const o = raw as { items?: unknown } | null;
  if (typeof o !== 'object' || o === null || !Array.isArray(o.items) || o.items.length === 0) return ['nouveautes.json : format attendu { meta, items: [...] } avec au moins une entrée'];
  const errs: string[] = [];
  const seen = new Set<string>();
  for (const [i, x] of (o.items as Array<Record<string, unknown>>).entries()) {
    const at = `nouveautes.json #${i + 1}`;
    if (typeof x !== 'object' || x === null) { errs.push(`${at} : élément invalide`); continue; }
    if (typeof x.version !== 'string' || !/^\d{1,3}\.\d{1,3}(\.\d{1,3})?$/.test(x.version)) errs.push(`${at} : version « 1.2 » attendue`);
    else if (seen.has(x.version)) errs.push(`${at} : version en double (${x.version})`);
    else seen.add(x.version);
    if (typeof x.titre !== 'string' || !x.titre.trim() || x.titre.length > 120) errs.push(`${at} : titre 1 à 120 caractères`);
    if (!Array.isArray(x.points) || x.points.length === 0 || x.points.length > 12 || x.points.some((p) => typeof p !== 'string' || !p.trim() || p.length > 400)) errs.push(`${at} : 1 à 12 points de 400 caractères au plus`);
  }
  return errs;
}
