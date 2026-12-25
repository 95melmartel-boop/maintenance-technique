/**
 * « Notre boîte à jouets » : catalogue de catégories génériques (content/jouets/catalogue.json) et cartes adaptées
 * (content/jouets/cartes.json, champ `jouet: <id>`). Module pur : utilisé par le build (échec si invalide), par l'app et par les tests.
 * Règles de sécurité contrôlées au build : jamais d'étranglement ni de privation d'air, jamais d'attache sans libération rapide,
 * jamais de jouet connecté ou piloté à distance, jamais de tiers, de sommeil ou d'enregistrement, jamais d'objet détourné,
 * jamais de lieu public ; mot d'arrêt rappelé sur les cartes de bandeau et de menottes ; niveau 3 ou 4 seulement.
 */
import { SANS_LIMITE_DANGER, LIEU_PUBLIC, TAGS } from '../jeux/schema.ts';
import { CRU } from '../dieux/schema.ts';

export const FAMILLES = ['sensoriel', 'massage', 'contrainte', 'vibration'] as const;
export type Famille = (typeof FAMILLES)[number];
export const FAMILLE_LABEL: Record<Famille, string> = { sensoriel: 'Sensations douces', massage: 'Massage', contrainte: 'Jeux de contrainte douce', vibration: 'Vibrations et stimulation' };
/** Matière : sert au rappel « lubrifiant compatible ». */
export const MATERIAUX = ['silicone', 'plastique-dur', 'metal-verre', 'tissu', 'cire', 'huile', 'aucun'] as const;
/** `eau` : lubrifiant à base d'eau seulement (le silicone abîme le silicone) ; `compatible` : eau, ou silicone sur métal, verre ou plastique dur ; `sans` : aucun lubrifiant. */
export const LUBRIFIANTS = ['eau', 'compatible', 'sans'] as const;

export interface Toy {
  id: string;
  nom: string;
  famille: Famille;
  materiau: (typeof MATERIAUX)[number];
  lubrifiant: (typeof LUBRIFIANTS)[number];
  /** 3 (brûlant) ou 4 (sans limite) : sous ce niveau, ni carte ni dé pour ce jouet. */
  niveau_min: 3 | 4;
  /** Le mot d'arrêt doit figurer dans chaque carte de ce jouet (bandeau, menottes). */
  mot_arret: boolean;
  /** Rappel de sécurité propre au jouet (affiché sous chaque carte). */
  rappel: string;
}
export interface ToyCard {
  id: string;
  texte: string;
  niveau: 3 | 4;
  tags: string[];
  jouet: string;
  [k: string]: unknown;
}

