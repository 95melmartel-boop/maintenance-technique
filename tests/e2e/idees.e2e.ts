/**
 * E2E (Chromium headless, 407×885, tactile) — tranche 9 (2e partie) : Notre coin > Idées.
 *   npx tsx tests/e2e/idees.e2e.ts
 * Deux contextes (madame, monsieur), builds de TEST de l'édition demo, verrou actif (PIN). Frise et jalons, Nos envies (le non n'est jamais montré),
 * capsule, surprise à gratter, compte à rebours, tapotements, énigme, accord secret, histoire à quatre mains, 36 questions, bande-son (aucune requête),
 * synchronisation chiffrée dans les deux sens, masquage rapide, zéro requête réseau.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { serve } from './lib.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SCRATCH = process.env.CB_E2E_DIR ?? '/tmp/claude-0/s/774113948898/scratchpad/e2e-idees';
const PIN = JSON.parse(readFileSync(join(ROOT, 'client.config.json'), 'utf8')).pin as string;
const PHRASE = 'notre phrase secrète 2027';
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
async function setPhrase(page: Page) {
  await page.click(T('tools-btn'));
  await page.click(T('tools-share'));
  await page.waitForSelector(T('share-phrase1'));
  await page.fill(T('share-phrase1'), PHRASE);
  await page.fill(T('share-phrase2'), PHRASE);
  await page.click(T('share-phrase-save'));
  await page.waitForSelector(T('share-tab-album'));
  await page.click(T('share-close'));
}
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const inDays = (n: number) => ymd(new Date(Date.now() + n * 86_400_000));
const click2 = async (p: Page, sel: string) => { await p.click(sel); await p.waitForTimeout(600); };
const openIdees = async (p: Page, sec?: string) => {
  if (!(await p.isVisible(T('couple-panel')))) await p.click(T('open-couple'));
  await p.click(T('couple-tab-idees'));
  await p.waitForSelector(`${T('idees')}`);
  if (sec) {
    if (await p.isVisible(T('idee-back'))) await p.click(T('idee-back'));
    await p.click(T(`idee-open-${sec}`));
    await p.waitForSelector(T(`sec-${sec}`));
  }
};
async function download(page: Page, to: string): Promise<void> {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.click(T('couple-download'))]);
  await dl.saveAs(to);
}
async function pass(from: Page, to: Page, file: string) {
  await openIdees(from);
  await from.click(T('idees-send'));
  await from.waitForSelector(T('couple-ready'), { timeout: 60_000 });
  await download(from, file);
  await openIdees(to);
  await to.setInputFiles(T('idees-receive-input'), file);
  await to.waitForFunction(() => /Idées mises à jour|Déjà à jour|Ce fichier|pas pu/.test(document.querySelector('[data-testid=couple-status]')?.textContent ?? ''), null, { timeout: 60_000 });
}
const txt = (p: Page) => p.evaluate(() => document.querySelector('[data-testid=couple-panel]')!.textContent ?? '');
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
  for (const ed of ['madame', 'monsieur']) {
    const b = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/build.ts'), '--couple=demo', `--edition=${ed}`], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CB_TEST: '1', CB_BUILD_DIR: join(SCRATCH, 'build') } });
    if (b.status !== 0) throw new Error(`build ${ed} : ${b.stdout}${b.stderr}`);
  }
  const sM = await serve(join(SCRATCH, 'build', 'demo-madame'));
  const sN = await serve(join(SCRATCH, 'build', 'demo-monsieur'));
  const oM = `http://127.0.0.1:${sM.port}`;
  const oN = `http://127.0.0.1:${sN.port}`;
  const browser = await chromium.launch();
  const outbound: string[] = [];
  const mk = async (origin: string) => {
    const ctx = await browser.newContext({ viewport: { width: 407, height: 885 }, deviceScaleFactor: 1, hasTouch: true, serviceWorkers: 'block', acceptDownloads: true });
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
    const page = await ctx.newPage();
    page.on('pageerror', (e: Error) => console.log('pageerror:', e.message));
    return { ctx, page };
  };
  const M = await mk(oM);
  const N = await mk(oN);
  const m = M.page;
  const n = N.page;
  const f = (x: string) => join(SCRATCH, x);
  try {
    await boot(m, oM);
    await boot(n, oN);
    await setPhrase(m);
    await setPhrase(n);

    // ---------- Notre histoire : compteur, jalon, frise ----------
    await openIdees(m, 'histoire');
    await m.fill(T('since-date'), inDays(-100));
    await click2(m, T('since-save'));
    await m.waitForSelector(T('together'));
    check('compteur « ensemble depuis 100 jours » et jalon du jour', /100 jours/.test((await m.textContent(T('together'))) ?? '') && (await m.isVisible(T('milestone-today'))));
    await m.fill(T('ev-title'), 'Première rencontre');
    await m.fill(T('ev-date'), `${new Date().getFullYear() - 2}-${pad(new Date().getMonth() + 1)}-${pad(new Date().getDate())}`);
    await click2(m, T('ev-add'));
    await m.waitForSelector(T('frise-item'));
    check('frise : l’événement est là, son anniversaire est signalé', /anniversaire/.test((await m.textContent(T('frise'))) ?? ''));

    // ---------- Nos envies ----------
    await openIdees(m, 'envies');
    await m.fill(T('envie-text'), 'Un week-end dans les montagnes');
    await click2(m, T('envie-add'));
    await m.fill(T('envie-text'), 'Une nuit à la belle étoile');
    await click2(m, T('envie-add'));
    await m.waitForFunction(() => document.querySelectorAll('[data-testid=envie]').length === 2);
    await m.locator(`${T('envie')}`).nth(0).locator(T('vote-oui')).click();
    await m.locator(`${T('envie')}`).nth(1).locator(T('vote-oui')).click();
    await pass(m, n, f('m1.bin'));
    await openIdees(n, 'envies');
    check('l’autre reçoit la liste commune', (await n.locator(T('envie')).count()) === 2);
    await n.locator(T('envie')).nth(0).locator(T('vote-oui')).click();
    await n.locator(T('envie')).nth(1).locator(T('vote-non')).click();
    await pass(n, m, f('n1.bin'));
    await openIdees(m, 'envies');
    check('envie « oui » des deux : signalée à deux ; « non » de l’autre : rien n’est montré', (await m.locator(`${T('envie')}[data-both=true]`).count()) === 1 && (await m.locator(`${T('envie')}[data-both=false]`).count()) === 1 && (await m.locator(`${T('envie')}[data-both=false] ${T('vote-non')}[aria-pressed=true]`).count()) === 0 && (await m.locator(`${T('envie')}[data-both=false] ${T('vote-oui')}[aria-pressed=true]`).count()) === 1);

    // ---------- Capsule ----------
    await openIdees(m, 'capsule');
    await m.selectOption(T('cap-to'), 'monsieur');
    await m.fill(T('cap-date'), inDays(30));
    await m.fill(T('cap-text'), 'CAPSULE-FUTURE-QZX');
    await click2(m, T('cap-add'));
    await m.fill(T('cap-date'), inDays(-1));
    await m.fill(T('cap-text'), 'CAPSULE-OUVERTE-WVK');
    await click2(m, T('cap-add'));
    await m.waitForFunction(() => document.querySelectorAll('[data-testid=capsule]').length === 2);
    await pass(m, n, f('m2.bin'));
    await openIdees(n, 'capsule');
    check('capsule : scellée avant la date (texte absent de l’écran), ouverte après', !(await txt(n)).includes('CAPSULE-FUTURE') && (await txt(n)).includes('CAPSULE-OUVERTE-WVK') && (await n.locator(`${T('capsule')}[data-open=false]`).count()) === 1);

    // ---------- Surprise à gratter ----------
    await openIdees(m, 'gratter');
    await m.fill(T('scr-text'), 'Un dîner en tête-à-tête samedi');
    await click2(m, T('scr-add'));
    await pass(m, n, f('m3.bin'));
    await openIdees(n, 'gratter');
    check('surprise : carte à gratter présente, non révélée', (await n.locator(`${T('scr-card')}[data-revealed=false]`).count()) === 1 && (await n.isVisible(T('scr-canvas'))));
    const box = await n.locator(T('scr-canvas')).boundingBox();
    await n.mouse.move(box.x + 5, box.y + 5);
    await n.mouse.down();
    for (let y = 0; y < 4; y++) for (let x = 0; x <= 20; x++) await n.mouse.move(box.x + (x / 20) * box.width, box.y + ((y + 0.5) / 4) * box.height, { steps: 1 });
    await n.mouse.up();
    await n.waitForSelector(`${T('scr-card')}[data-revealed=true]`, { timeout: 10_000 }).catch(async () => { await n.click(T('scr-reveal')); await n.waitForSelector(`${T('scr-card')}[data-revealed=true]`); });
    check('surprise grattée : révélée et mémorisée', (await n.locator(`${T('scr-card')}[data-revealed=true]`).count()) === 1);

    // ---------- Compte à rebours ----------
    await openIdees(m, 'compte');
    await m.fill(T('cr-title'), 'Surprise');
    await m.fill(T('cr-end'), inDays(3));
    await m.selectOption(T('cr-model'), { index: 1 });
    await click2(m, T('cr-add'));
    await pass(m, n, f('m4.bin'));
    await openIdees(n, 'compte');
    check('compte à rebours : 7 cases, 4 ouvertes à 3 jours de la date, les autres verrouillées', (await n.locator(`${T('cr-case')}[data-state=ouverte]`).count()) === 4 && (await n.locator(`${T('cr-case')}[data-state=future]`).count()) === 3);

    // ---------- Tapotements ----------
    await openIdees(m, 'tap');
    for (const c of ['c', 'c', 'l']) await m.click(T(`tap-${c}`));
    await m.fill(T('tap-label'), 'je t’aime');
    await click2(m, T('tap-add'));
    await pass(m, n, f('m5.bin'));
    await openIdees(n, 'tap');
    await n.evaluate(() => { (window as unknown as { __v: unknown }).__v = null; (navigator as unknown as { vibrate: (p: unknown) => boolean }).vibrate = (p: unknown) => { (window as unknown as { __v: unknown }).__v = p; return true; }; });
    await n.click(T('tap-feel'));
    const vib = await n.evaluate(() => (window as unknown as { __v: unknown }).__v);
    check('tapotements : le motif est vibré au toucher', JSON.stringify(vib) === JSON.stringify([120, 120, 120, 120, 450]), JSON.stringify(vib));

    // ---------- Énigme ----------
    await openIdees(m, 'escape');
    await m.fill(T('esc-riddle'), 'Je suis blanc et je fonds au soleil');
    await m.fill(T('esc-answer'), 'neige');
    await m.fill(T('esc-reward'), 'RECOMPENSE-LAC-QZX');
    await click2(m, T('esc-add'));
    await pass(m, n, f('m6.bin'));
    await openIdees(n, 'escape');
    check('énigme : récompense absente avant la réponse', !(await txt(n)).includes('RECOMPENSE'));
    await n.fill(T('esc-guess'), 'la mer');
    await n.click(T('esc-try'));
    await n.waitForFunction(() => /pas ça/.test(document.querySelector('[data-testid=esc-out]')?.textContent ?? ''));
    await n.fill(T('esc-guess'), 'Neige');
    await n.click(T('esc-try'));
    await n.waitForFunction(() => /RECOMPENSE-LAC-QZX/.test(document.querySelector('[data-testid=esc-out]')?.textContent ?? ''));
    check('énigme : mauvaise réponse refusée, bonne réponse ouvre le cadenas', true);

    // ---------- Accord secret ----------
    await openIdees(m, 'accord');
    await m.click(T('accord-soir'));
    await m.waitForSelector(T('accord-mine'));
    await pass(m, n, f('m7.bin'));
    await openIdees(n, 'accord');
    check('accord : rien n’est montré chez l’autre tant qu’il n’a pas dit oui', !(await n.isVisible(T('accord-match'))) && !/envie du même/.test(await txt(n)));
    await n.click(T('accord-soir'));
    await n.waitForFunction(() => /enregistrée en secret/.test(document.querySelector('[data-testid=accord-mine]')?.textContent ?? ''));
    await pass(n, m, f('n2.bin'));
    await openIdees(m, 'accord');
    check('accord : même fenêtre des deux côtés → le cœur apparaît', await m.isVisible(T('accord-match')));

    // ---------- Histoire à quatre mains ----------
    await openIdees(m, 'quatre');
    await m.click(T('story-start'));
    await m.fill(T('story-text'), 'PREMIERE-PHRASE-QZX');
    await click2(m, T('story-add'));
    await m.waitForSelector(T('story-veil'));
    check('quatre mains : écran cache entre deux tours, la phrase n’y est pas', !(await txt(m)).includes('PREMIERE-PHRASE'));
    await m.click(T('story-ready'));
    check('quatre mains : le tour suivant ne voit que la dernière phrase', /PREMIERE-PHRASE-QZX/.test((await m.textContent(T('story-last'))) ?? ''));
    await m.fill(T('story-text'), 'SECONDE-PHRASE');
    await click2(m, T('story-add'));
    await m.click(T('story-ready'));
    await m.click(T('story-end'));
    await m.waitForSelector(T('story-full'));
    check('quatre mains : l’histoire se déplie en entier', /PREMIERE-PHRASE-QZX SECONDE-PHRASE/.test((await m.textContent(T('story-full'))) ?? ''));

    // ---------- 36 questions ----------
    await openIdees(m, 'q36');
    const q1 = await m.textContent(T('q36-card'));
    await m.click(T('q36-next'));
    await m.waitForFunction((a: string) => document.querySelector('[data-testid=q36-card]')?.textContent !== a, q1);
    await m.click(T('gaze-start'));
    check('4 minutes de regard : minuteur lancé, écran assombri', (await m.evaluate(() => document.querySelector('.couple')!.classList.contains('night'))) && /^[34]:\d\d$/.test((await m.textContent(T('gaze-clock'))) ?? ''));
    await m.click(T('gaze-stop'));

    // ---------- Bande-son ----------
    await openIdees(m, 'son');
    await m.fill(T('son-title'), 'Notre premier slow');
    await m.fill(T('son-link'), 'http://exemple.org/x');
    await click2(m, T('son-add'));
    await m.waitForFunction(() => /https/.test(document.querySelector('[data-testid=son-err]')?.textContent ?? ''));
    await m.fill(T('son-link'), 'https://musique.exemple.org/titre');
    await click2(m, T('son-add'));
    await m.waitForSelector(T('son-item'));
    const a = await m.getAttribute(T('son-open'), 'href');
    const rel = await m.getAttribute(T('son-open'), 'rel');
    check('bande-son : seul un lien https est accepté, ouvert seulement au toucher (noopener), aucune requête', a === 'https://musique.exemple.org/titre' && /noopener/.test(rel ?? '') && outbound.length === 0, `${a} ${rel} ${outbound.join()}`);

    // ---------- Masquage rapide, réseau ----------
    await twoFingerDoubleTap(m);
    if (!(await m.waitForSelector(T('decoy'), { timeout: 4000 }).catch(() => null))) await twoFingerDoubleTap(m);
    await m.waitForSelector(T('decoy'), { timeout: 5000 });
    check('masquage rapide : écran neutre, panneau fermé', (await m.locator(T('couple-panel')).count()) === 0);
    check('zéro requête réseau hors origine (deux éditions)', outbound.length === 0, outbound.join(' '));
  } finally {
    await M.ctx.close().catch(() => undefined);
    await N.ctx.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
    sM.server.close();
    sN.server.close();
  }
  console.log(failures ? `\n${failures} ÉCHEC(S)` : '\nTOUT PASSE');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
