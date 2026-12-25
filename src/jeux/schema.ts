/**
 * Contenus des jeux (tranche 8) : formats, vocabulaire et validation.
 * Module pur (aucune dépendance Node ni navigateur) : utilisé par le build (échec si invalide), par l'app et par les tests.
 * Règles (voir content/jeux et §2 quinquies) : tags du vocabulaire fermé (3 max), aucun doublon (id, texte), aucun champ
 * de consentement par carte, « hot » seulement au niveau 3, extérieur sans rien de sexuel ni de dénudé.
 */

export const TAGS = [
  'massage', 'sensoriel', 'jeu-de-role', 'exterieur', 'cuisine', 'boisson', 'musique', 'danse', 'bain', 'tenue', 'photo', 'video', 'surprise',
  'mots-doux', 'souvenirs', 'voyage', 'humour', 'regard', 'toucher', 'ecriture', 'defi', 'lit', 'soiree', 'cadeau',
] as const;
export const AMBIANCES = ['romantique', 'love', 'coquine', 'hot'] as const;
export type Ambiance = (typeof AMBIANCES)[number];
/** Niveau de piment réglable (1 à 3) ; le niveau 4 « Sans limite » n'est jamais un réglage de piment : voir `sansLimite` (activation personnelle). */
export type Piment = 1 | 2 | 3;
export type Level = Piment | 4;

export interface Card {
  id: string;
  texte: string;
  niveau: Level;
  tags: string[];
  [k: string]: unknown;
}
export interface Deck {
  meta: Record<string, unknown>;
  items: Card[];
}

interface Spec {
  /** Nombre minimal de cartes (ou exact si `exact`). */
  min: number;
  exact?: boolean;
  /** Nombre minimal par niveau (≥ 60 cartes du jour par niveau). */
  perLevel?: number;
  /** Chaque carte porte une ambiance parmi AMBIANCES. */
  ambiance?: boolean;
  /** Champs obligatoires et leur forme. */
  fields?: Record<string, 'string' | 'number' | 'array'>;
  /** Contrôles supplémentaires par carte. */
  check?: (c: Card) => string | null;
}

const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*-\d{3}$/;

/** Mots interdits dans les jeux d'extérieur : rien de sexuel ni de dénudé dans un lieu public. */
export const EXTERIEUR_INTERDIT =
  /strip|d[ée]shabill|d[ée]nud|\bnu(e|s|es)?\b|nudit|lingerie|culotte|sous-v[êe]tement|sexe|sexuel|sexy|orgasm|jouir|plaisir charnel|fesse|\bseins?\b|poitrine|exhib|caress|ligot|attach|menott|bandeau|yeux band/i;

