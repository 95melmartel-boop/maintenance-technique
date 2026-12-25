import { spawnSync } from 'node:child_process';
import { existsSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..');
const ids = ['vitest-seed-ok', 'vitest-seed-over'];
afterAll(() => ids.forEach((id) => rmSync(join(ROOT, 'seed-data', id), { recursive: true, force: true })));

const run = (script: string, ...args: string[]) =>
  spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts', script), ...args], { cwd: ROOT, encoding: 'utf8' });

describe('npm run seed / budget', () => {
  it('pire cas 3 vidéos/mois de 450 Mo (fichiers creux) : 16,2 Go par édition, budget OK (exit 0)', () => {
    const s = run('seed.ts', '--per-month=3', '--all-video', '--couple=vitest-seed-ok');
    expect(s.status, s.stderr).toBe(0);
    const f = join(ROOT, 'seed-data/vitest-seed-ok/madame/seed-12-3.mp4');
    expect(statSync(f).size).toBe(450_000_000);
    expect(statSync(f).blocks * 512).toBeLessThan(1_000_000); // creux : rien de réel sur le disque
    const b = run('budget.ts', '--couple=vitest-seed-ok');
    expect(b.status, b.stdout + b.stderr).toBe(0);
    expect(b.stdout).toMatch(/OK +édition madame : 16,2 Go/);
    expect(b.stdout).toMatch(/36 vidéo\(s\)/);
  }, 60_000);

  it('au-delà de 20 Go : exit non nul', () => {
    expect(run('seed.ts', '--per-month=3', '--all-video', '--size=600M', '--couple=vitest-seed-over').status).toBe(0);
    const b = run('budget.ts', '--couple=vitest-seed-over');
    expect(b.status).toBe(1);
    expect(b.stdout).toMatch(/FAIL édition monsieur : 21,6 Go/);
  }, 60_000);

  it('demo : budget OK ; couple inconnu : erreur', () => {
    expect(run('budget.ts', '--couple=demo').status).toBe(0);
    expect(run('budget.ts', '--couple=nexistepas').status).toBe(2);
    expect(existsSync(join(ROOT, 'assets/nexistepas'))).toBe(false);
  }, 60_000);
});