const SLUG = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
export const TOY_ID_RE = /^[a-z][a-z0-9-]{1,38}[a-z0-9]$/;
const CARD_ID = /^jouet-\d{3}$/;
/** Jamais de jouet connecté, d'application ou de pilotage à distance. */
export const CONNECTE = /connect|appli\b|application|bluetooth|wi-?fi|t[ée]l[ée]commande|[àa] distance|smartphone|t[ée]l[ée]phone|\bqr\b/i;
/** Attaches, liens, nœuds : seules les menottes à libération rapide sont admises. */
export const ATTACHE_RE = /attach|ligot|entrav|menott|\bli[ée]s?\b|\bliens?\b|n[œo]ud|\bnoue|\bnouer|\bcorde|\bcordon|cravate|ceinture|foulard|[ée]charpe|ruban|ficelle|sangle|scotch|bondage|immobilis/i;
/** Objets qui ne sont pas des jouets conçus pour cet usage. */
export const OBJET_DETOURNE = /cuill|fourchette|bouteille|l[ée]gume|banane|concombre|carotte|brosse|stylo|manche|ustensile|spatule|fouet de cuisine|bougie ordinaire|pince [àa] linge/i;
/** Étranglement et privation d'air : valable aussi dans les rappels. */
export const AIR = /[ée]trangl|asphyx|[ée]touff|suffoc|priv\w* d['’]air|sans air|manque d['’]air|coupe[rz]? (le|la|son|ton) (souffle|respiration)|emp[êe]ch\w*[^.!?]{0,25}respir|retenir? (ta|sa|leur) respiration|sans (respirer|souffle)|\b(serr|press|appuy|enserr|comprim|saisi|agripp|empoign|verrouill)\w*\b[^.!?]{0,40}\b(cou|gorge|trach[ée]e|carotide)\b|\b(mains?|doigts?|bras)\b[^.!?]{0,25}\b(autour|sur|contre)\b[^.!?]{0,15}\b(cou|gorge)\b/i;
const MOT_ARRET = /mot d['’]arr[êe]t/i;
const LIBERATION = /lib[ée]ration rapide/i;

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Erreurs du catalogue (vide = valide). */
export function validateToys(raw: unknown): string[] {
  const o = raw as { meta?: unknown; items?: unknown } | null;
  if (typeof o !== 'object' || o === null || typeof o.meta !== 'object' || o.meta === null || !Array.isArray(o.items)) return ['catalogue.json : format attendu { meta, items: [...] }'];
  const errs: string[] = [];
  const e = (m: string) => errs.length < 30 && errs.push(`catalogue.json : ${m}`);
  const ids = new Set<string>();
  const noms = new Set<string>();
  const items = o.items as Array<Record<string, unknown>>;
  if (items.length < 10 || items.length > 40) e(`${items.length} jouet(s), entre 10 et 40 attendus`);
  for (const [i, x] of items.entries()) {
    const at = `#${i + 1}${typeof x?.id === 'string' ? ` (${x.id})` : ''}`;
    if (typeof x !== 'object' || x === null) { e(`${at} : élément invalide`); continue; }
    if (typeof x.id !== 'string' || !TOY_ID_RE.test(x.id) || !SLUG.test(x.id)) e(`${at} : id invalide (minuscules, chiffres, tirets)`);
    else if (ids.has(x.id)) e(`${at} : id en double`);
    else ids.add(x.id);
    if (typeof x.nom !== 'string' || !x.nom.trim() || x.nom.length > 40) e(`${at} : nom de 1 à 40 caractères`);
    else if (noms.has(norm(x.nom))) e(`${at} : nom en double`);
    else noms.add(norm(x.nom));
    if (!(FAMILLES as readonly string[]).includes(x.famille as string)) e(`${at} : famille inconnue (${FAMILLES.join(', ')})`);
    if (!(MATERIAUX as readonly string[]).includes(x.materiau as string)) e(`${at} : matière inconnue (${MATERIAUX.join(', ')})`);
    if (!(LUBRIFIANTS as readonly string[]).includes(x.lubrifiant as string)) e(`${at} : lubrifiant : ${LUBRIFIANTS.join(' | ')}`);
    if (x.niveau_min !== 3 && x.niveau_min !== 4) e(`${at} : niveau_min 3 ou 4 (jamais en dessous)`);
    if (typeof x.mot_arret !== 'boolean') e(`${at} : mot_arret : true ou false`);
    if (typeof x.rappel !== 'string' || x.rappel.trim().length < 15 || x.rappel.length > 220) e(`${at} : rappel de sécurité de 15 à 220 caractères`);
    const all = `${String(x.nom)} ${String(x.rappel)}`;
    if (CONNECTE.test(all)) e(`${at} : jouet connecté ou piloté à distance interdit`);
    if (AIR.test(all)) e(`${at} : étranglement ou privation d’air interdits`);
    if (OBJET_DETOURNE.test(String(x.nom))) e(`${at} : seuls des jouets conçus pour cet usage`);
    if (ATTACHE_RE.test(String(x.nom)) && !(x.id === 'menottes-liberation-rapide' && LIBERATION.test(String(x.nom)))) e(`${at} : attache interdite sauf menottes à libération rapide`);
    if (x.id === 'menottes-liberation-rapide' && (x.mot_arret !== true || !LIBERATION.test(String(x.rappel)))) e(`${at} : menottes : mot d’arrêt et libération rapide rappelés`);
    if (x.famille === 'contrainte' && x.id !== 'menottes-liberation-rapide') e(`${at} : la famille « contrainte » n’admet que les menottes à libération rapide`);
    if (/silicone/.test(String(x.materiau)) && x.lubrifiant !== 'eau') e(`${at} : silicone : lubrifiant à base d’eau seulement`);
  }
  return errs;
}

/** Erreurs des cartes (vide = valide). `toys` : le catalogue déjà valide. */
export function validateToyCards(raw: unknown, toys: readonly Toy[], opts: { min?: number; perToy?: number } = {}): string[] {
  const o = raw as { meta?: unknown; items?: unknown } | null;
  if (typeof o !== 'object' || o === null || typeof o.meta !== 'object' || o.meta === null || !Array.isArray(o.items)) return ['cartes.json : format attendu { meta, items: [...] }'];
  const errs: string[] = [];
  const e = (m: string) => errs.length < 30 && errs.push(`cartes.json : ${m}`);
  const byId = new Map(toys.map((t) => [t.id, t]));
  const items = o.items as Array<Record<string, unknown>>;
  const min = opts.min ?? 60;
  if (items.length < min) e(`${items.length} carte(s), au moins ${min} attendues`);
  const ids = new Set<string>();
  const texts = new Map<string, string>();
  const per = new Map<string, number>();
  for (const [i, c] of items.entries()) {
    const at = `#${i + 1}${typeof c?.id === 'string' ? ` (${c.id})` : ''}`;
    if (typeof c !== 'object' || c === null) { e(`${at} : élément invalide`); continue; }
    if (typeof c.id !== 'string' || !CARD_ID.test(c.id)) e(`${at} : id invalide (attendu « jouet-001 »)`);
    else if (ids.has(c.id)) e(`${at} : id en double`);
    else ids.add(c.id);
    if (typeof c.texte !== 'string' || !c.texte.trim()) { e(`${at} : texte manquant`); continue; }
    const k = norm(c.texte);
    if (texts.has(k)) e(`${at} : texte en double de ${texts.get(k)}`);
    else texts.set(k, String(c.id));
    if (c.texte.length > 320) e(`${at} : texte trop long`);
    const toy = typeof c.jouet === 'string' ? byId.get(c.jouet) : undefined;
    if (!toy) { e(`${at} : jouet inconnu (« ${String(c.jouet)} » n’est pas dans le catalogue)`); continue; }
    per.set(toy.id, (per.get(toy.id) ?? 0) + 1);
    if (c.niveau !== 3 && c.niveau !== 4) e(`${at} : niveau 3 ou 4 seulement`);
    else if (c.niveau < toy.niveau_min) e(`${at} : niveau ${c.niveau} sous le niveau minimum du jouet (${toy.niveau_min})`);
    if (!Array.isArray(c.tags) || c.tags.length > 3 || c.tags.some((t) => !(TAGS as readonly string[]).includes(t as string))) e(`${at} : tags invalides (vocabulaire fermé, 3 maximum)`);
    for (const key of Object.keys(c)) if (/consent/i.test(key)) e(`${at} : champ « ${key} » interdit (pas de consentement par carte)`);
    const t = c.texte;
    if (SANS_LIMITE_DANGER.test(t)) e(`${at} : mot interdit (sommeil, conduite, étranglement, tiers, enregistrement…)`);
    if (AIR.test(t)) e(`${at} : étranglement ou privation d’air interdits`);
    if (LIEU_PUBLIC.test(t)) e(`${at} : lieu public ou visible interdit`);
    if (CONNECTE.test(t)) e(`${at} : jouet connecté ou piloté à distance interdit`);
    if (OBJET_DETOURNE.test(t)) e(`${at} : seuls des jouets conçus pour cet usage (objet détourné)`);
    if (ATTACHE_RE.test(t) && !(toy.id === 'menottes-liberation-rapide' && LIBERATION.test(t))) e(`${at} : attache interdite sauf menottes à libération rapide (qui doivent le dire)`);
    if (toy.mot_arret && !MOT_ARRET.test(t)) e(`${at} : rappeler le « mot d’arrêt »`);
    if (c.niveau === 3 && CRU.test(t)) e(`${at} : vocabulaire trop cru pour le niveau 3`);
  }
  const need = opts.perToy ?? 4;
  for (const t of toys) if ((per.get(t.id) ?? 0) < need) e(`jouet « ${t.id} » : ${per.get(t.id) ?? 0} carte(s), ${need} attendues`);
  return errs;
}
