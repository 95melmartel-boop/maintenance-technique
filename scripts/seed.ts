/**
 * npm run seed -- --per-month=3 --all-video [--size=450M] [--couple=pire-cas] [--force]
 *
 * Génère un couple FACTICE « pire cas de stockage » dans seed-data/<couple>/ (hors assets/, ignoré par
 * git) : 12 mois × N médias pour chaque personne, vidéos de taille DÉCLARÉE réaliste (450 Mo par défaut,
 * H.265 1440p ~12 Mbps × ~5 min). Les fichiers sont CREUX (sparse) : en-tête MP4 réel de quelques
 * centaines d'octets puis un trou — taille apparente 450 Mo, quasi rien sur le disque. Si le système de
 * fichiers ne gère pas les fichiers creux, le script vérifie l'espace libre (df) avant d'écrire et
 * s'arrête si ça ne tient pas (utiliser alors --size=10M pour un test réduit).
 * Sert à `npm run budget -- --couple=pire-cas`. Ne pas builder ce couple.
 */
import { closeSync, existsSync, mkdirSync, openSync, rmSync, statfsSync, statSync, writeFileSync, writeSync, ftruncateSync } from 'node:fs';
import { join } from 'node:path';
import { formatBytes } from '../src/media/quota.ts';
import { Canvas } from './lib/png.ts';
import { SEED_DIR } from './lib/couple-dir.ts';
import { BuildError } from './lib/stage.ts';

function parseSize(s: string): number {
  const m = /^(\d+(?:\.\d+)?)([kKmMgG]?)$/.exec(s);
  if (!m) throw new BuildError(`--size invalide : « ${s} » (ex. 450M, 10M, 1.2G)`);
  const mult = { '': 1, k: 1e3, m: 1e6, g: 1e9 }[m[2].toLowerCase() as '' | 'k' | 'm' | 'g'];
  return Math.round(Number(m[1]) * mult);
}

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const box = (type: string, body: number[]) => [...be32(body.length + 8), ...Buffer.from(type, 'latin1'), ...body];

/** En-tête MP4 minimal (ftyp + moov/mvhd + en-tête mdat couvrant le reste du fichier). */
function mp4Header(total: number): Buffer {
  const ftyp = box('ftyp', [...Buffer.from('isom'), 0, 0, 2, 0, ...Buffer.from('isomhvc1')]);
  const moov = box('moov', box('mvhd', new Array(100).fill(0)));
  const mdatSize = total - ftyp.length - moov.length;
  if (mdatSize < 8 || mdatSize > 0xffffffff) throw new BuildError('--size hors limites (16 o .. 4 Go)');
  return Buffer.from([...ftyp, ...moov, ...be32(mdatSize), ...Buffer.from('mdat')]);
}

function main() {
  const argv = process.argv.slice(2);
  const get = (k: string) => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
  const unknown = argv.filter((a) => !/^--(per-month|size|couple)=/.test(a) && a !== '--all-video' && a !== '--force');
  if (unknown.length) throw new BuildError(`Argument(s) inconnu(s) : ${unknown.join(' ')}`);
  const perMonth = Number(get('per-month') ?? 3);
  if (![1, 2, 3].includes(perMonth)) throw new BuildError('--per-month doit valoir 1, 2 ou 3');
  const allVideo = argv.includes('--all-video');
  const size = parseSize(get('size') ?? (allVideo ? '450M' : '10M'));
  const couple = get('couple') ?? 'pire-cas';
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(couple) || couple === 'demo') throw new BuildError(`--couple invalide : « ${couple} »`);
  const dir = join(SEED_DIR, couple);
  if (existsSync(dir)) {
    if (!argv.includes('--force')) throw new BuildError(`${dir} existe déjà (--force pour le régénérer).`);
    rmSync(dir, { recursive: true, force: true });
  }

  const perPerson = 12 * perMonth;
  const declared = 2 * perPerson * size;
  mkdirSync(SEED_DIR, { recursive: true });
  const fs = statfsSync(SEED_DIR);
  const free = fs.bavail * fs.bsize;
  console.log(`Espace libre (df) : ${formatBytes(free)} — taille déclarée à générer : ${formatBytes(declared)} (${2 * perPerson} fichiers de ${formatBytes(size)})`);

  // Sonde : le système de fichiers crée-t-il des fichiers creux ?
  mkdirSync(dir, { recursive: true });
  const probe = join(dir, '.sparse-probe');
  writeFileSync(probe, '');
  const pfd = openSync(probe, 'r+');
  ftruncateSync(pfd, 64 * 1024 * 1024);
  closeSync(pfd);
  const sparse = statSync(probe).blocks * 512 < 1024 * 1024;
  rmSync(probe);
  const realNeed = sparse ? 2 * perPerson * 64 * 1024 : declared;
  if (realNeed > free - 2e9) {
    rmSync(dir, { recursive: true, force: true });
    throw new BuildError(
      `Pas assez d'espace disque réel : ${formatBytes(realNeed)} nécessaires (fichiers ${sparse ? 'creux' : 'PLEINS : fichiers creux non gérés ici'}), ${formatBytes(free)} libres. Utilisez --size=10M.`,
    );
  }
  console.log(sparse ? 'Fichiers creux (sparse) : quasi aucun espace disque réel consommé.' : 'ATTENTION : fichiers creux non gérés, les octets sont réellement écrits.');

  const posterPng = (() => {
    const c = new Canvas(8, 8);
    c.rect(0, 0, 8, 8, [40, 30, 30]);
    return c.toPng();
  })();
  const manifest = { schemaVersion: 1, couple, madame: { months: [] as unknown[] }, monsieur: { months: [] as unknown[] } };
  for (const person of ['madame', 'monsieur'] as const) {
    const pdir = join(dir, person);
    mkdirSync(pdir, { recursive: true });
    for (let month = 1; month <= 12; month++) {
      const media = [];
      for (let i = 0; i < perMonth; i++) {
        const base = `seed-${String(month).padStart(2, '0')}-${i + 1}`;
        const release = { signed: true, date: '2026-12-01', ref: 'SEED-FACTICE' };
        if (allVideo) {
          const f = join(pdir, `${base}.mp4`);
          const fd = openSync(f, 'w');
          writeSync(fd, mp4Header(size));
          ftruncateSync(fd, size); // trou : taille apparente `size`, rien d'écrit
          closeSync(fd);
          writeFileSync(join(pdir, `${base}-poster.png`), posterPng);
          media.push({ file: `${base}.mp4`, type: 'video', poster: `${base}-poster.png`, release, crop: null, caption: '' });
        } else {
          const f = join(pdir, `${base}.png`);
          const fd = openSync(f, 'w');
          writeSync(fd, posterPng);
          ftruncateSync(fd, Math.max(size, posterPng.length)); // PNG + bourrage creux (budget uniquement)
          closeSync(fd);
          media.push({ file: `${base}.png`, type: 'photo', release, crop: null, caption: '' });
        }
      }
      manifest[person].months.push({ month, cover: 0, media });
    }
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const after = statfsSync(SEED_DIR);
  console.log(`OK : ${dir} — ${perPerson} médias par édition. Espace disque réellement consommé : ${formatBytes(free - after.bavail * after.bsize)}.`);
  console.log(`Vérifier : npm run budget -- --couple=${couple}   (supprimer : rm -rf seed-data/${couple})`);
}

try {
  main();
} catch (e) {
  console.error(e instanceof BuildError ? `ÉCHEC : ${e.message}` : e);
  process.exit(2);
}
