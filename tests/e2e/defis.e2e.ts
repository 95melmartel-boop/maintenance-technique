/**
 * E2E (Chromium headless, 407×885, tactile) — tranche 9 : Notre coin > Défis complices.
 *   npx tsx tests/e2e/defis.e2e.ts
 * Deux contextes (madame, monsieur), builds de TEST de l'édition demo, verrou actif (PIN), caméra factice de Chromium.
 * Réglages (niveau commun = le plus bas, photo/vidéo seulement si activé des deux côtés, activation unique), missions secrètes (l'une
 * n'apparaît jamais chez l'autre : interface ET base), révélation commune (deux textes), « passer », capture dans l'app (chiffrée en base,
 * jamais de sélecteur de fichier ni de téléchargement en clair), envoi par le canal chiffré, désactivation immédiate, masquage rapide
 * avec caméra ouverte, persistance après rechargement, zéro requête réseau.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { serve } from './lib.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SCRATCH = process.env.CB_E2E_DIR ?? '/tmp/claude-0/s/774113948898/scratchpad/e2e-defis';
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
const openDefis = async (p: Page) => {
  if (!(await p.isVisible(T('couple-panel')))) await p.click(T('open-couple'));
  await p.click(T('couple-tab-defis'));
  await p.waitForSelector(T('defis'));
};
const openSet = async (p: Page) => {
  if (!(await p.isVisible(T('couple-panel')))) await p.click(T('open-couple'));
  await p.click(T('couple-tab-reglages'));
  await p.waitForSelector(T('defis-settings'));
};
const settle = (p: Page) => p.waitForTimeout(250);
const status = (p: Page): Promise<string> => p.textContent(T('couple-status'));
async function download(page: Page, to: string): Promise<void> {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.click(T('couple-download'))]);
  await dl.saveAs(to);
}
/** Envoie un fichier d'état (ou ce qui est « prêt ») et le fait ouvrir par l'autre. */
async function pass(from: Page, to: Page, trigger: string, file: string) {
  await from.click(T(trigger));
  await from.waitForSelector(T('couple-ready'), { timeout: 60_000 });
  await download(from, file);
  await openDefis(to);
  await to.setInputFiles(T('defis-receive-input'), file);
  await to.waitForFunction(() => /État des défis mis à jour|Ce fichier|illisible|pas pu/.test(document.querySelector('[data-testid=couple-status]')?.textContent ?? ''), null, { timeout: 60_000 });
  const s = await status(to);
  await openDefis(to);
  return s;
}
const dumpDb = (p: Page): Promise<string> =>
  p.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
    const out: Record<string, unknown> = {};
    for (const s of ['meta', 'defimedia', 'album']) {
      out[s] = await new Promise((r) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); });
    }
    db.close();
    return JSON.stringify(out, (_k, v) => (v instanceof Blob ? `blob:${v.size}` : typeof CryptoKey !== 'undefined' && v instanceof CryptoKey ? 'key' : v));
  });
const counts = (p: Page): Promise<{ defimedia: number; album: number; head: number[] }> =>
  p.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
    const all = async (s: string) => (await new Promise((r) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); })) as Array<{ blob: Blob }>;
    const dm = await all('defimedia');
    const head = dm.length ? Array.from(new Uint8Array(await dm[0].blob.slice(0, 4).arrayBuffer())) : [];
    const r = { defimedia: dm.length, album: (await all('album')).length, head };
    db.close();
    return r;
  });
const dom = (p: Page): Promise<string> => p.evaluate(() => document.documentElement.outerHTML);
const mineOf = async (p: Page, which = 0): Promise<string> => ((await p.locator(`${T('defi-card')} ${T('defi-mine')}`).nth(which).textContent()) ?? '').replace(/^Ta mission : /, '');
const cards = (p: Page) => p.locator(T('defi-card'));

