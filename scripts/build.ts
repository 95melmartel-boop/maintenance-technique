/**
 * npm run build -- --couple=<id> --edition=madame|monsieur
 * Édition madame = médias de MONSIEUR, et inversement. Sortie : build/<couple>-<edition>/.
 * L'ancien build/<couple>-<edition>/ est supprimé dès le départ. Le nouveau est produit dans un dossier
 * temporaire et n'est renommé en build/<couple>-<edition>/ qu'après succès de TOUS les contrôles
 * (manifeste, formats, budget 20 Go, étanchéité, anonymat) ; sinon il est supprimé.
 * Toute erreur de config/manifeste/contrôle => exit 1.
 */
import { createHash } from 'node:crypto';
import { existsSync, openAsBlob, readdirSync, readFileSync, renameSync, rmSync, rmdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { build } from 'vite';
import { stripMetadata } from '../src/media/strip/index.ts';
import { BuildError, loadConfig, parseArgs, resolveDirs, ROOT, stageEdition, type Staged } from './lib/stage.ts';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');

/** Empreinte de la version « métadonnées retirées » d'un fichier (celle qui serait copiée dans un build). */
async function strippedSha(p: string): Promise<string | null> {
  try {
    const { blob } = await stripMetadata(await openAsBlob(p));
    const h = createHash('sha256');
    for await (const c of blob.stream() as unknown as AsyncIterable<Uint8Array>) h.update(c);
    return h.digest('hex');
  } catch {
    return null;
  }
}

function removeIfEmpty(dir: string) {
  try {
    if (existsSync(dir) && readdirSync(dir).length === 0) rmdirSync(dir);
  } catch {
    /* ignoré */
  }
}

async function main() {
  const { BUILD_DIR, STAGING_ROOT } = resolveDirs();
  const config = loadConfig();
  const args = parseArgs(process.argv.slice(2), config);
  console.log(`Build ${args.couple} / édition ${args.edition} (médias de ${args.edition === 'madame' ? 'monsieur' : 'madame'})`);

  let staged: Staged | undefined;
  const tmpOut = join(BUILD_DIR, `.tmp-${args.couple}-${args.edition}-${process.pid}`);
  let success = false;
  try {
    // Une édition précédente n'est jamais laissée en place si ce build échoue, QUELLE QUE SOIT la cause
    // (manifeste invalide — ex. release retirée —, format refusé, budget dépassé, étanchéité…) :
    // elle est supprimée avant toute validation.
    rmSync(join(BUILD_DIR, `${args.couple}-${args.edition}`), { recursive: true, force: true });
    staged = await stageEdition(args, config);

    process.env.CB_STAGE = staged.stageDir;
    process.env.CB_OUT = tmpOut;
    await build({ configFile: join(ROOT, 'vite.config.ts'), logLevel: 'warn' });

    // Contrôles post-build : étanchéité + anonymat des noms de fichiers.
    const files = walk(tmpOut);
    // Médias de l'autre personne : bruts ET dans leur version sans métadonnées.
    const forbidden = new Set(staged.forbiddenSources.map(sha));
    for (const f of staged.forbiddenSources) {
      const h = await strippedSha(f);
      if (h) forbidden.add(h);
    }
    const leaks = files.filter((f) => forbidden.has(sha(f)));
    if (leaks.length) {
      throw new BuildError(`Étanchéité violée : médias de l'autre personne dans le build :\n  - ${leaks.map((f) => relative(tmpOut, f)).join('\n  - ')}`);
    }
    const named = files.filter((f) => relative(tmpOut, f).toLowerCase().includes(args.couple.toLowerCase()));
    if (named.length) {
      throw new BuildError(`Nom de fichier contenant l'identifiant du couple :\n  - ${named.map((f) => relative(tmpOut, f)).join('\n  - ')}`);
    }

    renameSync(tmpOut, staged.outDir);
    success = true;
    const media = files.filter((f) => relative(tmpOut, f).startsWith('media'));
    console.log(`OK : ${relative(ROOT, staged.outDir)}/ (${files.length} fichiers, ${media.length} médias)`);
  } finally {
    if (!success) rmSync(tmpOut, { recursive: true, force: true });
    if (staged) rmSync(staged.stageDir, { recursive: true, force: true });
    removeIfEmpty(STAGING_ROOT);
  }
}

main().catch((e) => {
  console.error(e instanceof BuildError ? `ÉCHEC DU BUILD : ${e.message}` : e);
  process.exit(1);
});
