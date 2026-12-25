/**
 * E2E (Chromium headless, 407×885, tactile) — tranche 10 : goûts du couple, rapport de problème anonyme, nouveautés.
 *   npx tsx tests/e2e/gouts.e2e.ts
 * Build de TEST de l'édition demo, verrou actif (PIN). Zéro requête hors origine.
 * ♥ / bof / pas pour nous, exclusion définitive, proposition d'étiquette, proposition de redescendre, « Ce que l'app a retenu »,
 * tout effacer, persistance, rapport anonyme, journal des nouveautés. Aucun appel réseau.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { serve } from './lib.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SCRATCH = process.env.CB_E2E_DIR ?? '/tmp/claude-0/s/774113948898/scratchpad/e2e-gouts';
const PIN = JSON.parse(readFileSync(join(ROOT, 'client.config.json'), 'utf8')).pin as string;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = createRequire(import.meta.url)('playwright') as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Page = any;

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const T = (id: string) => `[data-testid=${id}]`;

async function enter(page: Page, code: string) {
  for (const d of code) await page.click(`[data-testid=key-${d}]`);
}
async function boot(page: Page, origin: string) {
  await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.lock.on', { timeout: 45_000 });
  await page.waitForSelector('html[data-ready="1"]', { timeout: 90_000 });
  await enter(page, PIN);
  await page.waitForSelector('html[data-opening="playing"]', { timeout: 10_000 });
  await page.mouse.click(200, 400);
  await page.waitForSelector('html[data-opening="done"]', { timeout: 15_000 });
  await page.waitForSelector(T('cover'));
}
const openJeux = async (p: Page) => {
  if (!(await p.isVisible(T('couple-panel')))) {
    await p.click(T('open-couple'));
    await p.waitForSelector(T('couple-tab-jeux'));
  }
  await p.click(T('couple-tab-jeux'));
  await p.waitForSelector(`${T('jeux-menu')}, ${T('jeux-game')}`);
  if (await p.isVisible(T('jeux-game'))) await p.click(T('jeu-back'));
  await p.waitForSelector(T('jeux-menu'));
};
const open = async (p: Page, id: string) => {
  await p.click(T(`jeu-open-${id}`));
  await p.waitForSelector(T('jeux-game'));
};
const back = async (p: Page) => {
  await p.click(T('jeu-back'));
  await p.waitForSelector(T('jeux-menu'));
};
const setLevels = async (p: Page, m: string, mo: string) => {
  await p.click(T('couple-tab-reglages'));
  await p.waitForSelector(T('piment-madame'));
  await p.selectOption(T('piment-madame'), m);
  await p.waitForFunction((v: string) => (document.querySelector('[data-testid=piment-madame]') as HTMLSelectElement).value === v, m);
  await p.selectOption(T('piment-monsieur'), mo);
  await p.waitForFunction((v: string) => (document.querySelector('[data-testid=piment-monsieur]') as HTMLSelectElement).value === v, mo);
  await p.click(T('couple-tab-jeux'));
  await p.waitForSelector(T('jeux-menu'));
};
const text = async (p: Page, sel: string): Promise<string> => (await p.textContent(sel)) ?? '';
const attr = (p: Page, sel: string, a: string): Promise<string> => p.getAttribute(sel, a);

async function twoFingerDoubleTap(p: Page) {
  const cdp = await p.context().newCDPSession(p);
  const pts = [{ x: 120, y: 300, id: 1 }, { x: 280, y: 320, id: 2 }];
  for (let i = 0; i < 2; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts });
    await p.waitForTimeout(60);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await p.waitForTimeout(120);
  }
}


async function main() {
  rmSync(SCRATCH, { recursive: true, force: true });
  mkdirSync(SCRATCH, { recursive: true });
  const b = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/build.ts'), '--couple=demo', '--edition=madame'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CB_TEST: '1', CB_BUILD_DIR: join(SCRATCH, 'build') } });
  if (b.status !== 0) throw new Error(`build : ${b.stdout}${b.stderr}`);
  const s = await serve(join(SCRATCH, 'build', 'demo-madame'));
  const origin = `http://127.0.0.1:${s.port}`;
  const browser = await chromium.launch();
  const outbound: string[] = [];
  const ctx = await browser.newContext({ viewport: { width: 407, height: 885 }, deviceScaleFactor: 1, hasTouch: true, serviceWorkers: 'block' });
  await ctx.route('**/*', (route: { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => {
    const u = route.request().url();
    if (u.startsWith(origin) || u.startsWith('blob:') || u.startsWith('data:')) return route.continue();
    outbound.push(u);
    return route.abort();
  });
  await ctx.addInitScript(() => {
    (globalThis as unknown as { __name: (f: unknown) => unknown }).__name = (f: unknown) => f;
    localStorage.setItem('cb-test-lock', '1');
  });
  const p = await ctx.newPage();
  const errors: string[] = [];
  p.on('pageerror', (e: Error) => { errors.push(e.message); console.log('pageerror:', e.message); });
  try {
    await boot(p, origin);
    await openJeux(p);
    await setLevels(p, '1', '1');

    // ---------- ♥ / bof / pas pour nous sur une carte ----------
    await open(p, 'qoa');
    await p.click(T('qoa-amb-romantique'));
    await p.waitForSelector(T('qoa-turn'));
    await p.click(T('qoa-action'));
    await p.waitForSelector(T('qoa-card'));
    check('trois boutons sous la carte : ♥, bof, pas pour nous', (await p.locator(`${T('qoa-card')} ~ div ${T('gouts-bar')} button`).count()) === 3 || (await p.locator(T('gouts-bar')).locator('button').count()) === 3);
    const excluded = await attr(p, T('qoa-card'), 'data-id');
    await p.click(T('vote-non'));
    check('« pas pour nous » : message clair (ne reviendra plus)', /ne reviendra plus/.test(await text(p, T('gouts-excluded'))));
    check('le bouton choisi est marqué', (await attr(p, T('vote-non'), 'aria-pressed')) === 'true');
    await p.click(T('qoa-done'));
    let back1 = 0;
        for (let i = 0; i < 70; i++) {
      await p.waitForSelector(T('qoa-turn'));
      await p.click(T('qoa-action'));
      await p.waitForSelector(T('qoa-card'));
      const id = await attr(p, T('qoa-card'), 'data-id');
      if (id === excluded) back1++;
      if (i === 3) await p.click(T('vote-love'));
      await p.click(T('qoa-done'));
    }
    check('70 tirages (plusieurs tours du paquet) : la carte écartée ne revient jamais', back1 === 0, `retours ${back1}`);
    check('♥ : bouton marqué, recliquer le retire', await (async () => {
      await p.waitForSelector(T('qoa-turn'));
      await p.click(T('qoa-action'));
      await p.waitForSelector(T('qoa-card'));
      const pressed = (v: boolean) => p.waitForFunction((x: boolean) => document.querySelector('[data-testid=vote-bof]')?.getAttribute('aria-pressed') === String(x), v, { timeout: 5000 }).then(() => true, () => false);
      await p.click(T('vote-bof'));
      const on = await pressed(true);
      await p.click(T('vote-bof'));
      return on && (await pressed(false));
    })());
    await p.click(T('qoa-done'));
    await back(p);

    // ---------- carte du jour ----------
    await open(p, 'jour');
    const d0 = await attr(p, T('jour-card'), 'data-id');
    check('carte du jour : boutons de vote présents', (await p.locator(T('gouts-bar')).count()) === 1);
    await p.click(T('vote-non'));
    let seenDay = false;
    let prev = d0;
    for (let i = 0; i < 25; i++) {
      await p.click(T('jour-pass'));
      await p.waitForFunction((x: string) => document.querySelector('[data-testid=jour-card]')?.getAttribute('data-id') !== x, prev, { timeout: 5000 });
      prev = await attr(p, T('jour-card'), 'data-id');
      if (prev === d0) seenDay = true;
    }
    check('carte du jour : une carte écartée ne revient pas, même en passant 25 fois', !seenDay);
    await back(p);

    // ---------- proposition d'étiquette après 3 « pas pour nous » ----------
    await open(p, 'qoa');
    await p.click(T('qoa-amb-love'));
    await p.waitForSelector(T('qoa-turn'));
    let proposed = false;
    for (let i = 0; i < 60 && !proposed; i++) {
      await p.click(T('qoa-action'));
      await p.waitForSelector(T('qoa-card'));
      await p.click(T('vote-non'));
      await p.waitForSelector(T('gouts-excluded'));
      proposed = await p.isVisible(T('gouts-propose'));
      if (!proposed) { await p.click(T('qoa-done')); await p.waitForSelector(T('qoa-turn')); }
    }
    check('après 3 « pas pour nous » sur une même étiquette : l’app PROPOSE de la mettre de côté', proposed);
    const tag = proposed ? await attr(p, T('gouts-propose'), 'data-tag') : '';
    check('aucune exclusion silencieuse : on demande, avec « Non merci » possible', proposed && (await p.isVisible(T('gouts-aside-no'))));
    if (proposed) await p.click(T('gouts-aside-yes'));
    await back(p);

    // ---------- Ce que l'app a retenu ----------
    await open(p, 'gouts');
    check('écran « Ce que l’app a retenu » : écartés listés', (await p.locator(`${T('gouts-non')} li`).count()) >= 3);
    check('étiquette mise de côté listée et remettable', tag !== '' && (await attr(p, T('gouts-aside-item'), 'data-tag')) === tag);
    check('mes ♥ listés', (await p.locator(`${T('gouts-love')} li`).count()) >= 1);
    check('rien n’indique QUI a écarté (le non de l’autre n’est jamais montré)', (await p.locator(T('gouts-total-excluded')).count()) === 0 && !/pour vous deux|le non de l’un/.test(await text(p, T('gouts-panel'))));
    check('aucun débordement horizontal à 407 px', await p.evaluate(() => { const r = document.querySelector('[data-testid=couple-panel]')!; return r.scrollWidth <= r.clientWidth + 1; }));
    const nonBefore = await p.locator(`${T('gouts-non')} li`).count();
    await p.locator(`${T('gouts-non')} ${T('gouts-change')}`).first().click();
    await p.waitForFunction((n: number) => document.querySelectorAll('[data-testid=gouts-non] li').length < n || !document.querySelector('[data-testid=gouts-non]'), nonBefore);
    check('corriger : « Je change d’avis » remet l’élément en jeu', true);
    await p.click(T('gouts-aside-restore'));
    await p.waitForSelector(T('gouts-aside-empty'));
    check('remettre une étiquette de côté', true);
    check('envoi des goûts par le canal chiffré proposé', await p.isVisible(T('gouts-send')));

    // ---------- persistance ----------
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForSelector('.lock.on', { timeout: 45_000 });
    await p.waitForSelector('html[data-ready="1"]', { timeout: 90_000 });
    await enter(p, PIN);
    await p.waitForSelector(T('cover'), { timeout: 15_000 });
    await p.click(T('open-couple'));
    await p.click(T('couple-tab-jeux'));
    await p.waitForSelector(T('jeux-menu'));
    await open(p, 'gouts');
    check('après rechargement : les goûts sont conservés', (await p.locator(`${T('gouts-non')} li`).count()) >= 2 && (await p.locator(`${T('gouts-love')} li`).count()) >= 1);

    // ---------- proposition de redescendre (jamais de monter) ----------
    await back(p);
    await setLevels(p, '2', '2');
    await open(p, 'jour');
    for (let i = 0; i < 6; i++) await p.click(T('jour-pass'));
    await back(p);
    await open(p, 'gouts');
    check('6 « passer » au niveau 2 : l’app PROPOSE de redescendre', await p.isVisible(T('gouts-lower')));
    await p.click(T('gouts-lower-yes'));
    await p.waitForSelector(T('gouts-panel'));
    await back(p);
    await p.click(T('couple-tab-reglages'));
    await p.waitForSelector(T('piment-madame'));
    check('niveau redescendu à 1 (le sien), l’autre inchangé', (await p.inputValue(T('piment-madame'))) === '1' && (await p.inputValue(T('piment-monsieur'))) === '2');
    await p.click(T('couple-tab-jeux'));
    await p.waitForSelector(T('jeux-menu'));
    await setLevels(p, '1', '1');
    await open(p, 'gouts');
    check('au niveau 1, jamais de proposition de monter ni de descendre', !(await p.isVisible(T('gouts-lower'))));

    // ---------- rapport de problème anonyme (depuis l'écran des goûts : écran = gouts) ----------
    await p.evaluate(() => (document.querySelector('[data-testid=tools-report]') as HTMLElement).click());
    await p.waitForSelector(T('report-text'));
    const rep = await p.inputValue(T('report-text'));
    const lines = rep.split('\n').filter(Boolean);
    const allowed: RegExp[] = [/^Rapport de problème \(anonyme\)$/, /^Date : \d{4}-\d{2}-\d{2}$/, /^Version de l’app : 1\.5$/, /^Navigateur : /, /^Écran : gouts$/, /^Code d’erreur : [A-Za-z][A-Za-z0-9_.-]*$|^Code d’erreur : aucun$/, /^Espace utilisé par l’app : /, /^Médias par mois \(janvier à décembre\) : (\d+, ){11}\d+$/, /^Ce rapport ne contient aucune/];
    check('rapport : seulement les champs prévus', lines.length === 9 && lines.every((l: string, i: number) => allowed[i].test(l)), rep);
    check('rapport : jamais de contenu du couple (cartes, tags, PIN)', !new RegExp(`${PIN}|carte:|defi:|c-\\d{3}`).test(rep) && !/massage|exterieur/i.test(rep.split('\n\n')[0]));
    check('rapport : relu en clair, copiable, partageable, téléchargeable (rien d’automatique)', (await p.isVisible(T('report-copy'))) && (await p.isVisible(T('report-share'))) && (await p.isVisible(T('report-download'))) && (await attr(p, T('report-text'), 'readonly')) !== null);
    await p.click(T('report-close'));
    check('fermer le rapport : aucun envoi', outbound.length === 0 && !(await p.isVisible(T('report-panel'))));

    // ---------- nouveautés ----------
    await p.evaluate(() => (document.querySelector('[data-testid=tools-news]') as HTMLElement).click());
    await p.waitForSelector(T('news-panel'));
    check('nouveautés : version et entrées en français', (await text(p, T('news-version'))) === 'Version 1.5' && (await p.locator(T('news-item')).count()) >= 2);
    check('première ouverture : les nouveautés sont signalées', (await attr(p, `${T('news-item')} >> nth=0`, 'data-new')) === 'true');
    await p.click(T('news-close'));
    await p.evaluate(() => (document.querySelector('[data-testid=tools-news]') as HTMLElement).click());
    await p.waitForSelector(T('news-panel'));
    check('seconde ouverture : plus signalées comme nouvelles', (await attr(p, `${T('news-item')} >> nth=0`, 'data-new')) === 'false');
    await p.click(T('news-close'));

    // ---------- tout effacer ----------
    await p.click(T('gouts-reset'));
    await p.click(T('gouts-reset-yes'));
    await p.waitForSelector(T('gouts-non-empty'));
    check('tout effacer : plus rien de retenu', (await p.isVisible(T('gouts-love-empty'))) && (await p.isVisible(T('gouts-aside-empty'))));

    // ---------- ambiance entièrement écartée (par l'autre : jamais dit) ----------
    const ids: string[] = JSON.parse(readFileSync(join(ROOT, 'content', 'jeux', 'qoa-romantique-love.json'), 'utf8')).items.filter((c: { ambiance: string }) => c.ambiance === 'romantique').map((c: { id: string }) => c.id);
    await p.evaluate(async (list: string[]) => {
      const db: IDBDatabase = await new Promise((res, rej) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      await new Promise<void>((res, rej) => {
        const t = db.transaction('meta', 'readwrite');
        t.objectStore('meta').put({ mine: {}, theirs: Object.fromEntries(list.map((id) => [`carte:${id}`, 'non'])), theirsAside: [], aside: [], refused: [], passes: { 1: 0, 2: 0, 3: 0 }, lowerDismissed: { 1: 0, 2: 0, 3: 0 }, theirsAt: 1, modified: 1 }, 'gouts-state');
        t.oncomplete = () => res();
        t.onerror = () => rej(t.error);
      });
      db.close();
    }, ids);
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForSelector('.lock.on', { timeout: 45_000 });
    await p.waitForSelector('html[data-ready="1"]', { timeout: 90_000 });
    await enter(p, PIN);
    await p.waitForSelector(T('cover'), { timeout: 15_000 });
    await p.click(T('open-couple'));
    await p.click(T('couple-tab-jeux'));
    await p.waitForSelector(T('jeux-menu'));
    await open(p, 'qoa');
    check('ambiance entièrement écartée : grisée, sans dire qui a écarté', await p.isDisabled(T('qoa-amb-romantique')) && !(await p.isDisabled(T('qoa-amb-love'))));
    await back(p);
    await open(p, 'gouts');
    check('écran des goûts : aucun total qui mêle les non (rien à déduire du non de l’autre)', (await p.locator(T('gouts-total-excluded')).count()) === 0 && (await p.locator(`${T('gouts-non')} li`).count()) === 0);
    await back(p);

    // ---------- masquage rapide ----------
    await twoFingerDoubleTap(p);
    await p.waitForSelector(T('decoy'), { timeout: 5000 });
    const hid = await p.evaluate(() => ({ panel: !!document.querySelector('[data-testid=couple-panel]'), locked: document.querySelector('.lock')!.classList.contains('on') }));
    check('masquage rapide : panneau fermé, verrou posé', !hid.panel && hid.locked);

    check('zéro requête réseau hors origine', outbound.length === 0, outbound.join(' '));
    check('aucune erreur JavaScript', errors.length === 0, errors.join(' | '));
  } finally {
    await ctx.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
    s.server.close();
  }
  console.log(failures ? `\n${failures} ÉCHEC(S)` : '\nTOUT PASSE');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
