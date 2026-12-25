import {
  MANIFEST_SCHEMA_VERSION,
  MAX_MEDIA_PER_MONTH,
  MIN_MEDIA_PER_MONTH,
  PHOTO_EXTENSIONS,
  VIDEO_EXTENSIONS,
  type CoupleManifest,
  type Person,
} from './schema.ts';

export interface ValidationResult<T> {
  ok: boolean;
  errors: string[];
  value?: T;
}

export interface ManifestValidationOptions {
  /** Si fourni, vérifie que chaque fichier existe (chemin relatif à la personne). */
  fileExists?: (person: Person, file: string) => boolean;
  /** Si fourni, le champ `couple` doit valoir cet identifiant. */
  expectedCouple?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
export const COUPLE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;

function isValidIsoDate(s: string): boolean {
  const m = ISO_DATE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

function extOf(file: string): string {
  const i = file.lastIndexOf('.');
  return i < 0 ? '' : file.slice(i).toLowerCase();
}

function isSafeRelativePath(file: string): boolean {
  if (file.length === 0 || file.startsWith('/') || file.includes('\\')) return false;
  return !file.split('/').some((seg) => seg === '..' || seg === '' || seg === '.');
}

/**
 * Valide un manifest.json. Toute erreur est bloquante : le build doit échouer
 * (exit code non nul) si `ok` est faux.
 */
export function validateManifest(
  input: unknown,
  opts: ManifestValidationOptions = {},
): ValidationResult<CoupleManifest> {
  const errors: string[] = [];
  const err = (path: string, msg: string) => errors.push(`${path} : ${msg}`);

  if (!isObj(input)) return { ok: false, errors: ['racine : objet JSON attendu'] };

  if (input.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    err('schemaVersion', `doit valoir ${MANIFEST_SCHEMA_VERSION}`);
  }
  if (typeof input.couple !== 'string' || !COUPLE_ID.test(input.couple)) {
    err('couple', 'identifiant attendu ([a-z0-9-], 1 à 63 caractères)');
  } else if (opts.expectedCouple !== undefined && input.couple !== opts.expectedCouple) {
    err('couple', `vaut "${input.couple}", attendu "${opts.expectedCouple}"`);
  }

  for (const person of ['madame', 'monsieur'] as const) {
    const p = input[person];
    if (!isObj(p) || !Array.isArray(p.months)) {
      err(person, 'objet { months: [...] } attendu');
      continue;
    }
    const seen = new Set<number>();
    p.months.forEach((m: unknown, mi: number) => {
      const mp = `${person}.months[${mi}]`;
      if (!isObj(m)) return err(mp, 'objet attendu');
      const month = m.month;
      if (typeof month !== 'number' || !Number.isInteger(month) || month < 1 || month > 12) {
        err(`${mp}.month`, 'entier 1..12 attendu');
      } else if (seen.has(month)) {
        err(`${mp}.month`, `mois ${month} en double`);
      } else {
        seen.add(month);
      }

      if (!Array.isArray(m.media)) return err(`${mp}.media`, 'liste attendue');
      const n = m.media.length;
      if (n < MIN_MEDIA_PER_MONTH) err(`${mp}.media`, `0 média : il en faut au moins ${MIN_MEDIA_PER_MONTH}`);
      if (n > MAX_MEDIA_PER_MONTH) err(`${mp}.media`, `${n} médias : maximum ${MAX_MEDIA_PER_MONTH}`);

      if (typeof m.cover !== 'number' || !Number.isInteger(m.cover) || m.cover < 0 || m.cover >= n) {
        err(`${mp}.cover`, `index de couverture invalide (${JSON.stringify(m.cover)}) pour ${n} média(s)`);
      }

      const files = new Set<string>();
      m.media.forEach((md: unknown, ki: number) => {
        const kp = `${mp}.media[${ki}]`;
        if (!isObj(md)) return err(kp, 'objet attendu');

        if (typeof md.file !== 'string' || !isSafeRelativePath(md.file)) {
          err(`${kp}.file`, 'chemin relatif sûr attendu');
        } else {
          if (files.has(md.file)) err(`${kp}.file`, `fichier en double dans le mois : ${md.file}`);
          files.add(md.file);
          if (opts.fileExists && !opts.fileExists(person, md.file)) {
            err(`${kp}.file`, `fichier introuvable : ${person}/${md.file}`);
          }
        }

        if (md.type !== 'photo' && md.type !== 'video') {
          err(`${kp}.type`, '"photo" ou "video" attendu');
        } else if (typeof md.file === 'string') {
          const allowed: readonly string[] = md.type === 'photo' ? PHOTO_EXTENSIONS : VIDEO_EXTENSIONS;
          if (!allowed.includes(extOf(md.file))) {
            err(`${kp}.file`, `extension ${extOf(md.file) || '(aucune)'} incompatible avec type "${md.type}"`);
          }
        }

        if (md.type === 'video') {
          if (typeof md.poster !== 'string' || !isSafeRelativePath(md.poster)) {
            err(`${kp}.poster`, 'poster obligatoire pour une vidéo (chemin relatif sûr)');
          } else {
            if (!(PHOTO_EXTENSIONS as readonly string[]).includes(extOf(md.poster))) {
              err(`${kp}.poster`, `le poster doit être une image (${PHOTO_EXTENSIONS.join(', ')})`);
            }
            if (opts.fileExists && !opts.fileExists(person, md.poster)) {
              err(`${kp}.poster`, `fichier introuvable : ${person}/${md.poster}`);
            }
          }
        } else if (md.type === 'photo' && 'poster' in md && md.poster !== undefined) {
          err(`${kp}.poster`, 'poster réservé aux vidéos');
        }

        const r = md.release;
        if (!isObj(r)) {
          err(`${kp}.release`, 'release { signed, date, ref } obligatoire sur un visuel de séance');
        } else {
          if (r.signed !== true) err(`${kp}.release.signed`, 'doit valoir true (visuel de séance non autorisé)');
          if (typeof r.date !== 'string' || !isValidIsoDate(r.date)) err(`${kp}.release.date`, 'date AAAA-MM-JJ attendue');
          if (typeof r.ref !== 'string' || r.ref.trim() === '') err(`${kp}.release.ref`, 'référence non vide attendue');
        }

        if (!('crop' in md)) {
          err(`${kp}.crop`, 'champ obligatoire (null si pas de recadrage)');
        } else if (md.crop !== null) {
          const c = md.crop;
          if (!isObj(c)) {
            err(`${kp}.crop`, 'objet { x, y, width, height } ou null attendu');
          } else {
            const nums = ['x', 'y', 'width', 'height'].map((k) => c[k]);
            if (!nums.every((v) => typeof v === 'number' && Number.isFinite(v))) {
              err(`${kp}.crop`, 'x, y, width, height numériques attendus');
            } else {
              const [x, y, w, h] = nums as number[];
              if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1 + 1e-9 || y + h > 1 + 1e-9) {
                err(`${kp}.crop`, 'coordonnées normalisées hors de [0,1]');
              }
            }
          }
        }

        if (typeof md.caption !== 'string') err(`${kp}.caption`, 'chaîne attendue (vide autorisée)');
      });
    });
    for (let month = 1; month <= 12; month++) {
      if (!seen.has(month)) err(`${person}.months`, `mois ${month} manquant (0 média)`);
    }
  }

  return errors.length === 0
    ? { ok: true, errors, value: input as unknown as CoupleManifest }
    : { ok: false, errors };
}