/** Danger ou atteinte à l'autre, valable partout : sommeil ou inconscience, conduite, étranglement, privation d'air, tiers, enregistrement, insultes. */
export const SANS_LIMITE_DANGER =
  /sommeil|endormi|dormi|dors\b|inconscient|conduis|conduit|conducteur|au volant|en roulant|étrangl|etrangl|asphyx|priv\w* d['’]air|tiers|film|vid[ée]o|photo|enregistr|supplie|insult/i;
/** Lieux publics ou où d'autres pourraient voir ou surprendre (art. 222-32 du Code pénal) : interdits dans toute action. */
export const LIEU_PUBLIC =
  /public|plage|parking|ascenseur|toilettes|restaurant|cin[ée]ma|\brue\b|parc\b|for[êe]t|\btrains?\b|m[ée]tro|\bbus\b|avion|piscine|h[ôo]pital|\bbar\b|bo[îi]te de nuit|\bclub\b|dehors|fen[êe]tre ouverte|vestiaire|cabine d|ext[ée]rieur|au bureau de|ascenseur|voisin/i;
/** Fichier principal : mêmes interdits, plus tout ce qui est extérieur ou en véhicule. */
export const SANS_LIMITE_INTERDIT = new RegExp(`${SANS_LIMITE_DANGER.source}|${LIEU_PUBLIC.source}|voiture|terrasse|balcon`, 'i');
/** Cartes d'attache ou de bandeau : le « mot d'arrêt » doit être rappelé dans le texte. */
const ATTACHE = /attach|noue|nouer|ligot|menott|bande les yeux|bandeau|foulard|[ée]charpe/i;
/** Base commune aux deux fichiers du niveau 4. */
const slBase = (c: Card): string | null => {
  if (c.niveau !== 4) return 'niveau 4 attendu';
  if (c.ambiance !== 'sans-limite') return 'ambiance « sans-limite » attendue';
  if (c.type !== 'question' && c.type !== 'action') return 'type attendu : question | action';
  if (c.lieu_prive !== true) return 'lieu_prive : true attendu';
  if ('a_la_maison' in c) return 'champ a_la_maison remplacé par lieu_prive';
  if (ATTACHE.test(c.texte) && !/mot d['’]arr[êe]t/i.test(c.texte)) return 'attache ou bandeau : rappeler le « mot d’arrêt »';
  return null;
};
/** Fichiers du niveau 4 (seuls autorisés à contenir des cartes de niveau 4). */
export const NIVEAU4_FILES = ['qoa-sans-limite', 'qoa-lieux-audacieux'];

const text = (n: number, c: Card) => (c.texte.length <= n ? null : `texte trop long (${c.texte.length} > ${n})`);

export const SPECS: Record<string, Spec> = {
  'qoa-romantique-love': {
    min: 200, ambiance: true,
    fields: { type: 'string' },
    check: (c) => (c.type !== 'question' && c.type !== 'action' ? 'type attendu : question | action' : c.ambiance !== 'romantique' && c.ambiance !== 'love' ? 'ambiance romantique | love attendue' : c.niveau === 3 ? 'niveau 3 réservé à hot' : null),
  },
  'qoa-coquine-hot': {
    min: 200, ambiance: true,
    fields: { type: 'string' },
    check: (c) => (c.type !== 'question' && c.type !== 'action' ? 'type attendu : question | action' : c.ambiance !== 'coquine' && c.ambiance !== 'hot' ? 'ambiance coquine | hot attendue' : c.ambiance === 'hot' && c.niveau !== 3 ? 'hot seulement au niveau 3' : c.ambiance === 'coquine' && c.niveau === 1 ? 'coquine : niveau 2 ou 3' : null),
  },
  'qoa-sans-limite': {
    min: 270, exact: true,
    fields: { type: 'string' },
    check: (c) => {
      const base = slBase(c);
      if (base) return base;
      if (c.type === 'question' && 'etape' in c) return 'une question n’a pas d’étape';
      if (c.type === 'action' && !(Number.isInteger(c.etape) && (c.etape as number) >= 1 && (c.etape as number) <= 100)) return 'action : etape 1 à 100 attendue';
      if (c.type === 'action' && c.etape !== Number(String(c.id).slice(-3)) - 170) return 'etape incohérente avec l’id (qoa-sl-171 = étape 1)';
      if (c.audacieux === true) return 'audacieux : réservé à qoa-lieux-audacieux.json';
      if (SANS_LIMITE_INTERDIT.test(c.texte)) return 'mot interdit (sommeil, conduite, étranglement, tiers, lieu public ou visible, enregistrement…)';
      return null;
    },
  },
  'qoa-lieux-audacieux': {
    min: 50, exact: true,
    fields: { type: 'string' },
    check: (c) => {
      const base = slBase(c);
      if (base) return base;
      if (c.audacieux !== true) return 'audacieux : true attendu';
      if (c.type === 'action' && 'etape' in c) return 'pas d’étape hors parcours';
      if (c.type === 'question') {
        // Paroles seulement : fantasme ou récit, jamais une consigne d'agir ; mêmes interdits que partout, sauf les noms de lieux.
        if (!/imagin|fantasm|rêv|raconte|scénario/i.test(c.texte)) return 'question audacieuse : fantasme ou récit seulement (imagine, fantasme, rêve, raconte)';
        if (SANS_LIMITE_DANGER.test(c.texte)) return 'mot interdit (sommeil, conduite, étranglement, tiers, enregistrement…)';
        return null;
      }
      // Actions : lieu PRIVÉ seulement, jamais public ni visible ; la voiture n'est possible qu'à l'arrêt, en lieu privé.
      if (SANS_LIMITE_DANGER.test(c.texte)) return 'mot interdit (sommeil, conduite, étranglement, tiers, enregistrement…)';
      if (LIEU_PUBLIC.test(c.texte)) return 'lieu public ou visible interdit';
      if (!/priv[ée]|clos|à l['’]abri|garage ferm|verrouill|à clé|volets? ferm|rideaux? tir|rien que pour vous/i.test(c.texte)) return 'action : préciser un lieu privé, clos ou à l’abri des regards';
      if (/voiture/i.test(c.texte) && !/à l['’]arrêt/i.test(c.texte)) return 'voiture : seulement à l’arrêt, en lieu privé';
      return null;
    },
  },
  jamais: { min: 40, ambiance: true },
  preferes: { min: 40, ambiance: true, fields: { choix_a: 'string', choix_b: 'string' } },
  'qui-de-nous': { min: 40, ambiance: true },
  quiz: {
    min: 40, ambiance: true, fields: { type_reponse: 'string' },
    check: (c) => {
      if ('question' in c) return 'champ « question » en double de « texte » (garder texte seul)';
      if (c.type_reponse === 'choix') return Array.isArray(c.choix) && c.choix.length >= 2 && c.choix.every((x) => typeof x === 'string' && x) ? null : 'choix : au moins 2 réponses';
      return c.type_reponse === 'libre' ? null : 'type_reponse : libre | choix';
    },
  },
  sellette: { min: 40, ambiance: true, check: (c) => (c.tags.length === 0 ? 'au moins un tag' : text(100, c)) },
  'cinq-secondes': { min: 40, ambiance: true },
  'vingt-questions': { min: 40, ambiance: true, fields: { categorie: 'string' } },
  'jeux-lit': { min: 40, fields: { duree_min: 'number', materiel: 'array' } },
  'jeux-exterieur': {
    min: 40, fields: { lieu: 'string' },
    check: (c) => (c.niveau >= 3 ? 'extérieur : niveau 1 ou 2 seulement' : EXTERIEUR_INTERDIT.test(c.texte) ? 'extérieur : rien de sexuel ni de dénudé en public' : null),
  },
  roles: { min: 15, fields: { titre: 'string', roles: 'array', premiere_replique: 'string' } },
  des: {
    min: 60, fields: { groupe: 'string' },
    check: (c) => (['action', 'lieu', 'duree', 'partie'].includes(c.groupe as string) ? null : 'groupe : action | lieu | duree | partie'),
  },
  'roue-sorties': { min: 50, fields: { budget: 'string', duree: 'string' } },
  'cartes-du-jour': { min: 180, perLevel: 60 },
  'questions-du-soir': { min: 40 },
  'bons-amour': { min: 20, fields: { titre: 'string', validite_jours: 'number' } },
  'ouvre-quand': { min: 20, fields: { quand: 'string', debut_de_lettre: 'string' } },
  signaux: { min: 20, fields: { ton: 'string' } },
  'avent-coquin': { min: 31, exact: true, fields: { jour: 'number' }, check: (c) => (Number.isInteger(c.jour) && (c.jour as number) >= 1 && (c.jour as number) <= 31 ? null : 'jour : 1 à 31') },
  'defi-30-jours': { min: 30, exact: true, fields: { jour: 'number' }, check: (c) => (Number.isInteger(c.jour) && (c.jour as number) >= 1 && (c.jour as number) <= 30 ? null : 'jour : 1 à 30') },
};

/** Fichiers attendus (sans extension). */
export const DECK_FILES = Object.keys(SPECS);

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Valide un fichier : renvoie la liste des erreurs (vide = valide). */
export function validateDeck(name: string, raw: unknown): string[] {
  const spec = SPECS[name];
  if (!spec) return [`${name}.json : fichier inconnu (ne fait pas partie des jeux de la tranche 8)`];
  const errs: string[] = [];
  const e = (m: string) => errs.length < 30 && errs.push(`${name}.json : ${m}`);
  const o = raw as { meta?: unknown; items?: unknown } | null;
  if (typeof o !== 'object' || o === null || typeof o.meta !== 'object' || o.meta === null || !Array.isArray(o.items)) {
    return [`${name}.json : format attendu { meta, items: [...] }`];
  }
  const items = o.items as Array<Record<string, unknown>>;
  if (spec.exact ? items.length !== spec.min : items.length < spec.min) e(`${items.length} élément(s), ${spec.exact ? 'exactement' : 'au moins'} ${spec.min} attendu(s)`);
  const seenId = new Set<string>();
  const seenText = new Map<string, string>();
  const perLevel = { 1: 0, 2: 0, 3: 0 } as Record<number, number>;
  const days = new Set<number>();
  for (const [i, it] of items.entries()) {
    const at = `#${i + 1}${typeof it?.id === 'string' ? ` (${it.id})` : ''}`;
    if (typeof it !== 'object' || it === null) { e(`${at} : élément invalide`); continue; }
    if (typeof it.id !== 'string' || !ID_RE.test(it.id)) e(`${at} : id invalide (attendu « theme-001 »)`);
    else if (seenId.has(it.id)) e(`${at} : id en double`);
    else seenId.add(it.id);
    if (typeof it.texte !== 'string' || !it.texte.trim()) { e(`${at} : texte manquant`); continue; }
    const k = norm(it.texte);
    if (seenText.has(k)) e(`${at} : texte en double de ${seenText.get(k)}`);
    else seenText.set(k, String(it.id));
    if (it.texte.length > 400) e(`${at} : texte trop long`);
    if (NIVEAU4_FILES.includes(name)) { if (it.niveau !== 4) e(`${at} : niveau 4 attendu`); }
    else if (it.niveau !== 1 && it.niveau !== 2 && it.niveau !== 3) e(`${at} : niveau 1, 2 ou 3 attendu (le niveau 4 est réservé aux fichiers du niveau 4)`);
    else perLevel[it.niveau as number]++;
    if (!Array.isArray(it.tags) || it.tags.length > 3 || it.tags.some((t) => !(TAGS as readonly string[]).includes(t as string))) e(`${at} : tags invalides (vocabulaire fermé, 3 maximum)`);
    for (const key of Object.keys(it)) if (/consent/i.test(key)) e(`${at} : champ « ${key} » interdit (pas de consentement par carte)`);
    if (spec.ambiance && !(AMBIANCES as readonly string[]).includes(it.ambiance as string)) e(`${at} : ambiance invalide`);
    if (spec.ambiance && it.ambiance === 'hot' && it.niveau !== 3) e(`${at} : hot seulement au niveau 3`);
    for (const [f, t] of Object.entries(spec.fields ?? {})) {
      const v = it[f];
      const ok = t === 'array' ? Array.isArray(v) || (typeof v === 'object' && v !== null) : typeof v === t && (t !== 'string' || (v as string).trim() !== '');
      if (!ok) e(`${at} : champ « ${f} » manquant ou invalide`);
    }
    const msg = spec.check?.(it as unknown as Card);
    if (msg) e(`${at} : ${msg}`);
    if (typeof it.jour === 'number') {
      if (days.has(it.jour)) e(`${at} : jour ${it.jour} en double`);
      days.add(it.jour);
    }
  }
  if (spec.perLevel) for (const n of [1, 2, 3]) if (perLevel[n] < spec.perLevel) e(`niveau ${n} : ${perLevel[n]} carte(s), ${spec.perLevel} attendues`);
  return errs;
}

/** Valide l'ensemble : chaque fichier, présence de tous, ids uniques entre fichiers, volumes des question ou action. */
export function validateAll(files: Record<string, unknown>): string[] {
  const errs: string[] = [];
  for (const name of DECK_FILES) if (!(name in files)) errs.push(`${name}.json : fichier manquant`);
  const allIds = new Map<string, string>();
  for (const [name, raw] of Object.entries(files)) {
    errs.push(...validateDeck(name, raw));
    const items = (raw as { items?: Array<{ id?: unknown }> } | null)?.items;
    if (!Array.isArray(items)) continue;
    for (const it of items) {
      if (typeof it?.id !== 'string') continue;
      const prev = allIds.get(it.id);
      if (prev && prev !== name) errs.push(`${name}.json : id « ${it.id} » déjà utilisé dans ${prev}.json`);
      allIds.set(it.id, name);
    }
  }
  // Question ou action : au moins 50 questions et 50 actions par ambiance.
  const qoa = [...((files['qoa-romantique-love'] as Deck | undefined)?.items ?? []), ...((files['qoa-coquine-hot'] as Deck | undefined)?.items ?? [])];
  for (const a of AMBIANCES) for (const t of ['question', 'action']) {
    const n = qoa.filter((c) => c.ambiance === a && c.type === t).length;
    if (n < 50) errs.push(`question ou action : ${n} ${t}(s) pour « ${a} », 50 attendu(es)`);
  }
  // Niveau 4 : 100 actions en parcours (étapes 1 à 100, dans l'ordre) et au moins 200 questions en tout (fichier principal + lieux audacieux).
  const sl = ((files['qoa-sans-limite'] as Deck | undefined)?.items ?? []) as Array<Card & { type?: string; etape?: number }>;
  const la = ((files['qoa-lieux-audacieux'] as Deck | undefined)?.items ?? []) as Array<Card & { type?: string }>;
  if (sl.length) {
    const qs = sl.filter((c) => c.type === 'question').length + la.filter((c) => c.type === 'question').length;
    const acts = sl.filter((c) => c.type === 'action');
    if (qs < 200) errs.push(`niveau 4 : ${qs} question(s), au moins 200 attendues`);
    if (acts.length !== 100 || acts.some((c, i) => c.etape !== i + 1)) errs.push('qoa-sans-limite.json : 100 actions attendues, étapes 1 à 100 dans l’ordre, sans trou ni doublon');
  }
  // Le niveau 4 n'existe que dans les fichiers du niveau 4.
  for (const [name, raw] of Object.entries(files)) {
    if (NIVEAU4_FILES.includes(name)) continue;
    const items = (raw as { items?: Array<{ niveau?: unknown }> } | null)?.items;
    if (Array.isArray(items) && items.some((c) => c?.niveau === 4)) errs.push(`${name}.json : niveau 4 interdit (réservé aux fichiers du niveau 4)`);
  }
  return errs;
}
