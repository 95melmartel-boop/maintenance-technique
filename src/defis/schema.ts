/**
 * Contenus des défis complices (tranche 9) : format et validation. Module pur (build, app, tests).
 * Règles : paires de missions (une pour monsieur, une pour madame), niveaux 1/2/3, tags du vocabulaire fermé, aucun doublon,
 * AUCUN champ de consentement par carte (le seul accord est le réglage unique « Défis photo et vidéo intimes »), défis
 * photo/vidéo uniquement « sur soi » (jamais le partenaire à son insu), à la maison, rien de sexuel ni de dénudé en extérieur.
 */
import { EXTERIEUR_INTERDIT, TAGS } from '../jeux/schema.ts';

export type Level = 1 | 2 | 3;
export interface Pair {
  id: string;
  niveau: Level;
  theme: string;
  mission_monsieur: string;
  mission_madame: string;
  revelation: string;
  moment: string;
  duree_prevue: string;
  tags: string[];
  indice_neutre_monsieur: string;
  indice_neutre_madame: string;
  /** Défis photo/vidéo seulement. */
  media?: 'photo' | 'video';
  sur?: 'soi';
  qui_capture?: 'madame' | 'monsieur';
  [k: string]: unknown;
}

export const DEFIS_FILES = ['complices-1-2', 'complices-3', 'media'] as const;
const FILE_LEVELS: Record<string, number[]> = { 'complices-1-2': [1, 2], 'complices-3': [3], media: [2, 3] };
const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*-\d{3}$/;
const MOMENTS = ['soiree', 'journee', 'week-end', 'nuit'];
const TEXT_FIELDS = ['mission_monsieur', 'mission_madame', 'revelation', 'indice_neutre_monsieur', 'indice_neutre_madame', 'theme', 'duree_prevue'] as const;
/** Mots qui laisseraient entendre une capture à l'insu, un tiers ou un lieu public dans un défi photo/vidéo. */
const MEDIA_INTERDIT = /à (son|ton|l['’]) ?insu\b|sans (qu['’]il|qu['’]elle|le) (le )?sache|en cachette|espionn|cam[ée]ra cach|\b(ami|amie|amis|voisin|voisine|coll[èe]gue|inconnu|inconnue)s?\b|restaurant|terrasse|en public|dans la rue|au parc|\bplage\b/i;

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

export function validateDefisFile(name: string, raw: unknown): string[] {
  if (!(DEFIS_FILES as readonly string[]).includes(name)) return [`${name}.json : fichier inconnu`];
  const o = raw as { meta?: unknown; items?: unknown } | null;
  if (typeof o !== 'object' || o === null || typeof o.meta !== 'object' || !Array.isArray(o.items)) return [`${name}.json : format attendu { meta, items: [...] }`];
  const errs: string[] = [];
  const e = (m: string) => errs.length < 30 && errs.push(`${name}.json : ${m}`);
  const seen = new Set<string>();
  const texts = new Map<string, string>();
  for (const [i, it] of (o.items as Array<Record<string, unknown>>).entries()) {
    const at = `#${i + 1}${typeof it?.id === 'string' ? ` (${it.id})` : ''}`;
    if (typeof it !== 'object' || it === null) { e(`${at} : élément invalide`); continue; }
    if (typeof it.id !== 'string' || !ID_RE.test(it.id)) e(`${at} : id invalide`);
    else if (seen.has(it.id)) e(`${at} : id en double`);
    else seen.add(it.id);
    if (!FILE_LEVELS[name].includes(it.niveau as number)) e(`${at} : niveau ${String(it.niveau)} hors fichier (${FILE_LEVELS[name].join('/')} attendu)`);
    for (const f of TEXT_FIELDS) if (typeof it[f] !== 'string' || !(it[f] as string).trim()) e(`${at} : champ « ${f} » manquant`);
    for (const f of ['mission_monsieur', 'mission_madame'] as const) {
      const t = it[f];
      if (typeof t !== 'string') continue;
      if (t.length > 220) e(`${at} : ${f} trop longue`);
      const k = norm(t);
      if (texts.has(k)) e(`${at} : ${f} en double de ${texts.get(k)}`);
      else texts.set(k, String(it.id));
    }
    if (typeof it.moment !== 'string' || !MOMENTS.includes(it.moment)) e(`${at} : moment invalide`);
    if (!Array.isArray(it.tags) || it.tags.length > 3 || it.tags.some((t) => !(TAGS as readonly string[]).includes(t as string))) e(`${at} : tags invalides`);
    for (const key of Object.keys(it)) if (/consent/i.test(key)) e(`${at} : champ « ${key} » interdit (pas de consentement par carte)`);
    const all = [it.mission_monsieur, it.mission_madame, it.revelation, it.indice_neutre_monsieur, it.indice_neutre_madame].join(' ');
    if (Array.isArray(it.tags) && it.tags.includes('exterieur') && EXTERIEUR_INTERDIT.test(all)) e(`${at} : extérieur : rien de sexuel ni de dénudé en public`);
    if (it.niveau === 3 && Array.isArray(it.tags) && it.tags.includes('exterieur')) e(`${at} : niveau 3 jamais en extérieur`);
    const isMedia = name === 'media';
    if (isMedia) {
      if (it.media !== 'photo' && it.media !== 'video') e(`${at} : media : photo | video attendu`);
      if (it.sur !== 'soi') e(`${at} : sur : « soi » attendu (jamais le partenaire)`);
      if (it.qui_capture !== 'madame' && it.qui_capture !== 'monsieur') e(`${at} : qui_capture invalide`);
      if (Array.isArray(it.tags) && it.tags.includes('exterieur')) e(`${at} : défi média jamais en extérieur`);
      if (MEDIA_INTERDIT.test(all)) e(`${at} : défi média : ni tiers, ni lieu public, ni capture à l'insu`);
    } else if ('media' in it || 'qui_capture' in it) e(`${at} : champs média réservés au fichier media`);
  }
  return errs;
}

/** Valide l'ensemble : trois fichiers présents, ids uniques entre fichiers, au moins 80 paires par niveau (hors média). */
export function validateDefisAll(files: Record<string, unknown>): string[] {
  const errs: string[] = [];
  for (const n of DEFIS_FILES) if (!(n in files)) errs.push(`${n}.json : fichier manquant`);
  const ids = new Map<string, string>();
  const perLevel: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
  for (const [name, raw] of Object.entries(files)) {
    errs.push(...validateDefisFile(name, raw));
    const items = (raw as { items?: Array<{ id?: unknown; niveau?: unknown }> } | null)?.items;
    if (!Array.isArray(items)) continue;
    for (const it of items) {
      if (typeof it?.id === 'string') {
        const p = ids.get(it.id);
        if (p && p !== name) errs.push(`${name}.json : id « ${it.id} » déjà utilisé dans ${p}.json`);
        ids.set(it.id, name);
      }
      if (name !== 'media' && typeof it?.niveau === 'number' && perLevel[it.niveau] !== undefined) perLevel[it.niveau]++;
    }
  }
  for (const n of [1, 2, 3]) if (perLevel[n] < 80) errs.push(`niveau ${n} : ${perLevel[n]} paire(s), 80 attendues`);
  return errs;
}
