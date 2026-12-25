/**
 * E2E (Chromium headless, 407×885, tactile) — lot 1 « interface » : épuration, aide, assistant de démarrage, animations thématiques.
 *   npx tsx tests/e2e/lot1.e2e.ts
 * Build de TEST de l'édition demo, verrou actif (PIN). Zéro requête hors origine. Trois contextes : assistant (premier lancement),
 * usage normal (animations), mouvement réduit (prefers-reduced-motion : aucune animation).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { serve } from './lib.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SCRATCH = process.env.CB_E2E_DIR ?? '/tmp/claude-0/s/774113948898/scratchpad/e2e-lot1';
const PIN = JSON.parse(readFileSync(join(ROOT, 'client.config.json'), 'utf8')).pin as string;
const PHRASE = 'Notre premier café à Lisbonne en juin';
const NEWPIN = '5678';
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
const text = async (p: Page, sel: string): Promise<string> => (await p.textContent(sel)) ?? '';
const present = async (p: Page, sel: string) => (await p.locator(sel).count()) > 0;

async function enter(page: Page, code: string) {
  for (const d of code) await page.click(`[data-testid=key-${d}]`);
}
async function boot(page: Page, origin: string, code = PIN) {
  await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.lock.on', { timeout: 45_000 });
  await page.waitForSelector('html[data-ready="1"]', { timeout: 90_000 });
  await enter(page, code);
  await page.waitForSelector('html[data-opening="playing"]', { timeout: 10_000 });
  await page.mouse.click(200, 400);
  await page.waitForSelector('html[data-opening="done"]', { timeout: 15_000 });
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
const noOverflow = (p: Page, sel: string) => p.evaluate((s: string) => { const e = document.querySelector(s) as HTMLElement; return document.documentElement.scrollWidth <= 407 && e.scrollWidth <= e.clientWidth + 1; }, sel);

/** Propriétés animées par les animations en cours dans `sel` (Web Animations : CSS et WAAPI). */
const animatedProps = (p: Page, sel: string): Promise<{ count: number; props: string[] }> =>
  p.evaluate((s: string) => {
    const props = new Set<string>();
    let count = 0;
    for (const a of document.getAnimations()) {
      const t = (a.effect as KeyframeEffect | null)?.target as Element | null;
      if (!t || !t.closest(s)) continue;
      count++;
      for (const k of (a.effect as KeyframeEffect).getKeyframes()) for (const key of Object.keys(k)) if (!['offset', 'easing', 'composite', 'computedOffset'].includes(key)) props.add(key);
    }
    return { count, props: [...props] };
  }, sel);
const SAFE = (props: string[]) => props.every((x) => x === 'transform' || x === 'opacity');

/** Contraste WCAG d'un texte sur son fond réel (fonds translucides composés de la racine à l'élément ; dégradés ignorés). */
const contrastOf = (p: Page, sel: string): Promise<number> =>
  p.evaluate((s: string) => {
    const parse = (c: string) => { const m = c.match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number); const k = c.startsWith('color(') ? 255 : 1; return { r: m[0] * k, g: m[1] * k, b: m[2] * k, a: m[3] ?? 1 }; };
    const lin = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
    const lum = (c: { r: number; g: number; b: number }) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
    const el = document.querySelector(s) as HTMLElement;
    const chain: HTMLElement[] = [];
    for (let e: HTMLElement | null = el; e; e = e.parentElement) chain.unshift(e);
    let bg = { r: 14, g: 7, b: 9 };
    for (const e of chain) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c.a > 0) bg = { r: c.r * c.a + bg.r * (1 - c.a), g: c.g * c.a + bg.g * (1 - c.a), b: c.b * c.a + bg.b * (1 - c.a) };
    }
    const f = parse(getComputedStyle(el).color);
    const op = Number(getComputedStyle(el).opacity);
    const a = f.a * op;
    const fg = { r: f.r * a + bg.r * (1 - a), g: f.g * a + bg.g * (1 - a), b: f.b * a + bg.b * (1 - a) };
    const [l1, l2] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    return (l1 + 0.05) / (l2 + 0.05);
  }, sel);

