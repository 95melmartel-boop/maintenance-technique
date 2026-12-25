/**
 * npm run budget -- --couple=<id>
 * Poids total de chaque édition (médias de séance + posters, tailles réelles des fichiers).
 * Exit 1 si une édition dépasse le budget de 20 Go (APP_BUDGET), exit 2 en cas d'erreur.
 * Le budget couvre aussi les ajouts du client : l'app refuse tout import qui le dépasserait.
 */
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { APP_BUDGET, formatBytes } from '../src/media/quota.ts';
import { sourcePersonFor, type Edition } from '../src/manifest/schema.ts';
import { findCoupleRoot } from './lib/couple-dir.ts';
import { BuildError, loadManifest } from './lib/stage.ts';

function main(): number {
  const argv = process.argv.slice(2);
  const unknown = argv.filter((a) => !/^--couple=/.test(a));
  if (unknown.length) throw new BuildError(`Argument(s) inconnu(s) : ${unknown.join(' ')}`);
  const couple = argv.find((a) => a.startsWith('--couple='))?.slice(9);
  if (!couple) throw new BuildError('Usage : npm run budget -- --couple=<id>');
  const root = findCoupleRoot(couple);
  const manifest = loadManifest(couple, root);
  let over = false;
  console.log(`Budget — couple ${couple} (${root}) — plafond ${formatBytes(APP_BUDGET)} par édition`);
  for (const edition of ['madame', 'monsieur'] as Edition[]) {
    const person = sourcePersonFor(edition);
    let photos = 0, videos = 0, posters = 0, nPhoto = 0, nVideo = 0;
    for (const m of manifest[person].months) {
      for (const md of m.media) {
        const size = statSync(join(root, couple, person, md.file)).size;
        if (md.type === 'video') {
          videos += size;
          nVideo++;
          if (md.poster) posters += statSync(join(root, couple, person, md.poster)).size;
        } else {
          photos += size;
          nPhoto++;
        }
      }
    }
    const total = photos + videos + posters;
    const ok = total <= APP_BUDGET;
    over ||= !ok;
    console.log(
      `${ok ? 'OK  ' : 'FAIL'} édition ${edition} : ${formatBytes(total)} (${total} o) — ` +
        `${nPhoto} photo(s) ${formatBytes(photos)}, ${nVideo} vidéo(s) ${formatBytes(videos)}, posters ${formatBytes(posters)} — ` +
        (ok ? `marge ${formatBytes(APP_BUDGET - total)}` : `DÉPASSE de ${formatBytes(total - APP_BUDGET)}`),
    );
  }
  return over ? 1 : 0;
}

try {
  process.exit(main());
} catch (e) {
  console.error(e instanceof BuildError ? `ÉCHEC : ${e.message}` : e);
  process.exit(2);
}
