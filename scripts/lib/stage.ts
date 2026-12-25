/**
 * Prépare une édition : valide config + manifeste (échec = exit non nul),
 * copie les médias de l'AUTRE personne sous des noms anonymes, sans jamais
 * modifier les originaux d'assets/ (lecture seule). Métadonnées (EXIF/GPS) retirées à la copie,
 * pixels jamais touchés ; sans métadonnées, la copie est identique octet pour octet.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, createReadStream, createWriteStream, existsSync, mkdirSync, openAsBlob, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { validateClientConfig, type ClientConfig } from '../../src/config/schema.ts';
import { sourcePersonFor, type CoupleManifest, type Edition } from '../../src/manifest/schema.ts';
import { validateManifest } from '../../src/manifest/validate.ts';
import { APP_BUDGET, formatBytes } from '../../src/media/quota.ts';
import { stripMetadata } from '../../src/media/strip/index.ts';
import { DEFAULT_LOCK_DELAY_S, makeRecord } from '../../src/lock/logic.ts';
import { validateMessagesFile } from '../../src/opening/messages.ts';
import { validateContentDir, validateDefisDir, validateDieuxFile, validateIdeesDir, validateJouetsDir, validateNewsFile } from './content.ts';
import type { EditionData } from '../../src/ui/edition.ts';

export const ROOT = resolve(import.meta.dirname, '..', '..');

export class BuildError extends Error {}

function realish(p: string): string {
  // Résout les liens symboliques du plus long préfixe existant (le dossier peut ne pas encore exister).
  let cur = resolve(p);
  const tail: string[] = [];
  while (!existsSync(cur)) {
    const parent = dirname(cur);
    if (parent === cur) break;
    tail.unshift(basename(cur));
    cur = parent;
  }
  return join(existsSync(cur) ? realpathSync(cur) : cur, ...tail);
}

const isSameOrInside = (child: string, parent: string) => {
  const r = relative(parent, child);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

export interface Dirs {
  /** Racine des assets (lecture seule). */
  ASSETS_DIR: string;
  /** Racine des sorties. */
  BUILD_DIR: string;
  STAGING_ROOT: string;
}

/**
 * Dossiers d'entrée/sortie. CB_ASSETS_DIR / CB_BUILD_DIR sont RÉSERVÉS AUX TESTS
 * (vitest ou CB_TEST=1) ; hors test, leur présence fait échouer le build.
 * Le dossier de sortie ne peut jamais être assets/ ni se trouver à l'intérieur.
 */
export function resolveDirs(env: NodeJS.ProcessEnv = process.env): Dirs {
  const overrides = ['CB_ASSETS_DIR', 'CB_BUILD_DIR'].filter((k) => env[k]);
  if (overrides.length && !(env.VITEST === 'true' || env.CB_TEST === '1')) {
    throw new BuildError(`${overrides.join(', ')} : surcharge réservée aux tests (VITEST ou CB_TEST=1). Retirez cette variable.`);
  }
  const ASSETS_DIR = realish(env.CB_ASSETS_DIR ? resolve(env.CB_ASSETS_DIR) : join(ROOT, 'assets'));
  const BUILD_DIR = realish(env.CB_BUILD_DIR ? resolve(env.CB_BUILD_DIR) : join(ROOT, 'build'));
  if (isSameOrInside(BUILD_DIR, ASSETS_DIR)) {
    throw new BuildError(`Dossier de sortie interdit : ${BUILD_DIR} est (ou est dans) le dossier des originaux ${ASSETS_DIR}.`);
  }
  return { ASSETS_DIR, BUILD_DIR, STAGING_ROOT: join(BUILD_DIR, '.staging') };
}

export interface BuildArgs {
  couple: string;
  edition: Edition;
  /** Année du calendrier (--annee=2028) ; absente = année de client.config.json. */
  annee?: number;
}

export function parseArgs(argv: string[], config: ClientConfig): BuildArgs {
  const get = (k: string) => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
  const unknown = argv.filter((a) => !/^--(couple|edition|annee)=/.test(a));
  if (unknown.length) throw new BuildError(`Argument(s) inconnu(s) : ${unknown.join(' ')}`);
  const couple = get('couple') ?? config.couple;
  const edition = get('edition') ?? config.edition;
  if (edition !== 'madame' && edition !== 'monsieur') throw new BuildError(`--edition doit valoir madame|monsieur (reçu "${edition}")`);
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(couple)) throw new BuildError(`--couple invalide : "${couple}"`);
  const anneeRaw = get('annee');
  let annee: number | undefined;
  if (anneeRaw !== undefined) {
    annee = /^\d{4}$/.test(anneeRaw) ? Number(anneeRaw) : NaN;
    if (!(annee >= 1900 && annee <= 2200)) throw new BuildError(`--annee invalide : "${anneeRaw}" (année à 4 chiffres, 1900..2200)`);
  }
  return { couple, edition, ...(annee !== undefined ? { annee } : {}) };
}

