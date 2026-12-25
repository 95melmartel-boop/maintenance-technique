import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BuildError, resolveDirs } from '../scripts/lib/stage.ts';

const ROOT = resolve(import.meta.dirname, '..');
const tmp = mkdtempSync(join(tmpdir(), 'cb-dirs-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('dossiers de build (stage.ts)', () => {
  it('par défaut : assets/ et build/ du projet', () => {
    const d = resolveDirs({});
    expect(d.ASSETS_DIR).toBe(join(ROOT, 'assets'));
    expect(d.BUILD_DIR).toBe(join(ROOT, 'build'));
  });
  it.each([
    ['égal à assets', (a: string) => a],
    ['dans assets', (a: string) => join(a, 'demo', 'out')],
  ])('refuse BUILD_DIR %s', (_n, f) => {
    const a = join(tmp, 'assets');
    expect(() => resolveDirs({ VITEST: 'true', CB_ASSETS_DIR: a, CB_BUILD_DIR: f(a) })).toThrow(BuildError);
    expect(() => resolveDirs({ VITEST: 'true', CB_ASSETS_DIR: a, CB_BUILD_DIR: f(a) })).toThrow(/Dossier de sortie interdit/);
  });
  it('refuse BUILD_DIR dans assets/ réel (via ..)', () => {
    expect(() => resolveDirs({ VITEST: 'true', CB_BUILD_DIR: join(ROOT, 'build', '..', 'assets', 'x') })).toThrow(/interdit/);
  });
  it('surcharges CB_* refusées hors test', () => {
    expect(() => resolveDirs({ CB_BUILD_DIR: join(tmp, 'b') })).toThrow(/réservée aux tests/);
    expect(() => resolveDirs({ CB_ASSETS_DIR: join(tmp, 'a') })).toThrow(/réservée aux tests/);
    expect(() => resolveDirs({ CB_TEST: '1', CB_BUILD_DIR: join(tmp, 'b') })).not.toThrow();
  });
  it('npm run build avec CB_BUILD_DIR hors test : exit non nul, message clair', () => {
    const env: NodeJS.ProcessEnv = { ...process.env, CB_BUILD_DIR: join(tmp, 'b') };
    delete env.VITEST;
    delete env.CB_TEST;
    const r = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/build.ts'), '--couple=demo', '--edition=madame'], { cwd: ROOT, encoding: 'utf8', env });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/réservée aux tests/);
  }, 30_000);
});
