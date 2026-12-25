import type { Edition } from '../manifest/schema.ts';
import { COUPLE_ID } from '../manifest/validate.ts';

/** /client.config.json — une instance = un fichier. */
export interface ClientConfig {
  /** Identifiant de l'instance (technique, jamais un nom réel). */
  instance: string;
  /** Identifiant du couple = dossier assets/<couple>/. */
  couple: string;
  /** Édition par défaut si --edition n'est pas fourni. */
  edition: Edition;
  /** Année du calendrier. */
  year: number;
  /** Nom affiché de l'app (ne doit pas contenir de nom réel). */
  appName: string;
  theme: {
    background: string;
    surface: string;
    text: string;
    accent: string;
    holiday: string;
  };
  /** PIN de verrouillage, 4 à 6 chiffres (seule son empreinte salée est livrée). */
  pin: string;
  /** Délai en arrière-plan avant que le verrou se remette (secondes, défaut 30). */
  lockDelaySeconds?: number;
}

export const DEFAULT_YEAR = 2027;
const HEX = /^#[0-9a-fA-F]{6}$/;

export function validateClientConfig(input: unknown): { ok: boolean; errors: string[]; value?: ClientConfig } {
  const errors: string[] = [];
  const o = (typeof input === 'object' && input !== null && !Array.isArray(input) ? input : null) as
    | Record<string, unknown>
    | null;
  if (!o) return { ok: false, errors: ['racine : objet JSON attendu'] };

  if (typeof o.instance !== 'string' || !COUPLE_ID.test(o.instance)) errors.push('instance : identifiant [a-z0-9-] attendu');
  if (typeof o.couple !== 'string' || !COUPLE_ID.test(o.couple)) errors.push('couple : identifiant [a-z0-9-] attendu');
  if (o.edition !== 'madame' && o.edition !== 'monsieur') errors.push('edition : "madame" ou "monsieur" attendu');
  const year = o.year ?? DEFAULT_YEAR;
  if (typeof year !== 'number' || !Number.isInteger(year) || year < 1900 || year > 2200) errors.push('year : entier 1900..2200 attendu');
  if (typeof o.appName !== 'string' || o.appName.trim() === '' || o.appName.length > 40) errors.push('appName : 1 à 40 caractères');
  const t = o.theme as Record<string, unknown> | undefined;
  if (typeof t !== 'object' || t === null) {
    errors.push('theme : objet attendu');
  } else {
    for (const k of ['background', 'surface', 'text', 'accent', 'holiday']) {
      if (typeof t[k] !== 'string' || !HEX.test(t[k] as string)) errors.push(`theme.${k} : couleur #rrggbb attendue`);
    }
  }
  if (typeof o.pin !== 'string' || !/^\d{4,6}$/.test(o.pin)) errors.push('pin : 4 à 6 chiffres (chaîne) attendus');

  const d = o.lockDelaySeconds;
  if (d !== undefined && (typeof d !== 'number' || !Number.isInteger(d) || d < 0 || d > 3600)) errors.push('lockDelaySeconds : entier 0..3600 attendu');

  return errors.length
    ? { ok: false, errors }
    : { ok: true, errors, value: { ...(o as unknown as ClientConfig), year: year as number } };
}
