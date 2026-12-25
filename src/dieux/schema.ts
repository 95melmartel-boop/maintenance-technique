/** Format et validation des « dieux guides » (content/dieux.json). Module pur : build, app, tests. */

/** Tous les jeux de Notre coin > Jeux : chacun a exactement un dieu guide. */
export const GAME_IDS = [
  'qoa', 'jamais', 'preferes', 'qui-de-nous', 'quiz', 'sellette', 'cinq-secondes', 'vingt-questions', 'roles',
  'lit', 'exterieur', 'des', 'jouets', 'roue', 'bons', 'soir', 'jour', 'lettres', 'signaux', 'avent', 'defi', 'gouts', 'sl',
] as const;
export type GameId = (typeof GAME_IDS)[number];

/** Emblèmes dessinés dans l'app (SVG inline, originaux, stylisés) : le JSON choisit, il ne contient jamais d'image. */
export const EMBLEMES = ['fleche', 'coquille', 'rose', 'disque', 'collier', 'papillon'] as const;
export type Embleme = (typeof EMBLEMES)[number];

export interface Dieu {
  id: string;
  nom: string;
  domaine: string;
  embleme: Embleme;
  jeux: GameId[];
  phrases: string[];
}

/** Vocabulaire cru interdit dans ces phrases d'ambiance (visibles dans tous les jeux, y compris les plus tendres). */
export const CRU = /\b(bite|queue|chatte|salope|pute|foutre|sucer|branler|cul|nichons?|sperme|orgasme)\b/i;

/** Erreurs du fichier (vide = valide). */
export function validateDieux(raw: unknown): string[] {
  const o = raw as { items?: unknown } | null;
  if (typeof o !== 'object' || o === null || !Array.isArray(o.items)) return ['dieux.json : format attendu { meta, items: [...] }'];
  const errs: string[] = [];
  const ids = new Set<string>();
  const games = new Map<string, string>();
  const items = o.items as Array<Record<string, unknown>>;
  if (items.length < 5 || items.length > 12) errs.push('dieux.json : 5 à 12 dieux attendus');
  for (const [i, x] of items.entries()) {
    const at = `dieux.json #${i + 1}`;
    if (typeof x !== 'object' || x === null) { errs.push(`${at} : élément invalide`); continue; }
    if (typeof x.id !== 'string' || !/^[a-z][a-z-]{1,20}$/.test(x.id)) errs.push(`${at} : id en minuscules (a-z et tiret)`);
    else if (ids.has(x.id)) errs.push(`${at} : id en double (${x.id})`);
    else ids.add(x.id);
    if (typeof x.nom !== 'string' || !x.nom.trim() || x.nom.length > 24) errs.push(`${at} : nom de 1 à 24 caractères`);
    if (typeof x.domaine !== 'string' || !x.domaine.trim() || x.domaine.length > 80) errs.push(`${at} : domaine de 1 à 80 caractères`);
    if (typeof x.embleme !== 'string' || !(EMBLEMES as readonly string[]).includes(x.embleme)) errs.push(`${at} : emblème inconnu (${EMBLEMES.join(', ')})`);
    if (!Array.isArray(x.jeux) || x.jeux.length === 0) errs.push(`${at} : au moins un jeu`);
    else for (const g of x.jeux) {
      if (typeof g !== 'string' || !(GAME_IDS as readonly string[]).includes(g)) errs.push(`${at} : jeu inconnu (${String(g)})`);
      else if (games.has(g)) errs.push(`${at} : le jeu « ${g} » a déjà un dieu (${games.get(g)})`);
      else games.set(g, String(x.id));
    }
    if (!Array.isArray(x.phrases) || x.phrases.length < 3 || x.phrases.length > 12) errs.push(`${at} : 3 à 12 phrases`);
    else for (const p of x.phrases) {
      if (typeof p !== 'string' || p.trim().length < 10 || p.length > 140) errs.push(`${at} : chaque phrase fait 10 à 140 caractères`);
      else if (CRU.test(p)) errs.push(`${at} : vocabulaire trop cru pour une phrase d’ambiance (« ${p.slice(0, 30)}… »)`);
    }
  }
  for (const g of GAME_IDS) if (!games.has(g)) errs.push(`dieux.json : le jeu « ${g} » n’a aucun dieu guide`);
  return errs;
}
