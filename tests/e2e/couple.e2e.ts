/**
 * E2E (Chromium headless, 407×885, tactile) — tranche 7 : le coin du couple.
 *   npx tsx tests/e2e/couple.e2e.ts
 * Deux contextes (madame, monsieur), builds de TEST de l'édition demo, verrou actif (PIN). Zéro requête hors origine.
 * RDV (créer, modifier, supprimer), notes, mode discret (grep du titre secret partout où quelque chose sort), .ics inspecté,
 * compte à rebours public, surprise (lieu absent chez le destinataire, interface ET stockage, jusqu'au dévoilement),
 * synchronisation dans les deux sens, suppression propagée, rejeu, conflit tranché, masquage rapide (double tape à deux doigts).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { serve } from './lib.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SCRATCH = process.env.CB_E2E_DIR ?? '/tmp/claude-0/s/774113948898/scratchpad/e2e-couple';
const PIN = JSON.parse(readFileSync(join(ROOT, 'client.config.json'), 'utf8')).pin as string;
const PHRASE = 'notre phrase secrète 2027';
const SECRET = 'Nuit lingerie rouge QZX';
const SECRET2 = 'Surprise coquine WVK';
const PLACE = 'Hôtel Lilas Secret77';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = createRequire(import.meta.url)('playwright') as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Page = any;

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const inDays = (n: number) => ymd(new Date(Date.now() + n * 86_400_000));
const T = (id: string) => `[data-testid=${id}]`;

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
async function enter(page: Page, code: string) {
  for (const d of code) await page.click(`[data-testid=key-${d}]`);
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
const openCoin = async (p: Page) => {
  await p.click(T('open-couple'));
  await p.waitForSelector(T('couple-tab-rdv'));
};
const closeCoin = (p: Page) => p.click(T('couple-close'));
const tab = (p: Page, t: string) => p.click(T(`couple-tab-${t}`));
const status = (p: Page): Promise<string> => p.textContent(T('couple-status'));
const item = (p: Page, text: string) => p.locator(`${T('rdv-item')}:has-text("${text}"), ${T('note-item')}:has-text("${text}")`).first();

interface RdvIn { cat?: string; pub: string; secret?: string; date: string; time?: string; place?: string; note?: string; outfit?: string }
async function newRdv(p: Page, o: RdvIn) {
  await p.click(T('rdv-new'));
  if (o.cat) await p.selectOption(T('rdv-cat'), o.cat);
  await p.fill(T('rdv-public'), o.pub);
  if (o.secret) {
    if (!(await p.isChecked(T('rdv-discreet')))) await p.check(T('rdv-discreet'));
    await p.fill(T('rdv-secret'), o.secret);
  }
  await p.fill(T('rdv-date'), o.date);
  await p.fill(T('rdv-time'), o.time ?? '20:00');
  if (o.place) await p.fill(T('rdv-place'), o.place);
  if (o.note) await p.fill(T('rdv-note'), o.note);
  if (o.outfit) await p.fill(T('rdv-outfit'), o.outfit);
  await p.click(T('rdv-save'));
  await p.waitForSelector(T('rdv-form'), { state: 'detached' });
}
async function download(page: Page, click: string, to: string): Promise<string> {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.click(click)]);
  await dl.saveAs(to);
  return dl.suggestedFilename();
}
async function send(p: Page, to: string): Promise<string> {
  await tab(p, 'reglages');
  await p.click(T('sync-send'));
  await p.waitForSelector(T('couple-ready'), { timeout: 60_000 });
  return download(p, T('couple-download'), to);
}
async function receive(p: Page, file: string): Promise<string> {
  await tab(p, 'reglages');
  await p.setInputFiles(T('sync-receive-input'), file);
  await p.waitForFunction(() => ['done', 'refused'].includes(document.querySelector('[data-testid=couple-status]')?.getAttribute('data-state') ?? ''), null, { timeout: 60_000 });
  return status(p);
}
/** Tout le contenu d'IndexedDB (sans les Blob ni les clés) en texte : pour y chercher une chaîne. */
const dumpDb = (p: Page): Promise<string> =>
  p.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
    const out: Record<string, unknown> = {};
    for (const s of ['couple', 'meta', 'inbox', 'outbox']) {
      out[s] = await new Promise((r) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); });
    }
    db.close();
    return JSON.stringify(out, (_k, v) => (v instanceof Blob ? `blob:${v.size}` : typeof CryptoKey !== 'undefined' && v instanceof CryptoKey ? 'key' : v));
  });
