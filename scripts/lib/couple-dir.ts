import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { BuildError, resolveDirs, ROOT } from './stage.ts';

/** Dossier des couples factices générés par `npm run seed` (hors assets/, ignoré par git). */
export const SEED_DIR = join(ROOT, 'seed-data');

/** Racine contenant <couple>/manifest.json : assets/ d'abord, puis seed-data/. */
export function findCoupleRoot(couple: string): string {
  const { ASSETS_DIR } = resolveDirs();
  for (const r of [ASSETS_DIR, SEED_DIR]) if (existsSync(join(r, couple, 'manifest.json'))) return r;
  throw new BuildError(`Couple « ${couple} » introuvable (ni assets/${couple}/ ni seed-data/${couple}/).`);
}