async function hideGesture(p: Page) {
  await twoFingerDoubleTap(p);
  if (!(await p.waitForSelector(T('decoy'), { timeout: 4000 }).catch(() => null))) await twoFingerDoubleTap(p); // le geste dépend du minutage sous charge
}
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
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const outbound: string[] = [];
  const mk = async (origin: string) => {
    const ctx = await browser.newContext({ viewport: { width: 407, height: 885 }, deviceScaleFactor: 1, hasTouch: true, serviceWorkers: 'block', acceptDownloads: true, permissions: ['camera', 'microphone'] });
    await ctx.route('**/*', (route: { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => {
      const u = route.request().url();
      if (u.startsWith(origin) || u.startsWith('blob:') || u.startsWith('data:')) return route.continue();
      outbound.push(u);
      return route.abort();
    });
    await ctx.addInitScript(() => {
      (globalThis as unknown as { __name: (f: unknown) => unknown }).__name = (f: unknown) => f;
      localStorage.setItem('cb-test-lock', '1');
      // Le test suppose « avant l'heure de révélation » (18 h à 23 h) : l'horloge de la page est calée sur 10 h du jour, pour ne pas dépendre de l'heure à laquelle on le lance.
      const RD = Date;
      const shift = (() => { const d = new RD(); d.setHours(10, 0, 0, 0); return d.getTime() - RD.now(); })();
      class FakeDate extends RD {
        constructor(...a: unknown[]) { if (a.length === 0) super(RD.now() + shift); else super(...(a as [number])); }
        static now() { return RD.now() + shift; }
      }
      (globalThis as unknown as { Date: unknown }).Date = FakeDate;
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

    // ---------- Réglages ----------
    await openDefis(m);
    check('barre d’onglets du bas : 6 onglets qui tiennent sur 407 px', (await m.locator('.ctabs .ctab').count()) === 6 && (await m.evaluate(() => { const t = document.querySelector('.ctabs')!; return t.scrollWidth <= t.clientWidth + 1; })));
    check('aucun défi au départ', await m.isVisible(T('defis-empty')));
    await openSet(m);
    check('niveau commun : 1 tant que les réglages de l’autre ne sont pas reçus', /Niveau commun : 1/.test((await m.textContent(T('defis-common-level'))) ?? ''));
    check('photo/vidéo désactivé par défaut', /désactivé/.test((await m.textContent(T('defis-media-state'))) ?? ''));
    await m.click(T('defis-media-toggle'));
    await m.waitForSelector(T('defis-media-confirm'));
    const legal = (await m.textContent(T('defis-media-confirm'))) ?? '';
    check('activation : rappel légal unique (art. 226-1 et 226-2-1), rien dans la galerie', /226-1/.test(legal) && /galerie/.test(legal));
    check('la case reste décochée tant qu’on n’a pas confirmé', !(await m.isChecked(T('defis-media-toggle'))));
    await m.click(T('defis-media-activate'));
    await m.waitForFunction(() => (document.querySelector('[data-testid=defis-media-toggle]') as HTMLInputElement).checked);
    await m.selectOption(T('defis-level'), '3');
    await settle(m);
    await openSet(n);
    await n.selectOption(T('defis-level'), '2');
    await n.click(T('defis-media-toggle'));
    await n.click(T('defis-media-activate'));
    await n.waitForFunction(() => (document.querySelector('[data-testid=defis-media-toggle]') as HTMLInputElement).checked);
    await settle(n);
    check('photo/vidéo activé chez soi seulement : message d’attente', /quand l’autre l’aura activé/.test((await m.textContent(T('defis-media-state'))) ?? ''));
    await openDefis(m);
    await openDefis(n);
    await pass(m, n, 'defis-send-state', f('m-state1.bin'));
    await pass(n, m, 'defis-send-state', f('n-state1.bin'));
    await openSet(m);
    check('niveau commun = le plus bas des deux (2)', /Niveau commun : 2 · Sensuel/.test((await m.textContent(T('defis-common-level'))) ?? ''), (await m.textContent(T('defis-common-level'))) ?? '');
    await m.waitForSelector(T('piment-eff-settings'));
    check('jeux : niveau de l’autre reçu par le canal chiffré (liste désactivée, mention « reçu »)', /reçu par fichier chiffré/.test((await m.textContent(T('piment-eff-settings'))) ?? '') && (await m.isDisabled(T('piment-monsieur'))));
    check('photo/vidéo activé chez les deux', /activé chez vous deux/.test((await m.textContent(T('defis-media-state'))) ?? ''));
    await openDefis(m);

    // ---------- Lancer une paire : chacun SA mission ----------
    await m.evaluate(() => { (window as unknown as { __r: () => number }).__r = Math.random; Math.random = () => 0; });
    await m.selectOption(T('defis-days'), '3');
    await m.click(T('defis-launch-random'));
    await m.waitForSelector(T('couple-ready'), { timeout: 60_000 });
    await download(m, f('offre1.bin'));
    await m.evaluate(() => { Math.random = (window as unknown as { __r: () => number }).__r; });
    await openDefis(m);
    check('lanceur : 3 missions, la première est la sienne (« Ta mission »), les suivantes verrouillées', (await cards(m).count()) === 3 && (await m.locator(`${T('defi-card')}[data-view=futur]`).count()) === 2);
    await openDefis(n);
    await n.setInputFiles(T('defis-receive-input'), f('offre1.bin'));
    await n.waitForFunction(() => /mission secrète|missions secrètes/.test(document.querySelector('[data-testid=couple-status]')?.textContent ?? '') || document.querySelector('[data-testid=couple-status]')?.getAttribute('data-state') === 'refused', null, { timeout: 60_000 });
    check('destinataire : offre reçue', /missions? secrètes?/.test((await status(n)) ?? ''), (await status(n)) ?? '');
    await openDefis(n);
    check('destinataire : 3 cartes, 2 verrouillées (« une mission t’attend le … »)', (await cards(n).count()) === 3 && (await n.locator(`${T('defi-card')}[data-view=futur]`).count()) === 2);
    const mM = await mineOf(m, 0);
    const mN = await mineOf(n, 0);
    check('chacun a SA mission, différente', mM.length > 10 && mN.length > 10 && mM !== mN, `${mM.slice(0, 40)} / ${mN.slice(0, 40)}`);
    const domN = await dom(n), domM = await dom(m);
    check('la mission de madame n’apparaît pas chez monsieur (interface), ni la sienne chez elle', !domN.includes(mM) && !domM.includes(mN));
    const dbN = await dumpDb(n), dbM = await dumpDb(m);
    check('la mission de madame n’est pas dans la base de monsieur, ni l’inverse (seulement scellée)', !dbN.includes(mM) && !dbM.includes(mN));
    check('indice neutre affiché, révélation annoncée à une heure', (await n.isVisible(T('defi-hint'))) && /Révélation à \d\d:\d\d/.test((await n.textContent(`${T('defi-card')} ${T('defi-partner-pending')}`)) ?? ''));
    check('aucun rappel ni case de consentement sur les cartes', !/consent|j’accepte|j'accepte/i.test(await n.locator(T('defis-list')).innerText()) && (await n.locator(`${T('defis-list')} input[type=checkbox]`).count()) === 0);

    // ---------- Révélation commune ----------
    check('pas de révélation tant que personne n’a validé', (await m.locator(`${T('defi-card')}[data-view=revelation]`).count()) === 0 && (await n.locator(`${T('defi-card')}[data-view=revelation]`).count()) === 0);
    await m.locator(T('defi-done')).first().click();
    await m.waitForSelector(T('defi-waiting'));
    await pass(m, n, 'defis-send-state', f('m-state2.bin'));
    check('l’autre n’a validé qu’une partie : pas de révélation chez monsieur', (await n.locator(`${T('defi-card')}[data-view=revelation]`).count()) === 0 && !(await dom(n)).includes('Sa mission'));
    await n.locator(T('defi-done')).first().click();
    await n.waitForSelector(T('defi-waiting'), { timeout: 5000 }).catch(() => undefined);
    await pass(n, m, 'defis-send-state', f('n-state2.bin'));
    check('les deux ont validé : la carte passe en révélation chez madame', (await m.locator(`${T('defi-card')}[data-view=revelation]`).count()) === 1);
    await pass(m, n, 'defis-send-state', f('m-state3.bin'));
    await pass(n, m, 'defis-send-state', f('n-state3.bin'));
    await openDefis(m);
    await openDefis(n);
    const rm = await m.textContent(T('defi-reveal-other'));
    const rn = await n.textContent(T('defi-reveal-other'));
    check('révélation : « Vos missions », les deux textes côte à côte, des deux côtés', (rm ?? '').includes(mN) && (rn ?? '').includes(mM) && (await m.isVisible(T('defi-reveal-text'))) && (await n.isVisible(T('defi-reveal-text'))), `${rm?.slice(0, 50)} | ${rn?.slice(0, 50)}`);
    check('points et série mis à jour', /Points : 15 · missions accomplies : 1/.test((await m.textContent(T('defis-stats'))) ?? ''), (await m.textContent(T('defis-stats'))) ?? '');
    check('trophées affichés', /Première mission/.test((await m.textContent(T('defis-trophies'))) ?? ''));

    // ---------- Passer ----------
    await m.evaluate(() => { (window as unknown as { __r: () => number }).__r = Math.random; Math.random = () => 0.5; });
    await m.selectOption(T('defis-days'), '1');
    await m.click(T('defis-launch-random'));
    await m.waitForSelector(T('couple-ready'), { timeout: 60_000 });
    await download(m, f('offre2.bin'));
    await m.evaluate(() => { Math.random = (window as unknown as { __r: () => number }).__r; });
    await openDefis(n);
    await n.setInputFiles(T('defis-receive-input'), f('offre2.bin'));
    await n.waitForFunction(() => /missions? secrètes?/.test(document.querySelector('[data-testid=couple-status]')?.textContent ?? ''), null, { timeout: 60_000 });
    await openDefis(n);
    const before = await cards(n).count();
    await n.locator(`${T('defi-card')}[data-view=mission]`).first().locator(T('defi-pass')).click();
    await n.waitForFunction((b: number) => document.querySelectorAll('[data-testid=defi-card]').length === b - 1, before);
    check('« Passer » : le défi est mis de côté sans justification', (await cards(n).count()) === before - 1);

    // ---------- Défi photo : capture dans l'app, chiffrée ----------
    await openDefis(m);
    await m.evaluate(() => { (window as unknown as { __r: () => number }).__r = Math.random; Math.random = () => 0.9999; });
    await m.click(T('defis-launch-random'));
    await m.waitForSelector(T('couple-ready'), { timeout: 60_000 });
    await download(m, f('offre3.bin'));
    await m.evaluate(() => { Math.random = (window as unknown as { __r: () => number }).__r; });
    await openDefis(n);
    await n.setInputFiles(T('defis-receive-input'), f('offre3.bin'));
    await n.waitForFunction(() => /missions? secrètes?/.test(document.querySelector('[data-testid=couple-status]')?.textContent ?? ''), null, { timeout: 60_000 });
    await openDefis(n);
    await openDefis(m);
    const capM = (await m.locator(T('defi-capture')).count()) === 1;
    const capN = (await n.locator(T('defi-capture')).count()) === 1;
    check('défi photo : exactement l’un des deux doit capturer (sur lui-même)', capM !== capN, `m=${capM} n=${capN}`);
    const cap = capM ? m : n;
    const other = capM ? n : m;
    const nextToDoOther = other.locator(`${T('defi-card')}[data-view=mission]`).first();
    check('l’autre n’a aucune mission média (pas de bouton de capture)', (await nextToDoOther.locator(T('defi-capture')).count()) === 0);
    check('aucun sélecteur de fichier avec capture, ni lien de téléchargement dans la page', (await cap.locator('input[capture], a[download]').count()) === 0);
    await cap.locator(T('defi-capture')).click();
    await cap.waitForSelector(T('defis-cam-video'));
    await cap.waitForSelector(T('defis-cam-shoot'), { timeout: 15_000 });
    await cap.click(T('defis-cam-shoot'));
    await cap.waitForSelector(T('defis-cam-keep'), { timeout: 15_000 });
    await cap.click(T('defis-cam-keep'));
    await cap.waitForSelector(T('defis-media-box'), { timeout: 60_000 });
    const c = await counts(cap);
    check('capture : rangée chiffrée en base (pas un JPEG en clair), rien dans l’album, rien téléchargé', c.defimedia === 1 && c.album === 0 && !(c.head[0] === 0xff && c.head[1] === 0xd8), JSON.stringify(c));
    check('aperçu relu par déchiffrement local', await cap.isVisible(`${T('defis-media-box')} img, ${T('defis-media-box')} video`));
    await cap.click(T('defis-media-send'));
    await cap.waitForSelector(T('couple-ready'), { timeout: 60_000 });
    await download(cap, f('media.bin'));
    await openDefis(other);
    await other.setInputFiles(T('defis-receive-input'), f('media.bin'));
    await other.waitForFunction(() => ['done', 'refused'].includes(document.querySelector('[data-testid=couple-status]')?.getAttribute('data-state') ?? ''), null, { timeout: 60_000 });
    check('envoi par le canal chiffré : reçu dans l’album de l’autre', (await counts(other)).album === 1, (await status(other)) ?? '');
    // ---------- Désactivation : les défis photo/vidéo disparaissent aussitôt ----------
    const mediaCards = async (p: Page) => p.locator(`${T('defi-card')}`).filter({ has: p.locator(T('defi-mine')) }).count();
    const nBefore = await cards(m).count();
    await openSet(m);
    await m.click(T('defis-media-toggle'));
    await m.waitForFunction(() => /désactivé/.test(document.querySelector('[data-testid=defis-media-state]')?.textContent ?? ''), null, { timeout: 10_000 });
    const stateTxt = (await m.textContent(T('defis-media-state'))) ?? '';
    await openDefis(m);
    await m.waitForFunction((b: number) => document.querySelectorAll('[data-testid=defi-card]').length < b, nBefore, { timeout: 10_000 });
    check('désactivé : le défi photo disparaît aussitôt', (await cards(m).count()) < nBefore && /désactivé/.test(stateTxt));
    void mediaCards;
        if (cap !== m) { await openSet(cap); await cap.click(T('defis-media-toggle')); await cap.waitForTimeout(400); } // le réglage de m est déjà désactivé ci-dessus
    await openDefis(cap);
    check('même réglage désactivé : le média reste listé (jamais supprimé automatiquement)', (await cap.locator(T('mymedia-item')).count()) === 1 && (await counts(cap)).defimedia === 1);
    await cap.click(T('mymedia-delete'));
    await cap.waitForFunction(() => !document.querySelector('[data-testid=mymedia-item]'));
    check('suppression individuelle depuis « Mes médias de défis »', (await counts(cap)).defimedia === 0);


    // ---------- Masquage rapide avec la caméra ouverte, persistance, réseau ----------
    await n.reload({ waitUntil: 'domcontentloaded' });
    await n.waitForSelector('.lock.on', { timeout: 45_000 });
    await n.waitForSelector('html[data-ready="1"]', { timeout: 90_000 });
    await enter(n, PIN);
    await n.waitForSelector('html[data-opening="playing"]', { timeout: 10_000 });
    await n.mouse.click(200, 400);
    await n.waitForSelector('html[data-opening="done"]', { timeout: 15_000 });
    await openDefis(n);
    check('après rechargement et PIN : les défis sont toujours là', (await cards(n).count()) >= 1 && /Points : 25 · missions accomplies : 2/.test((await n.textContent(T('defis-stats'))) ?? ''), (await n.textContent(T('defis-stats'))) ?? '');
    await openSet(m);
    await m.click(T('defis-media-toggle'));
    await m.click(T('defis-media-activate'));
    await m.waitForFunction(() => (document.querySelector('[data-testid=defis-media-toggle]') as HTMLInputElement).checked);
    await openDefis(m);
    if ((await m.locator(T('defi-capture')).count()) > 0) {
      await m.locator(T('defi-capture')).first().click();
      await m.waitForSelector(T('defis-cam-video'));
      await hideGesture(m);
      await m.waitForSelector(T('decoy'), { timeout: 5000 });
      check('masquage rapide avec la caméra ouverte : écran neutre, caméra et panneau fermés', (await m.locator(T('defis-cam')).count()) === 0 && (await m.locator(T('couple-panel')).count()) === 0);
    } else {
      await hideGesture(m);
      await m.waitForSelector(T('decoy'), { timeout: 5000 });
      check('masquage rapide : écran neutre, panneau fermé (pas de défi de capture à ouvrir ici)', (await m.locator(T('couple-panel')).count()) === 0);
    }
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