const dom = (p: Page): Promise<string> => p.evaluate(() => document.documentElement.outerHTML + '\n' + document.title + '\n' + localStorage.length + JSON.stringify({ ...localStorage }));

/** Double tape à deux doigts : vrais événements tactiles (CDP). */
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
  const bin1 = join(SCRATCH, 'a.bin'), bin2 = join(SCRATCH, 'b.bin'), bin3 = join(SCRATCH, 'c.bin'), bin4 = join(SCRATCH, 'd.bin'), bin5 = join(SCRATCH, 'e.bin'), bin6 = join(SCRATCH, 'f.bin');
  const ics = join(SCRATCH, 'rdv.ics');
  try {
    await boot(m, oM);
    await boot(n, oN);
    await setPhrase(m);
    await setPhrase(n);

    // ---------- Accès et compte à rebours vide ----------
    check('couverture : bouton « Notre coin », pas de compte à rebours sans rendez-vous', (await m.isVisible(T('open-couple'))) && !(await m.isVisible(T('cover-countdown'))));
    await openCoin(m);
    await m.waitForSelector(T('rdv-empty'));
    check('panneau « Notre coin » ouvert derrière le PIN (7 onglets : agenda, notes, jeux, défis, idées, photo, réglages)', (await m.locator('.ctabs .ctab').count()) === 7 && (await m.isVisible(T('rdv-empty'))));

    // ---------- RDV : créer (🔥 discret par défaut), modifier, supprimer ----------
    await m.click(T('rdv-new'));
    await m.selectOption(T('rdv-cat'), 'coquine');
    check('🔥 : mode discret coché par défaut', await m.isChecked(T('rdv-discreet')));
    await m.click(T('rdv-cancel'));
    await newRdv(m, { cat: 'coquine', pub: 'Dîner', secret: SECRET, date: inDays(2), time: '20:00', place: 'Chez nous' });
    check('RDV créé : titre secret visible dans l’app, titre public indiqué', (await m.textContent(T('rdv-title'))) === SECRET && /Titre public \(hors de l’app\) : Dîner/.test((await m.textContent(T('rdv-public-label'))) ?? ''));
    await m.click(T('rdv-edit'));
    await m.fill(T('rdv-place'), 'Bistrot');
    await m.click(T('rdv-save'));
    await m.waitForSelector(T('rdv-form'), { state: 'detached' });
    check('RDV modifié', /Bistrot/.test((await m.textContent(T('rdv-list'))) ?? ''));
    await newRdv(m, { cat: 'sortie', pub: 'Cinéma', date: inDays(5), place: 'Le Rex' });
    await item(m, 'Cinéma').locator(T('rdv-delete')).click();
    await item(m, 'Cinéma').locator(T('rdv-delete-confirm')).click();
    await m.waitForFunction(() => !/Cinéma/.test(document.querySelector('[data-testid=rdv-list]')?.textContent ?? ''));
    check('RDV supprimé (confirmation en deux temps)', !/Cinéma/.test((await m.textContent(T('rdv-list'))) ?? ''));

    // ---------- Notes ----------
    await tab(m, 'notes');
    await m.click(T('note-new-list'));
    await m.selectOption(T('note-topic'), 'cadeaux');
    await m.fill(T('note-title'), 'Cadeaux');
    await m.click(T('note-save'));
    await m.waitForSelector(T('note-heading'));
    await m.fill(T('note-add-text'), 'un livre');
    await m.click(T('note-add'));
    await m.waitForSelector(T('note-entry'));
    await m.check(T('note-check'));
    await m.waitForFunction(() => document.querySelector<HTMLInputElement>('[data-testid=note-check]')?.checked === true);
    await m.click(T('note-new-postit'));
    await m.selectOption(T('note-tone'), 'coquin');
    await m.fill(T('note-text'), 'Ce soir, surprise douce');
    await m.click(T('note-save'));
    await m.waitForSelector(T('note-body'));
    check('notes : liste cochable (ligne ajoutée et cochée) + post-it coquin', (await m.locator(T('note-item')).count()) === 2 && (await m.isChecked(T('note-check'))));
    await item(m, 'Ce soir').locator(T('note-delete')).click();
    await item(m, 'Ce soir').locator(T('note-delete-confirm')).click();
    await m.waitForFunction(() => document.querySelectorAll('[data-testid=note-item]').length === 1);
    await m.click(T('note-edit'));
    await m.fill(T('note-title'), 'Cadeaux 2027');
    await m.click(T('note-save'));
    await m.waitForFunction(() => /Cadeaux 2027/.test(document.querySelector('[data-testid=note-heading]')?.textContent ?? ''));
    check('note modifiée, post-it supprimé', (await m.locator(T('note-item')).count()) === 1);

    // ---------- .ics inspecté ----------
    await tab(m, 'rdv');
    await m.selectOption(T('ics-alarm'), '1440');
    check('interface : l’agenda du téléphone peut se synchroniser dans le cloud (titre neutre)', /synchroniser dans le cloud/.test((await m.textContent(T('ics-note'))) ?? '') && /titre public/.test((await m.textContent(T('ics-note'))) ?? ''));
    const icsName = await download(m, T('rdv-ics'), ics);
    const icsText = readFileSync(ics, 'utf8');
    check('.ics : titre neutre « Dîner », rappel 1 jour, aucun titre secret / lieu / 🔥', icsText.includes('SUMMARY:Dîner') && icsText.includes('TRIGGER:-PT1440M') && ![SECRET, 'lingerie', 'Bistrot', 'Chez nous', '🔥', 'QZX'].some((x) => icsText.includes(x)), icsText.replace(/\r\n/g, ' | '));
    check('.ics : nom de fichier neutre sans titre', /^rdv-\d{4}-\d{2}-\d{2}\.ics$/.test(icsName), icsName);

    // ---------- Couverture : compte à rebours public ----------
    await closeCoin(m);
    const cd = (await m.textContent(T('cover-countdown'))) ?? '';
    check('compte à rebours sur la couverture : titre public seulement', /Dîner/.test(cd) && /dans 1 j|dans 2 j/.test(cd) && !cd.includes(SECRET), cd);
    const mDom = await dom(m);
    check('rien de secret dans le DOM public (couverture, titre de page, stockage local)', !mDom.includes(SECRET) && !mDom.includes('lingerie'));

    // ---------- Synchronisation madame → monsieur ----------
    await openCoin(m);
    const name1 = await send(m, bin1);
    check('fichier de synchronisation : nom neutre partage-…bin', /^partage-\d{4}-\d{2}-\d{2}-\d+\.bin$/.test(name1), name1);
    const raw1 = readFileSync(bin1);
    check('fichier chiffré : aucun titre secret ni public lisible', ![SECRET, 'lingerie', 'Dîner', 'Bistrot', '"type"'].some((x) => raw1.includes(Buffer.from(x))));
    await closeCoin(m);
    await openCoin(n);
    const r1 = await receive(n, bin1);
    check('monsieur reçoit : 2 éléments ajoutés', /2 ajoutés/.test(r1), r1);
    await tab(n, 'rdv');
    check('monsieur voit le titre secret (déchiffré, dans l’app) et le titre public', (await n.textContent(T('rdv-title'))) === SECRET && /Dîner/.test((await n.textContent(T('rdv-public-label'))) ?? ''));
    check('monsieur : la note cochable est arrivée', (await (async () => { await tab(n, 'notes'); return n.textContent(T('note-heading')); })()) === 'Cadeaux 2027');
    const countItems = () => n.evaluate(async () => { const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); }); const c = await new Promise<number>((r) => { const q = db.transaction('couple').objectStore('couple').count(); q.onsuccess = () => r(q.result); }); db.close(); return c; });
    const before = await countItems();
    const again = await receive(n, bin1);
    check('même fichier rejoué : rien de dupliqué', /Déjà à jour/.test(again) && (await countItems()) === before, `${before} éléments (pierres tombales comprises) avant et après`);

    // ---------- monsieur → madame : modification et suppression propagées ----------
    await tab(n, 'rdv');
    await n.click(T('rdv-edit'));
    await n.fill(T('rdv-note'), 'Apporte du vin');
    await n.click(T('rdv-save'));
    await n.waitForSelector(T('rdv-form'), { state: 'detached' });
    await tab(n, 'notes');
    await n.click(T('note-delete'));
    await n.click(T('note-delete-confirm'));
    await n.waitForFunction(() => document.querySelectorAll('[data-testid=note-item]').length === 0);
    await send(n, bin2);
    await closeCoin(n);
    await openCoin(m);
    const r2 = await receive(m, bin2);
    check('madame reçoit : 1 modifié, 1 supprimé (suppression propagée)', /1 modifié, 1 supprimé/.test(r2), r2);
    await tab(m, 'rdv');
    check('madame voit la modification de monsieur', /Apporte du vin/.test((await m.textContent(T('rdv-list'))) ?? ''));
    await tab(m, 'notes');
    check('madame : la note supprimée par monsieur a disparu', (await m.locator(T('note-item')).count()) === 0);

    // ---------- Conflit : les deux modifient le même RDV ----------
    await tab(m, 'rdv');
    await m.click(T('rdv-edit'));
    await m.fill(T('rdv-place'), 'Chez moi');
    await m.click(T('rdv-save'));
    await m.waitForSelector(T('rdv-form'), { state: 'detached' });
    await send(m, bin3); // état de madame AVANT que monsieur n'ait rien reçu
    await closeCoin(m);
    await n.waitForTimeout(30);
    await openCoin(n);
    await tab(n, 'rdv');
    await n.click(T('rdv-edit'));
    await n.fill(T('rdv-place'), 'Chez lui');
    await n.click(T('rdv-save'));
    await n.waitForSelector(T('rdv-form'), { state: 'detached' });
    const rc = await receive(n, bin3);
    check('conflit détecté chez monsieur (les deux versions conservées)', /1 conflit/.test(rc), rc);
    await tab(n, 'rdv');
    const nCur = (await n.textContent(T('conflict-current'))) ?? '';
    const nOth = (await n.textContent(T('conflict-other'))) ?? '';
    check('conflit visible : les deux versions affichées', /Chez lui/.test(nCur) && /Chez moi/.test(nOth), `${nCur} || ${nOth}`);
    check('élément en conflit : « Modifier » masqué tant qu’on n’a pas tranché', (await n.locator(T('rdv-edit')).count()) === 0);
    await send(n, bin4);
    await closeCoin(n);
    await openCoin(m);
    const rc2 = await receive(m, bin4);
    check('conflit détecté aussi chez madame', /1 conflit/.test(rc2), rc2);
    await tab(m, 'rdv');
    check('madame voit les deux versions', /Chez lui/.test((await m.textContent(T('conflict-current'))) ?? '') && /Chez moi/.test((await m.textContent(T('conflict-other'))) ?? ''));
    await m.click(T('conflict-pick-other')); // madame garde « Chez moi »
    await m.waitForFunction(() => !document.querySelector('[data-testid=conflict-box]'));
    check('conflit tranché chez madame', /Chez moi/.test((await m.textContent(T('rdv-list'))) ?? '') && !/Chez lui/.test((await m.textContent(T('rdv-list'))) ?? ''));
    await send(m, bin5);
    await closeCoin(m);
    await openCoin(n);
    const rc3 = await receive(n, bin5);
    await tab(n, 'rdv');
    check('la résolution se propage : plus de conflit chez monsieur, même version', /1 modifié/.test(rc3) && !(await n.isVisible(T('conflict-box'))) && /Chez moi/.test((await n.textContent(T('rdv-list'))) ?? ''), rc3);

    // ---------- RDV surprise : lieu absent chez le destinataire jusqu'à l'heure ----------
    await closeCoin(n);
    await openCoin(m);
    await tab(m, 'rdv');
    await newRdv(m, { cat: 'surprise', pub: 'RDV', secret: SECRET2, date: inDays(1), time: '20:00', place: PLACE, outfit: 'habille-toi chic' });
    await newRdv(m, { cat: 'surprise', pub: 'Balade', date: inDays(-1), time: '20:00', place: `${PLACE} passé`, outfit: 'tenue de soirée' });
    check('surprise (organisateur) : il voit son lieu secret, local', (await m.locator(T('rdv-place-secret')).count()) === 2 && /Lieu secret \(sur ce téléphone seulement\)/.test((await m.locator(T('rdv-place-secret')).first().textContent()) ?? ''));
    check('surprise : honnêteté dans l’interface (discrétion, pas coffre-fort)', /Discrétion, pas coffre-fort/.test((await m.textContent(T('surprise-note'))) ?? ''));
    const mDb = await dumpDb(m);
    check('madame : le lieu secret n’est PAS dans les éléments synchronisables (magasin couple)', !(await m.evaluate(async () => { const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); }); const a = await new Promise<unknown[]>((r) => { const q = db.transaction('couple').objectStore('couple').getAll(); q.onsuccess = () => r(q.result); }); db.close(); return JSON.stringify(a).includes('Lilas'); })), `${mDb.length} o inspectés`);
    check('surprise en retard (heure atteinte) : bouton « Dévoiler le lieu » ; surprise future : absent', (await m.locator(T('rdv-reveal')).count()) === 1);
    await send(m, bin6); // fichier envoyé AVANT le dévoilement
    // le fichier contient la surprise future et la surprise passée non dévoilée : aucun lieu
    await closeCoin(m);
    await openCoin(n);
    await receive(n, bin6);
    await tab(n, 'rdv');
    const nList = (await n.textContent(T('rdv-list'))) ?? '';
    check('monsieur : lieu caché jusqu’à l’heure (interface)', (await n.locator(T('rdv-place-hidden')).count()) === 2 && !nList.includes('Lilas') && /habille-toi chic/.test(nList));
    const nDb = await dumpDb(n);
    check('monsieur : lieu secret absent du stockage ET de tout le DOM', !nDb.includes('Lilas') && !nDb.includes('Secret77') && !(await dom(n)).includes('Secret77'));
    // dévoilement par madame (surprise dont l'heure est passée), puis fichier
    await openCoin(m);
    await m.locator(`${T('rdv-item')}:has-text("Balade") ${T('rdv-reveal')}`).click();
    await m.waitForFunction(() => /Lieu dévoilé/.test(document.querySelector('[data-testid=couple-status]')?.textContent ?? ''));
    await send(m, join(SCRATCH, 'g.bin'));
    await closeCoin(m);
    await receive(n, join(SCRATCH, 'g.bin'));
    await tab(n, 'rdv');
    check('après dévoilement : le lieu apparaît chez monsieur (surprise passée), l’autre reste cachée', /Hôtel Lilas Secret77 passé/.test((await n.textContent(T('rdv-list'))) ?? '') && (await n.locator(T('rdv-place-hidden')).count()) === 1);
    await closeCoin(n);

    // ---------- Couverture de monsieur : titre public seulement ----------
    const nCd = (await n.textContent(T('cover-countdown'))) ?? '';
    check('couverture de monsieur : prochain RDV en titre public', /Balade|Dîner|RDV/.test(nCd) && ![SECRET, SECRET2].some((x) => nCd.includes(x)), nCd);
    const nPublic = await dom(n);
    check('DOM public de monsieur (panneau fermé) : aucun titre secret', ![SECRET, SECRET2, 'lingerie'].some((x) => nPublic.includes(x)));
    // aperçu du sélecteur d'applications : écran neutre (aucun texte), posé de façon synchrone
    const priv = await n.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      const p = document.querySelector('.privacy')!;
      const r = { shown: getComputedStyle(p).display !== 'none', text: p.textContent };
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
      return r;
    });
    check('aperçu du sélecteur d’apps : écran neutre sans texte', priv.shown && (priv.text ?? '').trim() === '');

    // ---------- Masquage rapide ----------
    await openCoin(n);
    await twoFingerDoubleTap(n);
    await n.waitForSelector(T('decoy'), { timeout: 5000 });
    const hid = await n.evaluate(() => {
      const d = document.querySelector('[data-testid=decoy]')!;
      const r = d.getBoundingClientRect();
      const top = document.elementFromPoint(200, 440);
      return { cover: r.width === innerWidth && r.height === innerHeight, hit: !!top && d.contains(top), panel: !!document.querySelector('[data-testid=couple-panel]'), locked: document.querySelector('.lock')!.classList.contains('on'), text: d.textContent, title: document.title };
    });
    check('masquage rapide (double tape à deux doigts) : écran neutre plein écran, panneau fermé, verrou posé', hid.cover && hid.hit && !hid.panel && hid.locked, JSON.stringify({ ...hid, text: undefined }));
    check('écran neutre : calendrier banal, aucun nom d’app ni titre', !/Nuit|Dîner|Notre|boudoir/i.test(hid.text ?? '') && hid.title === 'Calendrier', hid.title);
    await n.click(T('decoy-today'));
    await n.waitForSelector('.lock.on');
    await enter(n, '0000');
    await n.waitForFunction(() => document.querySelector('[data-testid=lock-msg]')!.textContent === 'Code incorrect');
    check('retour : un mauvais PIN reste verrouillé', await n.evaluate(() => document.querySelector('.lock')!.classList.contains('on')));
    await enter(n, PIN);
    await n.waitForFunction(() => !document.querySelector('.lock')!.classList.contains('on') && !document.documentElement.dataset.locked, null, { timeout: 15_000 });
    check('retour uniquement par le PIN : app de nouveau visible, écran neutre retiré', !(await n.isVisible(T('decoy'))) && (await n.isVisible(T('cover'))));
    // un seul tape à deux doigts, ou deux tapes trop espacés : rien
    const cdp = await n.context().newCDPSession(n);
    const pts = [{ x: 120, y: 300, id: 1 }, { x: 280, y: 320, id: 2 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await n.waitForTimeout(900);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await n.waitForTimeout(300);
    check('deux tapes espacées de plus de 600 ms : pas de masquage', !(await n.isVisible(T('decoy'))));
    // menu : même effet
    await n.click(T('tools-btn'));
    await n.click(T('tools-hide'));
    check('menu ⋯ → « Masquer l’écran » : même écran neutre', await n.isVisible(T('decoy')));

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