async function main() {
  rmSync(SCRATCH, { recursive: true, force: true });
  mkdirSync(SCRATCH, { recursive: true });
  const b = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/build.ts'), '--couple=demo', '--edition=madame'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CB_TEST: '1', CB_BUILD_DIR: join(SCRATCH, 'build') } });
  if (b.status !== 0) throw new Error(`build : ${b.stdout}${b.stderr}`);
  const s = await serve(join(SCRATCH, 'build', 'demo-madame'));
  const origin = `http://127.0.0.1:${s.port}`;
  const browser = await chromium.launch();
  const outbound: string[] = [];
  const errors: string[] = [];
  const mk = async (opts: { wizard?: boolean; reduce?: boolean }) => {
    const ctx = await browser.newContext({ viewport: { width: 407, height: 885 }, deviceScaleFactor: 1, hasTouch: true, serviceWorkers: 'block', acceptDownloads: true, ...(opts.reduce ? { reducedMotion: 'reduce' } : {}) });
    await ctx.route('**/*', (route: { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => {
      const u = route.request().url();
      if (u.startsWith(origin) || u.startsWith('blob:') || u.startsWith('data:')) return route.continue();
      outbound.push(u);
      return route.abort();
    });
    await ctx.addInitScript((wiz: boolean) => {
      (globalThis as unknown as { __name: (f: unknown) => unknown }).__name = (f: unknown) => f;
      localStorage.setItem('cb-test-lock', '1');
      if (wiz) localStorage.setItem('cb-test-wizard', '1');
    }, !!opts.wizard);
    const page = await ctx.newPage();
    page.on('pageerror', (e: Error) => { errors.push(e.message); console.log('pageerror:', e.message); });
    return { ctx, page };
  };

  try {
    // ================================================================ A. Assistant de démarrage
    {
      const { ctx, page: p } = await mk({ wizard: true });
      await boot(p, origin);
      await p.waitForSelector(T('wizard'), { timeout: 10_000 });
      check('premier lancement : l’assistant s’ouvre après l’ouverture, étape 1 sur 4 (code)', /Étape 1 sur 4/.test(await text(p, T('wizard-step'))) && (await p.getAttribute(T('wizard-step'), 'data-step')) === 'code');
      check('assistant : tient sur 407 px sans défilement horizontal', await noOverflow(p, T('wizard')));
      // 1. code : l'ancien code est redemandé (mécanisme existant), puis nouveau + confirmation
      await p.click(T('wizard-code-btn'));
      await p.waitForFunction(() => document.querySelector('[data-testid=lock-title]')?.textContent === 'Code actuel');
      await enter(p, '9999');
      await p.waitForFunction(() => document.querySelector('[data-testid=lock-msg]')!.textContent === 'Code incorrect');
      check('code : un faux code actuel est refusé (rien d’affaibli)', (await text(p, T('lock-title'))) === 'Code actuel');
      await enter(p, PIN);
      await p.waitForFunction(() => /Nouveau code/.test(document.querySelector('[data-testid=lock-title]')?.textContent ?? ''));
      await enter(p, NEWPIN);
      await p.click(T('key-ok'));
      await p.waitForFunction(() => document.querySelector('[data-testid=lock-title]')?.textContent === 'Confirmez le nouveau code');
      await enter(p, '5679');
      await p.waitForFunction(() => document.querySelector('[data-testid=lock-msg]')!.textContent === 'Les deux codes sont différents');
      await enter(p, NEWPIN);
      await p.waitForSelector(T('wizard-code-ok'));
      check('code : choisi puis confirmé (deux saisies identiques exigées)', true);
      const stored = await p.evaluate(() => localStorage.getItem('cb-lock-pin') ?? '');
      check('code : seule l’empreinte salée est stockée (jamais en clair)', !stored.includes(NEWPIN) && stored.includes('"iterations":600000'));
      await p.click(T('wizard-next'));
      // 2. phrase
      await p.waitForSelector(T('wizard-phrase1'));
      check('phrase : rappel de la noter et minimum de 20 caractères affichés', /20 caractères/.test(await text(p, T('wizard-phrase'))) && /notée/.test(await text(p, T('wizard-phrase'))));
      await p.fill(T('wizard-phrase1'), 'trop courte');
      await p.fill(T('wizard-phrase2'), 'trop courte');
      await p.check(T('wizard-phrase-noted'));
      await p.click(T('wizard-phrase-save'));
      check('phrase : moins de 20 caractères refusée', /au moins 20 caractères/.test(await text(p, T('wizard-phrase-msg'))));
      await p.fill(T('wizard-phrase1'), PHRASE);
      await p.fill(T('wizard-phrase2'), `${PHRASE} !`);
      await p.click(T('wizard-phrase-save'));
      check('phrase : deux saisies différentes refusées', /pas identiques/.test(await text(p, T('wizard-phrase-msg'))));
      await p.fill(T('wizard-phrase2'), PHRASE);
      await p.uncheck(T('wizard-phrase-noted'));
      await p.click(T('wizard-phrase-save'));
      check('phrase : refusée tant qu’on n’a pas coché « notée en lieu sûr »', /Cochez la case/.test(await text(p, T('wizard-phrase-msg'))));
      await p.check(T('wizard-phrase-noted'));
      await p.click(T('wizard-phrase-save'));
      await p.waitForSelector(T('wizard-phrase-ok'));
      const keyStored = await p.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
        const k = await new Promise<unknown>((r) => { const q = db.transaction('meta').objectStore('meta').get('share-key'); q.onsuccess = () => r(q.result); });
        const all = JSON.stringify(await new Promise((r) => { const q = db.transaction('meta').objectStore('meta').getAll(); q.onsuccess = () => r(q.result); }));
        db.close();
        return { isKey: k instanceof CryptoKey, extractable: (k as CryptoKey | undefined)?.extractable, clear: all.includes('Lisbonne') };
      });
      check('phrase : clé de base non exportable, la phrase n’est écrite nulle part', keyStored.isKey && keyStored.extractable === false && !keyStored.clear);
      await p.click(T('wizard-next'));
      // 3. niveau et options
      await p.waitForSelector(T('wizard-level'));
      check('options sensibles : toutes désactivées par défaut', !(await p.isChecked(T('wizard-sl'))) && !(await p.isChecked(T('wizard-la'))) && !(await p.isChecked(T('wizard-media'))) && !(await p.isChecked(T('wizard-jouets'))));
      check('options sensibles : une phrase d’explication chacune (boîte à jouets comprise)', (await p.locator(`${T('wizard-niveau')} .wiz__opt .share__note`).count()) === 4);
      await p.click(T('wizard-jouets'));
      await p.waitForSelector(T('wizard-confirm'));
      const cj = await text(p, T('wizard-confirm'));
      check('boîte à jouets : même confirmation que les réglages (adultes, cochés tous les deux, mot d’arrêt, libération rapide), case décochée tant que non confirmé', /adultes/.test(cj) && /tous les deux/.test(cj) && /mot d’arrêt/.test(cj) && /libération rapide/.test(cj) && !(await p.isChecked(T('wizard-jouets'))));
      await p.click(T('wizard-confirm-no'));
      check('boîte à jouets : annuler laisse désactivé', !(await p.isChecked(T('wizard-jouets'))));
      await p.click(T('wizard-sl'));
      await p.waitForSelector(T('wizard-confirm'));
      const c1 = await text(p, T('wizard-confirm'));
      check('Niveau sans limite : même confirmation que les réglages (adultes consentants, mot d’arrêt), case décochée tant que non confirmé', /adultes/.test(c1) && /consentants/.test(c1) && /mot d’arrêt/.test(c1) && !(await p.isChecked(T('wizard-sl'))));
      await p.click(T('wizard-confirm-no'));
      check('annuler : reste désactivé', !(await p.isChecked(T('wizard-sl'))) && !(await present(p, T('wizard-confirm'))));
      await p.click(T('wizard-media'));
      await p.waitForSelector(T('wizard-confirm'));
      check('Défis photo et vidéo : rappel légal (art. 226-1) et galerie', /226-1/.test(await text(p, T('wizard-confirm'))) && /galerie/.test(await text(p, T('wizard-confirm'))));
      await p.click(T('wizard-confirm-yes'));
      await p.waitForFunction(() => (document.querySelector('[data-testid=wizard-media]') as HTMLInputElement).checked);
      await p.selectOption(T('wizard-level'), '2');
      check('niveau et options : tient sur 407 px', await noOverflow(p, T('wizard')));
      await p.click(T('wizard-next'));
      // 4. envoi d'essai
      await p.waitForSelector(T('wizard-send'));
      await p.click(T('wizard-send'));
      await p.waitForSelector(T('wizard-download'));
      const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 60_000 }), p.click(T('wizard-download'))]);
      const file = join(SCRATCH, 'essai.bin');
      await dl.saveAs(file);
      check('envoi d’essai : fichier chiffré téléchargé', /^partage-.*\.bin$|\.bin$/.test(dl.suggestedFilename()));
      await p.setInputFiles(T('wizard-receive-input'), file);
      await p.waitForFunction(() => (document.querySelector('[data-testid=wizard-envoi-msg]')?.textContent ?? '').length > 5, null, { timeout: 60_000 });
      check('envoi d’essai : un retour est donné à la réception (son propre fichier)', (await text(p, T('wizard-envoi-msg'))).length > 5, await text(p, T('wizard-envoi-msg')));
      await p.click(T('wizard-finish'));
      await p.waitForSelector(T('wizard'), { state: 'detached' });
      // les choix de l'assistant sont dans les réglages
      await p.click(T('tools-btn'));
      await p.click(T('tools-settings'));
      await p.waitForSelector(T('piment-madame'));
      check('réglages : niveau choisi dans l’assistant, photo/vidéo activé, niveau sans limite resté désactivé', (await p.inputValue(T('piment-madame'))) === '2' && (await p.isChecked(T('defis-media-toggle'))) && !(await p.isChecked(T('sl-toggle'))) && !(await p.isChecked(T('jouets-toggle'))));
      await p.click(T('couple-close'));
      // plus jamais tout seul, mais rouvrable depuis ⋯
      await p.reload({ waitUntil: 'domcontentloaded' });
      await p.waitForSelector('.lock.on', { timeout: 45_000 });
      await p.waitForSelector('html[data-ready="1"]', { timeout: 90_000 });
      await enter(p, PIN);
      await p.waitForFunction(() => document.querySelector('[data-testid=lock-msg]')?.textContent === 'Code incorrect');
      check('l’ancien code est refusé après l’assistant', true);
      await enter(p, NEWPIN);
      await p.waitForSelector('html[data-opening="playing"]', { timeout: 10_000 });
      await p.mouse.click(200, 400);
      await p.waitForSelector('html[data-opening="done"]', { timeout: 15_000 });
      await p.waitForTimeout(1500);
      check('rechargement : l’assistant ne se rouvre pas tout seul', !(await present(p, T('wizard'))));
      await p.click(T('tools-btn'));
      await p.click(T('tools-assistant'));
      await p.waitForSelector(T('wizard'));
      check('rouvrable depuis ⋯ → Assistant de démarrage', /Étape 1 sur 4/.test(await text(p, T('wizard-step'))));
      await twoFingerDoubleTap(p);
      await p.waitForSelector(T('decoy'), { timeout: 5000 });
      const hid = await p.evaluate(() => ({ wiz: !!document.querySelector('[data-testid=wizard]'), html: document.documentElement.outerHTML }));
      check('masquage rapide pendant l’assistant : écran neutre, assistant fermé, aucun texte de l’assistant dans la page', !hid.wiz && !/wizard-|Étape 1 sur 4/.test(hid.html));
      await ctx.close();
    }

    // ================================================================ B. Interface épurée, aide, animations
    {
      const { ctx, page: p } = await mk({});
      await boot(p, origin);
      await p.waitForSelector(T('cover'));
      check('hors premier lancement (build de test) : aucun assistant tout seul', !(await present(p, T('wizard'))));
      // 2 touches maximum
      await p.click(T('tools-btn'));
      const groups = await p.locator('.tools__title').allTextContents();
      check('menu ⋯ : quatre rubriques claires', groups.join('|') === 'Notre couple|Réglages|Discrétion|À propos', groups.join('|'));
      const labels = await p.locator('.tools__menu button:not([hidden])').allTextContents();
      check('menu ⋯ : chaque entrée a un libellé', labels.length >= 9 && labels.every((l: string) => l.trim().length > 3), labels.join(' / '));
      check('menu ⋯ : tient dans l’écran (≤ 885 px)', await p.evaluate(() => (document.querySelector('.tools__menu') as HTMLElement).getBoundingClientRect().bottom <= 885));
      await p.click(T('tools-settings'));
      await p.waitForSelector(T('piment-madame'));
      check('réglages en 2 touches : ⋯ puis Réglages', await p.isVisible(T('piment-madame')) && await p.isVisible(T('sl-toggle')) && await p.isVisible(T('defis-media-toggle')));
      check('réglages : tient sur 407 px', await noOverflow(p, T('couple-panel')));
      await p.click(T('couple-close'));
      await p.click(T('open-couple'));
      await p.click(T('couple-tab-reglages'));
      await p.waitForSelector(T('piment-madame'));
      check('réglages en 2 touches : ♡ puis onglet Réglages', await p.isVisible(T('piment-madame')));
      // aide sur chaque écran
      for (const t of ['rdv', 'notes', 'jeux', 'defis', 'idees', 'reglages']) {
        await p.click(T(`couple-tab-${t}`));
        await p.waitForSelector(T(`help-btn-${t}`));
        await p.click(T(`help-btn-${t}`));
        await p.waitForSelector(T(`help-${t}`));
        const h = await text(p, T(`help-${t}`));
        check(`aide « Comment ça marche ? » sur l’onglet ${t}`, /Comment ça marche/.test(h) && h.length < 500);
      }
      check('aide : lisible (contraste ≥ 4,5:1)', (await contrastOf(p, `${T('help-reglages')} p`)) >= 4.5);
      await p.click(T('couple-close'));
      await p.click(T('help-cover'));
      check('aide sur la couverture', /Notre coin/.test(await text(p, T('help-modal'))));
      await p.click(T('help-close'));
      await p.click(T('tools-btn'));
      await p.click(T('tools-help'));
      check('menu ⋯ : « Comment ça marche ? » donne l’aide de l’écran courant', /mois/.test(await text(p, T('help-modal'))));
      await p.click(T('help-close'));
      await p.click(`${T('cover')} ol button >> nth=0`);
      await p.waitForSelector(T('help-month'));
      await p.click(T('help-month'));
      check('aide sur un mois', /roulette/.test(await text(p, T('help-modal'))));
      await p.click(T('help-close'));
      await p.click(T('tools-btn'));
      await p.click(T('tools-share'));
      await p.click(T('help-btn-album'));
      check('aide sur l’album', /phrase secrète/.test(await text(p, T('help-modal'))));
      await p.click(T('help-close'));
      await p.click(T('share-close'));
      await p.click(T('nav-home'));
      await p.waitForSelector(T('open-couple'));

      // menu des jeux : tuiles, dieux
      await p.click(T('open-couple'));
      await p.click(T('couple-tab-jeux'));
      await p.waitForSelector(T('jeux-menu'));
      check('jeux : tuiles lisibles (hauteur ≥ 44 px) et rien ne déborde', await p.evaluate(() => [...document.querySelectorAll('.jeux__tile')].every((b) => b.getBoundingClientRect().height >= 44)) && await noOverflow(p, T('couple-panel')));
      const emblems = await p.locator('.jeux__ghead .emblem').count();
      check('jeux : un petit emblème de dieu par famille', emblems === 6);
      const cTab = [await contrastOf(p, `${T('couple-tab-rdv')} span`), await contrastOf(p, `${T('couple-tab-jeux')} span`)];
      check('barre d’onglets : texte lisible (contraste ≥ 4,5:1), actif compris', cTab.every((c) => c >= 4.5), cTab.map((c) => c.toFixed(2)).join(' / '));
      const cMisc = [await contrastOf(p, '.jeux__ghead small'), await contrastOf(p, T('piment-eff')), await contrastOf(p, '.jeux__tile')];
      check('contrastes : légende des familles, niveau utilisé, tuiles', cMisc.every((c) => c >= 4.5), cMisc.map((c) => c.toFixed(2)).join(' / '));
      // niveau 3 pour « hot »
      await p.click(T('couple-tab-reglages'));
      await p.selectOption(T('piment-madame'), '3');
      await p.selectOption(T('piment-monsieur'), '3');
      await p.waitForFunction(() => (document.querySelector('[data-testid=piment-monsieur]') as HTMLSelectElement).value === '3');
      await p.click(T('couple-tab-jeux'));
      await p.click(T('jeu-open-qoa'));
      check('fiche du jeu : un dieu guide (Éros) avec emblème et phrase d’ambiance', /Éros/.test(await text(p, T('god'))) && (await text(p, T('god-phrase'))).length > 10 && (await p.locator(`${T('god')} svg.emblem`).count()) === 1);
      const scenes: Array<[string, string]> = [['romantique', 'ange'], ['love', 'cupidon'], ['coquine', 'cupidon'], ['hot', 'demon']];
      let frameOk = true;
      let maxAnim = 0;
      for (const [amb, sc] of scenes) {
        await p.click(T(`qoa-amb-${amb}`));
        await p.waitForSelector(`.amb--${sc}`);
        await p.waitForTimeout(250);
        const a = await animatedProps(p, '.amb');
        check(`ambiance ${amb} : scène « ${sc} » animée (transform et opacity seulement)`, a.count >= 3 && SAFE(a.props), `${a.count} animations, ${a.props.join(',')}`);
        if (amb === 'hot') {
          maxAnim = await p.evaluate(() => document.getAnimations().length);
          const fps = await p.evaluate(() => new Promise<number>((r) => { let n = 0; const t0 = performance.now(); const f = () => { n++; performance.now() - t0 < 1500 ? requestAnimationFrame(f) : r((n * 1000) / (performance.now() - t0)); }; requestAnimationFrame(f); }));
          console.log(`INFO images/s mesurées (Chromium headless, rendu logiciel, scène démon) : ${fps.toFixed(0)}`);
          frameOk = fps > 20;
        }
        await p.click(T('qoa-action'));
        await p.waitForSelector(T('qoa-card'));
        const fl = await animatedProps(p, '.flip');
        check(`carte retournée avec animation (${amb})`, fl.count >= 1 && SAFE(fl.props) && /rotateY/.test(await p.evaluate(() => { const a = document.getAnimations().find((x) => (x.effect as KeyframeEffect).target?.closest?.('.flip')); return a ? JSON.stringify((a.effect as KeyframeEffect).getKeyframes()) : ''; })), fl.props.join(','));
        await p.waitForTimeout(900);
        check(`carte (${amb}) : texte visible une fois retournée`, (await text(p, T('qoa-card'))).length > 5 && await p.isVisible(T('qoa-card')));
        await p.click(T('qoa-done'));
        await p.click(T('qoa-end'));
        await p.click(T('qoa-new'));
      }
      check('performance : le rendu de la scène « démon » garde plus de 20 images/s même en rendu logiciel (la mesure sur le Xiaomi reste à faire)', frameOk);
      check('nombre d’animations simultanées raisonnable (scène démon + carte : entre 5 et 40)', maxAnim >= 5 && maxAnim < 40, String(maxAnim));
      const noFilter = await p.evaluate(() => [...document.querySelectorAll('.amb, .amb *, .flip, .flip *')].every((e) => getComputedStyle(e).filter === 'none'));
      check('aucun filtre sur les scènes ni les cartes', noFilter);
      await p.click(T('jeu-back'));
      // dés : animation de lancer
      await p.click(T('jeu-open-des'));
      await p.click(T('de-roll'));
      const dice = await animatedProps(p, '.jeux__die');
      check('dés : animation de lancer en 3D (rotation, transform seulement)', dice.count >= 2 && SAFE(dice.props), `${dice.count} · ${dice.props.join(',')}`);
      await p.waitForFunction(() => !document.querySelector('.jeux__die.rolling'), null, { timeout: 5000 });
      check('dés : résultat lisible après le lancer', (await text(p, T('de-result'))).length > 8);
      await p.click(T('jeu-back'));
      await p.click(T('couple-tab-defis'));
      await p.waitForSelector('.amb--cupidon');
      check('défis complices : Cupidon (arc, flèche, cœurs)', (await p.locator('.amb--cupidon .amb__bow').count()) === 1 && (await p.locator('.amb--cupidon .amb__arrow').count()) === 1);
      // chaque jeu a son dieu (emblème + phrase)
      await p.click(T('couple-tab-jeux'));
      await p.waitForSelector(T('jeux-menu'));
      const ids = await p.locator('[data-testid^=jeu-open-]').evaluateAll((els: Element[]) => els.map((e) => e.getAttribute('data-testid')!.replace('jeu-open-', '')));
      const gods = new Set<string>();
      for (const id of ids) {
        await p.click(T(`jeu-open-${id}`));
        await p.waitForSelector(T('god'));
        gods.add(await p.getAttribute(T('god'), 'data-god'));
        await p.click(T('jeu-back'));
      }
      check(`${ids.length} jeux : chacun a son dieu guide (Éros, Aphrodite, Vénus, Hathor, Freyja, Psyché)`, gods.size === 6, [...gods].join(','));
      check('zone des dieux : lisible à 407 px', await noOverflow(p, T('couple-panel')));
      await ctx.close();
    }

    // ================================================================ C. prefers-reduced-motion
    {
      const { ctx, page: p } = await mk({ reduce: true });
      await boot(p, origin);
      await p.click(T('open-couple'));
      await p.click(T('couple-tab-jeux'));
      await p.click(T('jeu-open-qoa'));
      check('mouvement réduit : la préférence est bien vue par la page', await p.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches));
      await p.click(T('qoa-amb-romantique'));
      await p.waitForSelector('.amb--ange');
      await p.click(T('qoa-action'));
      await p.waitForSelector(T('qoa-card'));
      await p.waitForTimeout(400);
      const a = await animatedProps(p, '.amb, .flip, .jeux__die');
      check('mouvement réduit : aucune animation dans les scènes ni les cartes', a.count === 0, `${a.count} animation(s)`);
      check('mouvement réduit : la scène reste dessinée (figure fixe), la carte est lisible', (await p.locator('.amb--ange .amb__core').count()) === 1 && await p.isVisible('.amb--ange .amb__core') && await p.isVisible(T('qoa-card')) && !(await present(p, '.flip--go')));
      check('mouvement réduit : plumes et cœurs qui tombent masqués', await p.evaluate(() => [...document.querySelectorAll('.amb__fall, .amb__rise')].every((e) => getComputedStyle(e).display === 'none')));
      await p.click(T('jeu-back'));
      await p.click(T('jeu-open-des'));
      await p.click(T('de-roll'));
      await p.waitForTimeout(200);
      check('mouvement réduit : les dés donnent leur résultat sans rotation', (await animatedProps(p, '.jeux__die')).count === 0 && (await text(p, T('de-result'))).length > 8);
      await p.click(T('jeu-back'));
      await p.click(T('couple-tab-defis'));
      await p.waitForSelector('.amb--cupidon');
      await p.waitForTimeout(300);
      check('mouvement réduit : Cupidon immobile', (await animatedProps(p, '.amb')).count === 0);
      await ctx.close();
    }

    check('zéro requête réseau hors origine', outbound.length === 0, outbound.join(' '));
    check('aucune erreur JavaScript', errors.length === 0, errors.join(' | '));
  } finally {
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
