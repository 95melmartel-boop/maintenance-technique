import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appNameFor, BuildError, parseArgs } from '../scripts/lib/stage.ts';
import { buildMonthGrid, frenchHolidays, isoWeekNumber, toIso, easterSunday } from '../src/calendar/index.ts';
import { MediaStore } from '../src/media/db.ts';
import { ensureSessionMedia, seedKey } from '../src/media/session.ts';
import type { EditionData } from '../src/ui/edition.ts';
import { loadGouts, saveGouts } from '../src/gouts/store.ts';
import { emptyGouts, setVote } from '../src/gouts/engine.ts';
import { makePng } from './fixtures/geo.ts';

const ROOT = resolve(import.meta.dirname, '..');
const cfg = { year: 2027, appName: 'Calendrier 2027', couple: 'demo', edition: 'madame' } as never;

describe('année suivante : arguments', () => {
  it('--annee=2028 accepté ; invalide refusé ; sans argument : l’année de la config', () => {
    expect(parseArgs(['--annee=2028'], cfg).annee).toBe(2028);
    expect(parseArgs([], cfg).annee).toBeUndefined();
    for (const bad of ['--annee=28', '--annee=abcd', '--annee=1800', '--annee=2300', '--annee=']) expect(() => parseArgs([bad], cfg)).toThrow(BuildError);
    expect(() => parseArgs(['--annee=2028', '--zzz=1'], cfg)).toThrow(/inconnu/);
  });
  it('le nom de l’app suit l’année', () => {
    expect(appNameFor(cfg, 2028)).toBe('Calendrier 2028');
    expect(appNameFor(cfg, 2027)).toBe('Calendrier 2027');
    expect(appNameFor({ year: 2027, appName: 'Notre année' } as never, 2028)).toBe('Notre année');
  });
});

describe('calendrier 2028 : fériés et lundi', () => {
  const h = new Map(frenchHolidays(2028).map((x) => [x.iso, x.name]));
  it('Pâques 2028 : 16 avril ; fériés mobiles', () => {
    expect(toIso(easterSunday(2028))).toBe('2028-04-16');
    expect(h.get('2028-04-17')).toBe('Lundi de Pâques');
    expect(h.get('2028-05-25')).toBe('Ascension');
    expect(h.get('2028-06-05')).toBe('Lundi de Pentecôte');
    expect(h.size).toBe(11);
  });
  it('fériés fixes 2028 (dont ceux qui tombent un week-end)', () => {
    for (const d of ['2028-01-01', '2028-05-01', '2028-05-08', '2028-07-14', '2028-08-15', '2028-11-01', '2028-11-11', '2028-12-25']) expect(h.has(d), d).toBe(true);
    expect(h.has('2028-04-16')).toBe(false); // dimanche de Pâques : pas un férié légal
  });
  it('semaine commençant lundi : janvier 2028 débute un samedi, février compte 29 jours', () => {
    const jan = buildMonthGrid(2028, 1);
    expect(jan.weekdayLabels[0]).toBe('lun.');
    const first = jan.weeks[0].days;
    expect(first[0].iso).toBe('2027-12-27'); // lundi
    expect(first[0].inMonth).toBe(false);
    expect(first[5].iso).toBe('2028-01-01'); // samedi
    expect(first[5].holiday).toBe('Jour de l\u2019an'.replace('\u2019', "'"));
    expect(first[5].weekday).toBe(6);
    expect(jan.weeks.every((w) => w.days[0].weekday === 1)).toBe(true);
    const feb = buildMonthGrid(2028, 2).weeks.flatMap((w) => w.days).filter((d) => d.inMonth);
    expect(feb).toHaveLength(29);
    expect(feb[28].iso).toBe('2028-02-29');
    expect(buildMonthGrid(2028, 2).weeks[0].days[0].iso).toBe('2028-01-31'); // 1er février 2028 = mardi
    expect(isoWeekNumber({ year: 2028, month: 1, day: 3 })).toBe(1);
    expect(isoWeekNumber({ year: 2028, month: 1, day: 1 })).toBe(52);
    expect(buildMonthGrid(2028, 12).weeks.at(-1)!.days.at(-1)!.iso).toBe('2028-12-31'); // dimanche
  });
});

