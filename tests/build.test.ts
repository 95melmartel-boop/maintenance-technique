import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..');

/** Lance le vrai script de build sur une COPIE temporaire du couple démo (assets/demo n'est jamais touché). */
function runBuild(tmp: string, edition: 'madame' | 'monsieur') {
  return spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/build.ts'), '--couple=demo', `--edition=${edition}`], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, CB_ASSETS_DIR: join(tmp, 'assets'), CB_BUILD_DIR: join(tmp, 'build') },
  });
}

describe('build : sortie atomique et étanchéité', () => {
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'cb-build-'));
    cpSync(join(ROOT, 'assets/demo'), join(tmp, 'assets/demo'), { recursive: true });
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  it('build valide : sortie présente, aucun .staging ni dossier temporaire', () => {
    const r = runBuild(tmp, 'madame');
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(join(tmp, 'build/demo-madame/index.html'))).toBe(true);
    expect(readdirSync(join(tmp, 'build'))).toEqual(['demo-madame']);
  }, 60_000);

  it('fuite (média de madame référencé côté monsieur) : exit non nul, rien laissé dans build/', () => {
    // Un build précédent réussi ne doit pas survivre à un build contaminé.
    expect(runBuild(tmp, 'madame').status).toBe(0);
    expect(existsSync(join(tmp, 'build/demo-madame'))).toBe(true);

    const a = join(tmp, 'assets/demo');
    copyFileSync(join(a, 'madame/seance-01.png'), join(a, 'monsieur/fuite.png'));
    const m = JSON.parse(readFileSync(join(a, 'manifest.json'), 'utf8'));
    m.monsieur.months[0].media[0].file = 'fuite.png';
    writeFileSync(join(a, 'manifest.json'), JSON.stringify(m));

    const r = runBuild(tmp, 'madame');
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/Étanchéité violée/);
    expect(existsSync(join(tmp, 'build/demo-madame'))).toBe(false);
    expect(existsSync(join(tmp, 'build/.staging'))).toBe(false);
    expect(readdirSync(join(tmp, 'build')).filter((n) => n.startsWith('.tmp-'))).toEqual([]);
  }, 60_000);

  it('manifeste invalide (release retirée) : exit non nul ET ancien build supprimé', () => {
    expect(runBuild(tmp, 'madame').status).toBe(0);
    expect(existsSync(join(tmp, 'build/demo-madame'))).toBe(true);
    const a = join(tmp, 'assets/demo');
    const m = JSON.parse(readFileSync(join(a, 'manifest.json'), 'utf8'));
    delete m.monsieur.months[0].media[0].release;
    writeFileSync(join(a, 'manifest.json'), JSON.stringify(m));
    const r = runBuild(tmp, 'madame');
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/release/);
    expect(existsSync(join(tmp, 'build/demo-madame'))).toBe(false);
  }, 60_000);
});

describe('build : budget 20 Go', () => {
  const seedId = 'vitest-build-gros';
  const out = mkdtempSync(join(tmpdir(), 'cb-budget-'));
  afterEach(() => {
    rmSync(join(ROOT, 'seed-data', seedId), { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  });
  it('édition de 21,6 Go (fichiers creux) : build refusé avant toute copie', () => {
    const seed = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/seed.ts'), '--per-month=3', '--all-video', '--size=600M', `--couple=${seedId}`], { cwd: ROOT, encoding: 'utf8' });
    expect(seed.status, seed.stderr).toBe(0);
    const r = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/build.ts'), `--couple=${seedId}`, '--edition=madame'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, CB_ASSETS_DIR: join(ROOT, 'seed-data'), CB_BUILD_DIR: out },
    });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/Budget dépassé : l'édition madame pèse 21,6\d* Go/);
    expect(existsSync(join(out, `${seedId}-madame`))).toBe(false);
  }, 60_000);
});