/** Nom affiché pour l'année demandée : l'année de la config y est remplacée (« Calendrier 2027 » → « Calendrier 2028 »). */
export function appNameFor(config: ClientConfig, annee: number): string {
  return annee === config.year ? config.appName : config.appName.split(String(config.year)).join(String(annee));
}

export function loadConfig(): ClientConfig {
  const p = join(ROOT, 'client.config.json');
  if (!existsSync(p)) throw new BuildError('client.config.json introuvable');
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(p, 'utf8'));
  } catch (e) {
    throw new BuildError(`client.config.json : JSON invalide (${(e as Error).message})`);
  }
  const v = validateClientConfig(raw);
  if (!v.ok || !v.value) throw new BuildError(`client.config.json invalide :\n  - ${v.errors.join('\n  - ')}`);
  return v.value;
}

export function loadManifest(couple: string, assetsDir = resolveDirs().ASSETS_DIR): CoupleManifest {
  const dir = join(assetsDir, couple);
  const p = join(dir, 'manifest.json');
  if (!existsSync(p)) throw new BuildError(`assets/${couple}/manifest.json introuvable`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(p, 'utf8'));
  } catch (e) {
    throw new BuildError(`manifest.json : JSON invalide (${(e as Error).message})`);
  }
  const v = validateManifest(raw, {
    expectedCouple: couple,
    fileExists: (person, file) => {
      const f = join(dir, person, file);
      return existsSync(f) && statSync(f).isFile();
    },
  });
  if (!v.ok || !v.value) {
    throw new BuildError(`assets/${couple}/manifest.json invalide (${v.errors.length} erreur(s)) :\n  - ${v.errors.join('\n  - ')}`);
  }
  return v.value;
}

/** Messages d'ouverture de l'édition ; échec du build s'il n'y en a pas exactement 30 distincts par édition. */
export function loadOpeningMessages(edition: Edition, file = join(ROOT, 'messages-ouverture.json')): string[] {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new BuildError(`messages-ouverture.json illisible : ${(e as Error).message}`);
  }
  const errors = validateMessagesFile(data);
  if (errors.length) throw new BuildError(`messages-ouverture.json invalide :\n  - ${errors.join('\n  - ')}`);
  return (data as Record<Edition, string[]>)[edition];
}

export interface Staged {
  stageDir: string;
  outDir: string;
  data: EditionData;
  /** Fichiers source de l'autre personne (pour le contrôle d'étanchéité). */
  forbiddenSources: string[];
}

/**
 * Copie un média de séance vers le build en retirant ses métadonnées (EXIF/GPS/série) SANS toucher
 * aux pixels (même code que l'app, src/media/strip). Fichier sans métadonnées → copie octet pour octet.
 * Format non géré → échec du build (on ne livre jamais un fichier potentiellement géolocalisé).
 */
async function copyStripped(src: string, dst: string, log: string[]): Promise<number> {
  let r;
  try {
    r = await stripMetadata(await openAsBlob(src));
  } catch (e) {
    throw new BuildError(`${src} : ${(e as Error).message}`);
  }
  if (r.removed.length === 0 && r.blob.size === statSync(src).size) {
    copyFileSync(src, dst); // copie brute, aucune recompression
  } else {
    await pipeline(Readable.fromWeb(r.blob.stream() as never), createWriteStream(dst));
    log.push(`${basename(dst)} : métadonnées retirées (${r.removed.join(', ')})`);
  }
  return statSync(dst).size;
}

async function fileSha(p: string): Promise<string> {
  const h = createHash('sha256');
  for await (const c of createReadStream(p)) h.update(c as Buffer);
  return h.digest('hex');
}

