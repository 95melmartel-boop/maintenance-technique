/** Validation des contenus des jeux au build : tout fichier invalide, manquant, inconnu ou en doublon => échec. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateIdeesAll } from '../../src/idees/schema.ts';
import { validateDefisAll } from '../../src/defis/schema.ts';
import { validateAll } from '../../src/jeux/schema.ts';
import { validateNews } from '../../src/support/news-schema.ts';
import { validateDieux } from '../../src/dieux/schema.ts';
import { validateToyCards, validateToys, type Toy } from '../../src/jouets/schema.ts';

/** Renvoie la liste des erreurs (vide = contenus valides). */
export function validateContentDir(dir: string): string[] {
  if (!existsSync(dir)) return [`dossier des contenus introuvable : ${dir}`];
  const files: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    try {
      files[f.slice(0, -5)] = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    } catch (e) {
      errors.push(`${f} : JSON invalide (${(e as Error).message})`);
    }
  }
  return [...errors, ...validateAll(files)];
}

/** Contenus des défis complices (content/defis) : même règle, tout fichier invalide, manquant, inconnu ou en doublon fait échouer le build. */
export function validateDefisDir(dir: string): string[] {
  if (!existsSync(dir)) return [`dossier des défis introuvable : ${dir}`];
  const files: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    try {
      files[f.slice(0, -5)] = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    } catch (e) {
      errors.push(`${f} : JSON invalide (${(e as Error).message})`);
    }
  }
  return [...errors, ...validateDefisAll(files)];
}

/** Contenus des idées (content/idees) : même règle, tout fichier invalide, manquant ou inconnu fait échouer le build. */
export function validateIdeesDir(dir: string): string[] {
  if (!existsSync(dir)) return [`dossier des idées introuvable : ${dir}`];
  const files: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    try {
      files[f.slice(0, -5)] = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    } catch (e) {
      errors.push(`${f} : JSON invalide (${(e as Error).message})`);
    }
  }
  return [...errors, ...validateIdeesAll(files)];
}

/** Journal des nouveautés (content/nouveautes.json) : fichier manquant ou invalide => échec du build. */
export function validateNewsFile(file: string): string[] {
  if (!existsSync(file)) return [`${file} introuvable`];
  try {
    return validateNews(JSON.parse(readFileSync(file, 'utf8')));
  } catch (e) {
    return [`nouveautes.json : JSON invalide (${(e as Error).message})`];
  }
}

/** Dieux guides (content/dieux.json) : fichier manquant ou invalide => échec du build. */
export function validateDieuxFile(file: string): string[] {
  if (!existsSync(file)) return [`${file} introuvable`];
  try {
    return validateDieux(JSON.parse(readFileSync(file, 'utf8')));
  } catch (e) {
    return [`dieux.json : JSON invalide (${(e as Error).message})`];
  }
}

/** Boîte à jouets (content/jouets : catalogue.json + cartes.json) : fichier manquant, invalide, en doublon ou carte interdite => échec du build. */
export function validateJouetsDir(dir: string): string[] {
  if (!existsSync(dir)) return [`dossier des jouets introuvable : ${dir}`];
  const read = (n: string): { ok: true; v: unknown } | { ok: false; e: string } => {
    const f = join(dir, n);
    if (!existsSync(f)) return { ok: false, e: `${n} : fichier manquant` };
    try {
      return { ok: true, v: JSON.parse(readFileSync(f, 'utf8')) };
    } catch (e) {
      return { ok: false, e: `${n} : JSON invalide (${(e as Error).message})` };
    }
  };
  const cat = read('catalogue.json');
  const crt = read('cartes.json');
  const errors: string[] = [];
  if (!cat.ok) errors.push(cat.e);
  if (!crt.ok) errors.push(crt.e);
  if (!cat.ok || !crt.ok) return errors;
  const te = validateToys(cat.v);
  errors.push(...te);
  // Les cartes ne se valident que contre un catalogue lisible.
  const items = (cat.v as { items?: Toy[] }).items;
  if (!te.length && Array.isArray(items)) errors.push(...validateToyCards(crt.v, items));
  const known = readdirSync(dir).filter((n) => n.endsWith('.json') && n !== 'catalogue.json' && n !== 'cartes.json');
  for (const n of known) errors.push(`${n} : fichier inconnu dans content/jouets`);
  return errors;
}
