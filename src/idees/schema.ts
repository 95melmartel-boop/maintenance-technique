/** Contenus des idées (tranche 9, 2e partie) : 36 questions, décors d'histoire, modèles de compte à rebours. Module pur, validé au build. */
const FILES = ['questions-36', 'decors-histoire', 'modeles-compte-a-rebours'] as const;
const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*-\d{3}$/;
/** Rien d'explicite dans ces contenus (ils peuvent s'afficher ou partir par fichier) : mots crus interdits. */
const CRU = /\b(bite|chatte|baiser fort|sodom|porn|salope|pute)\b/i;

export function validateIdeesAll(files: Record<string, unknown>): string[] {
  const errs: string[] = [];
  const e = (m: string) => errs.length < 30 && errs.push(m);
  for (const n of FILES) if (!(n in files)) e(`${n}.json : fichier manquant`);
  const ids = new Set<string>();
  for (const [name, raw] of Object.entries(files)) {
    if (!(FILES as readonly string[]).includes(name)) { e(`${name}.json : fichier inconnu`); continue; }
    const o = raw as { meta?: unknown; items?: unknown } | null;
    if (!o || typeof o.meta !== 'object' || !Array.isArray(o.items)) { e(`${name}.json : format attendu { meta, items }`); continue; }
    const seen = new Set<string>();
    for (const [i, it] of (o.items as Array<Record<string, unknown>>).entries()) {
      const at = `${name}.json #${i + 1}`;
      if (typeof it?.id !== 'string' || !ID_RE.test(it.id)) e(`${at} : id invalide`);
      else if (ids.has(it.id)) e(`${at} : id en double`);
      else ids.add(it.id);
      if (name === 'modeles-compte-a-rebours') {
        if (typeof it.titre !== 'string' || !Array.isArray(it.cases) || it.cases.length < 3 || it.cases.length > 31 || it.cases.some((c) => typeof c !== 'string' || !c.trim() || c.length > 200)) e(`${at} : titre et 3 à 31 cases attendus`);
        else if (CRU.test(JSON.stringify(it))) e(`${at} : contenu trop cru`);
        continue;
      }
      if (typeof it.texte !== 'string' || !it.texte.trim() || it.texte.length > 220) { e(`${at} : texte invalide`); continue; }
      if (seen.has(it.texte)) e(`${at} : texte en double`);
      seen.add(it.texte);
      if (CRU.test(it.texte)) e(`${at} : contenu trop cru`);
      if (name === 'questions-36' && (![1, 2, 3].includes(it.serie as number) || ![1, 2].includes(it.niveau as number))) e(`${at} : série 1-3 et niveau 1-2 attendus`);
    }
    const n = (o.items as unknown[]).length;
    if (name === 'questions-36') {
      if (n !== 36) e(`${name}.json : exactement 36 questions attendues (${n})`);
      for (const s of [1, 2, 3]) if ((o.items as Array<{ serie?: number }>).filter((x) => x.serie === s).length !== 12) e(`${name}.json : série ${s} : 12 questions attendues`);
    }
    if (name === 'decors-histoire' && n < 6) e(`${name}.json : au moins 6 décors`);
    if (name === 'modeles-compte-a-rebours' && n < 2) e(`${name}.json : au moins 2 modèles`);
  }
  return errs;
}