export async function stageEdition({ couple, edition, annee }: BuildArgs, config: ClientConfig): Promise<Staged> {
  const { ASSETS_DIR, BUILD_DIR, STAGING_ROOT } = resolveDirs();
  const manifest = loadManifest(couple, ASSETS_DIR);
  const contentErrors = validateContentDir(process.env.CB_CONTENT_DIR && (process.env.VITEST === 'true' || process.env.CB_TEST === '1') ? process.env.CB_CONTENT_DIR : join(ROOT, 'content', 'jeux'));
  if (contentErrors.length) throw new BuildError(`content/jeux invalide (${contentErrors.length} erreur(s)) :\n  - ${contentErrors.join('\n  - ')}`);
  const defisErrors = validateDefisDir(process.env.CB_DEFIS_DIR && (process.env.VITEST === 'true' || process.env.CB_TEST === '1') ? process.env.CB_DEFIS_DIR : join(ROOT, 'content', 'defis'));
  if (defisErrors.length) throw new BuildError(`content/defis invalide (${defisErrors.length} erreur(s)) :\n  - ${defisErrors.join('\n  - ')}`);
  const jouetsErrors = validateJouetsDir(process.env.CB_JOUETS_DIR && (process.env.VITEST === 'true' || process.env.CB_TEST === '1') ? process.env.CB_JOUETS_DIR : join(ROOT, 'content', 'jouets'));
  if (jouetsErrors.length) throw new BuildError(`content/jouets invalide (${jouetsErrors.length} erreur(s)) :\n  - ${jouetsErrors.join('\n  - ')}`);
  const ideesErrors = validateIdeesDir(join(ROOT, 'content', 'idees'));
  if (ideesErrors.length) throw new BuildError(`content/idees invalide (${ideesErrors.length} erreur(s)) :\n  - ${ideesErrors.join('\n  - ')}`);
  const newsErrors = validateNewsFile(join(ROOT, 'content', 'nouveautes.json'));
  if (newsErrors.length) throw new BuildError(`content/nouveautes.json invalide :\n  - ${newsErrors.join('\n  - ')}`);
  const dieuxErrors = validateDieuxFile(process.env.CB_DIEUX_FILE && (process.env.VITEST === 'true' || process.env.CB_TEST === '1') ? process.env.CB_DIEUX_FILE : join(ROOT, 'content', 'dieux.json'));
  if (dieuxErrors.length) throw new BuildError(`content/dieux.json invalide :\n  - ${dieuxErrors.join('\n  - ')}`);
  const person = sourcePersonFor(edition);
  const other = person === 'madame' ? 'monsieur' : 'madame';
  const srcDir = join(ASSETS_DIR, couple, person);

  // Budget 20 Go vérifié AVANT toute copie (tailles des fichiers source, posters compris).
  const total = manifest[person].months.reduce(
    (n, m) => n + m.media.reduce((k, md) => k + statSync(join(srcDir, md.file)).size + (md.poster ? statSync(join(srcDir, md.poster)).size : 0), 0),
    0,
  );
  if (total > APP_BUDGET) {
    throw new BuildError(`Budget dépassé : l'édition ${edition} pèse ${formatBytes(total, 'ceil')} (${total} o) pour un maximum de ${formatBytes(APP_BUDGET)}.`);
  }

  const stageDir = join(STAGING_ROOT, `${couple}-${edition}`);
  rmSync(stageDir, { recursive: true, force: true });
  const pub = join(stageDir, 'public');
  mkdirSync(join(pub, 'media'), { recursive: true });
  cpSync(join(ROOT, 'public'), pub, { recursive: true });

  const stripLog: string[] = [];
  const months: EditionData['months'] = [];
  for (const m of [...manifest[person].months].sort((a, b) => a.month - b.month)) {
    const media: EditionData['months'][number]['media'] = [];
    for (const [i, md] of m.media.entries()) {
      const base = `ed-${edition}-${String(m.month).padStart(2, '0')}-${i + 1}`;
      const name = `${base}${extname(md.file).toLowerCase()}`;
      let bytes = await copyStripped(join(srcDir, md.file), join(pub, 'media', name), stripLog);
      let poster: string | null = null;
      if (md.type === 'video' && md.poster) {
        const pName = `${base}-poster${extname(md.poster).toLowerCase()}`;
        bytes += await copyStripped(join(srcDir, md.poster), join(pub, 'media', pName), stripLog);
        poster = `media/${pName}`;
      }
      media.push({ src: `media/${name}`, type: md.type, poster, crop: md.crop, caption: md.caption, bytes, sha256: await fileSha(join(pub, 'media', name)) });
    }
    months.push({ month: m.month, cover: m.cover, media });
  }
  if (stripLog.length) console.log(stripLog.join('\n'));

  const data: EditionData = {
    edition,
    year: annee ?? config.year,
    appName: appNameFor(config, annee ?? config.year),
    theme: config.theme,
    openingMessages: loadOpeningMessages(edition),
    months,
    // Seule l'empreinte salée (PBKDF2, sel aléatoire propre à cette édition) est livrée, jamais le code.
    lock: { record: await makeRecord(config.pin), delaySeconds: config.lockDelaySeconds ?? DEFAULT_LOCK_DELAY_S },
  };
  writeFileSync(join(stageDir, 'edition.json'), JSON.stringify(data));

  return {
    stageDir,
    outDir: join(BUILD_DIR, `${couple}-${edition}`),
    data,
    forbiddenSources: manifest[other].months.flatMap((m) =>
      m.media.filter((md) => md.duo !== true).flatMap((md) => [md.file, ...(md.poster ? [md.poster] : [])].map((f) => join(ASSETS_DIR, couple, other, f))),
    ),
  };
}
