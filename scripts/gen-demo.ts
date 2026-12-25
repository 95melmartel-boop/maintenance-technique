/**
 * Génère le couple d'exemple FACTICE assets/demo/ : dégradés + numéro du mois.
 * Aucune image réelle. Refuse d'écraser un dossier existant sans --force
 * (les originaux d'assets/ ne sont jamais modifiés à l'insu de l'utilisateur).
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Canvas, drawText, hsl, textWidth } from './lib/png.ts';
import type { CoupleManifest, MonthEntry, Person } from '../src/manifest/schema.ts';
import { validateManifest } from '../src/manifest/validate.ts';

const ROOT = resolve(import.meta.dirname, '..');
const COUPLE = 'demo';
const dir = join(ROOT, 'assets', COUPLE);

if (existsSync(join(dir, 'manifest.json')) && !process.argv.includes('--force')) {
  console.error(`assets/${COUPLE}/ existe déjà. Relancer avec --force pour régénérer les images FACTICES.`);
  process.exit(1);
}

// Nombre de médias par mois (seed minimal, varié 1..3), différent par personne.
const COUNTS: Record<Person, number[]> = {
  madame: [2, 1, 1, 3, 1, 1, 2, 1, 1, 1, 1, 2],
  monsieur: [1, 2, 1, 1, 3, 1, 1, 1, 2, 1, 1, 1],
};
const W = 480;
const H = 640;

function render(person: Person, month: number, index: number): Buffer {
  const c = new Canvas(W, H);
  const baseHue = person === 'madame' ? 330 : 205;
  const hue = (baseHue + month * 9 + index * 25) % 360;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const t = (y / H) * 0.75 + (x / W) * 0.25;
      c.set(x, y, ...hsl(hue, 0.45, 0.18 + 0.5 * t));
    }
  }
  const white: [number, number, number] = [250, 246, 240];
  const mm = String(month).padStart(2, '0');
  drawText(c, mm, (W - textWidth(mm, 28)) / 2, 180, 28, white);
  const tag = `${person === 'madame' ? 'MME' : 'MR'} ${index + 1}/${COUNTS[person][month - 1]}`;
  drawText(c, tag, (W - textWidth(tag, 6)) / 2, 420, 6, white);
  drawText(c, 'DEMO', (W - textWidth('DEMO', 4)) / 2, 560, 4, white);
  return c.toPng();
}

const manifest: CoupleManifest = { schemaVersion: 1, couple: COUPLE, madame: { months: [] }, monsieur: { months: [] } };

for (const person of ['madame', 'monsieur'] as const) {
  mkdirSync(join(dir, person), { recursive: true });
  let seq = 0;
  for (let month = 1; month <= 12; month++) {
    const entry: MonthEntry = { month, cover: 0, media: [] };
    for (let i = 0; i < COUNTS[person][month - 1]; i++) {
      // Noms volontairement neutres (seance-XX) : le mois vient du manifeste, pas du nom.
      const file = `seance-${String(++seq).padStart(2, '0')}.png`;
      writeFileSync(join(dir, person, file), render(person, month, i));
      entry.media.push({
        file,
        type: 'photo',
        release: { signed: true, date: '2026-11-02', ref: `DEMO-REL-${person.toUpperCase()}` },
        crop: null,
        caption: `Exemple factice ${month}.${i + 1}`,
      });
    }
    if (entry.media.length > 1 && month % 4 === 0) entry.cover = 1; // une couverture non-première pour tester
    manifest[person].months.push(entry);
  }
}

const v = validateManifest(manifest);
if (!v.ok) {
  console.error(v.errors.join('\n'));
  process.exit(1);
}
writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`assets/${COUPLE}/ généré (images FACTICES).`);