describe('année suivante : les données du couple sont conservées', () => {
  const png = makePng();
  const mk = (year: number, appName: string): EditionData => ({
    edition: 'madame', year, appName, openingMessages: [],
    lock: { record: { salt: '', hash: '', iterations: 1, length: 4 }, delaySeconds: 30 },
    theme: { background: '#000000', surface: '#000000', text: '#ffffff', accent: '#ffffff', holiday: '#ffffff' },
    months: [{ month: 1, cover: 0, media: [{ src: 'media/ed-madame-01-1.png', type: 'photo', poster: null, crop: null, caption: '', bytes: png.file.length, sha256: 'sha-a' }] }],
  });
  const roomy = async () => ({ usage: 0, quota: 100e9 });
  it('même empreinte de séance en 2027 et 2028 : rien n’est rechargé, ajouts, votes et albums intacts', async () => {
    expect(seedKey(mk(2027, 'Calendrier 2027'))).toBe(seedKey(mk(2028, 'Calendrier 2028')));
    const s = await MediaStore.open({ factory: new IDBFactory() });
    const log: string[] = [];
    const f = (async (u: string) => (log.push(u), new Response(new Uint8Array(png.file)))) as unknown as typeof fetch;
    await ensureSessionMedia(s, mk(2027, 'Calendrier 2027'), { fetchFn: f, estimate: roomy });
    const client = await s.add(5, { origin: 'client', kind: 'photo', mime: 'image/png', blob: new Blob(['mes ajouts']) });
    await s.putAlbum({ id: 'a1', origin: 'album', from: 'monsieur', kind: 'photo', mime: 'image/png', size: 3, blob: new Blob(['xyz']), poster: null, modified: 1, receivedAt: 1 });
    await s.setMeta('jeux-state', { piment: { madame: 3, monsieur: 2 } });
    const g = emptyGouts();
    setVote(g, 'carte:c-001', 'non', ['bain'], 1);
    await saveGouts(s, g);
    log.length = 0;
    // L'app 2028 démarre sur la même base : aucun média rechargé, tout est là.
    const r = await ensureSessionMedia(s, mk(2028, 'Calendrier 2028'), { fetchFn: f, estimate: roomy });
    expect(r).toMatchObject({ written: 0, updated: 0, skippedFull: 0 });
    expect(log).toEqual([]);
    expect((await s.listMonth(5)).map((x) => x.id)).toEqual([client.id]);
    expect((await s.listAlbum())[0].id).toBe('a1');
    expect(await s.getMeta('jeux-state')).toEqual({ piment: { madame: 3, monsieur: 2 } });
    expect((await loadGouts(s)).mine['carte:c-001'].v).toBe('non');
  });
});

describe('build --annee=2028', () => {
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'cb-annee-'));
    cpSync(join(ROOT, 'assets/demo'), join(tmp, 'assets/demo'), { recursive: true });
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));
  const run = (extra: string[], edition = 'madame') =>
    spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/build.ts'), '--couple=demo', `--edition=${edition}`, ...extra], {
      cwd: ROOT, encoding: 'utf8', env: { ...process.env, CB_ASSETS_DIR: join(tmp, 'assets'), CB_BUILD_DIR: join(tmp, 'build') },
    });
  const bundle = (dir: string) => readdirSync(join(dir, 'assets')).filter((n) => n.endsWith('.js')).map((n) => readFileSync(join(dir, 'assets', n), 'utf8')).join('\n');

  it('génère le calendrier 2028 (nom de l’app et données d’édition), étanchéité conservée', () => {
    const r = run(['--annee=2028']);
    expect(r.status, r.stderr).toBe(0);
    const dir = join(tmp, 'build/demo-madame');
    expect(JSON.parse(readFileSync(join(dir, 'manifest.webmanifest'), 'utf8')).name).toBe('Calendrier 2028');
    expect(bundle(dir)).toMatch(/year:\s*2028|"year":\s*2028/);
    expect(bundle(dir)).not.toMatch(/"year":\s*2027/);
    // L'autre édition : toujours générée séparément, sans média de l'autre personne (le build échoue sinon).
    expect(run(['--annee=2028'], 'monsieur').status).toBe(0);
    expect(existsSync(join(tmp, 'build/demo-monsieur/index.html'))).toBe(true);
  }, 120_000);

  it('sans --annee : année de client.config.json ; année invalide : exit non nul, rien laissé', () => {
    const ok = run([]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(tmp, 'build/demo-madame/manifest.webmanifest'), 'utf8')).name).toBe('Calendrier 2027');
    const bad = run(['--annee=20x8']);
    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toMatch(/--annee invalide/);
    expect(readdirSync(join(tmp, 'build')).filter((n) => n.startsWith('.tmp-') || n === '.staging')).toEqual([]);
  }, 120_000);
});
