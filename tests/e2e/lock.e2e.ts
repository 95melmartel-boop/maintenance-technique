/**
 * E2E (Chromium headless, 407×885) : verrou à code, écran neutre en arrière-plan, hors-ligne, mise à jour, installation.
 *   npx tsx tests/e2e/lock.e2e.ts
 * Build de TEST (CB_TEST=1) de l'édition madame ; le verrou est activé par la clé de test cb-test-lock (absente des builds de production).
 */
import { spawnSync } from 'node:child_process';
import { cpSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize, resolve } from 'node:path';
import { decodePng } from '../fixtures/pngdecode.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SCRATCH = process.env.CB_E2E_DIR ?? '/tmp/claude-0/s/774113948898/scratchpad/e2e-lock';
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
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
function serve(dir: string): Promise<{ server: Server; port: number }> {
  const server = createServer((req, res) => {
    const p = normalize(decodeURIComponent((req.url ?? '/').split('?')[0].split('#')[0]));
    const f = join(dir, p === '/' ? 'index.html' : p);
    if (!f.startsWith(dir) || !existsSync(f) || statSync(f).isDirectory()) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    createReadStream(f).pipe(res);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, port: (server.address() as { port: number }).port })));
}
const INIT = () => {
  (globalThis as unknown as { __name: (f: unknown) => unknown }).__name = (f: unknown) => f;
  localStorage.setItem('cb-test-lock', '1'); // active le verrou dans un build de test
};
const locked = (page: Page): Promise<boolean> => page.evaluate(() => document.querySelector('.lock')!.classList.contains('on'));
const waitUnlocked = (page: Page) => page.waitForFunction(() => !document.querySelector('.lock')!.classList.contains('on') && !document.documentElement.dataset.locked, null, { timeout: 15_000 });
const waitLocked = (page: Page) => page.waitForFunction(() => document.querySelector('.lock')!.classList.contains('on'), null, { timeout: 5000 });
async function enter(page: Page, code: string) {
  for (const d of code) await page.click(`[data-testid=key-${d}]`);
}
const msgOf = (page: Page): Promise<string> => page.textContent('[data-testid=lock-msg]');
const dots = (page: Page): Promise<number> => page.evaluate(() => Number(document.querySelector<HTMLElement>('[data-testid=lock-dots]')!.dataset.count ?? 0));
const hide = (page: Page) => page.evaluate(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  // vérifié dans le même tick : l'écran neutre est posé de façon SYNCHRONE
  return getComputedStyle(document.querySelector('.privacy')!).display;
});
const show = (page: Page, skewMs = 0) => page.evaluate((skew: number) => {
  if (skew) { const real = Date.now.bind(Date); const off = skew; Date.now = () => real() + off; }
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  document.dispatchEvent(new Event('visibilitychange'));
}, skewMs);
const idleCover = (page: Page) => page.waitForSelector('[data-testid=cover]', { timeout: 30_000 });

function build(outDir: string, test: boolean): string {
  const b = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/build.ts'), '--couple=demo', '--edition=madame'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...(test ? { CB_TEST: '1' } : {}), CB_BUILD_DIR: outDir } });
  if (b.status !== 0) throw new Error(`build : ${b.stdout}${b.stderr}`);
  return join(outDir, 'demo-madame');
}
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));

/** Fabrique la « version n » d'une livraison : fichier JS renommé et modifié, index.html et sw.js mis à jour comme un vrai nouveau build. */
function deploy(base: string, dest: string, n: number) {
  rmSync(dest, { recursive: true, force: true });
  cpSync(base, dest, { recursive: true });
  const html = readFileSync(join(dest, 'index.html'), 'utf8');
  const entry = /assets\/(index-[^"']+\.js)/.exec(html)![1];
  const next = entry.replace('.js', `-v${n}.js`);
  writeFileSync(join(dest, 'assets', next), readFileSync(join(dest, 'assets', entry), 'utf8') + `\nwindow.__ver=${n};`);
  rmSync(join(dest, 'assets', entry));
  writeFileSync(join(dest, 'index.html'), html.replaceAll(entry, next) + `<!--v${n}-->`);
  const sw = readFileSync(join(dest, 'sw.js'), 'utf8').replaceAll(entry, next).replace(/(url:"index\.html",revision:")[^"]*"/, `$1v${n}"`);
  writeFileSync(join(dest, 'sw.js'), sw.replaceAll(entry, next));
}

async function main() {
  rmSync(SCRATCH, { recursive: true, force: true });
  mkdirSync(SCRATCH, { recursive: true });
  const base = build(join(SCRATCH, 'build'), true);
  const live = join(SCRATCH, 'live');
  deploy(base, live, 1);
  const { server, port } = await serve(live);
  const origin = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 407, height: 885 }, deviceScaleFactor: 1 });
  const outbound: string[] = [];
  await ctx.route('**/*', (route: { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => {
    const u = route.request().url();
    if (u.startsWith(origin) || u.startsWith('blob:') || u.startsWith('data:')) return route.continue();
    outbound.push(u);
    return route.abort();
  });
  await ctx.addInitScript(INIT);
  let page: Page = await ctx.newPage();
  const errs: string[] = [];
  page.on('pageerror', (e: Error) => errs.push(e.message));

  try {
    // ---------- Verrou à l'ouverture ----------
    await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.lock.on', { timeout: 10_000 });
    const first = await page.evaluate(() => {
      const l = document.querySelector('.lock')!;
      const r = l.getBoundingClientRect();
      const top = document.elementFromPoint(200, 440);
      return { covers: r.width === innerWidth && r.height === innerHeight, hit: !!top && l.contains(top), beat: getComputedStyle(document.querySelector('.lk__beat')!).animationName, title: document.querySelector('[data-testid=lock-title]')!.textContent, keys: document.querySelectorAll('.lk__pad button').length };
    });
    check('verrou plein écran dès le premier affichage, cœur qui bat, clavier numérique', first.covers && first.hit && first.beat === 'lk-beat' && first.keys === 11, JSON.stringify(first));

    await enter(page, '0000');
    await page.waitForFunction(() => document.querySelector('[data-testid=lock-msg]')!.textContent === 'Code incorrect', null, { timeout: 5000 });
    check('mauvais code : refusé, message, saisie effacée, toujours verrouillé', (await locked(page)) && (await dots(page)) === 0);

    await page.waitForSelector('html[data-ready="1"]', { timeout: 60_000 });
    await page.waitForTimeout(1500);
    const state = await page.evaluate(() => document.documentElement.dataset.opening);
    check('l’ouverture « cœur » ne démarre PAS tant que le code n’est pas saisi', state === 'loading', `état=${state}`);

    const t0 = Date.now();
    await enter(page, PIN);
    await page.waitForSelector('html[data-opening="playing"]', { timeout: 5000 });
    const dt = Date.now() - t0;
    check('bon code : déverrouillé, puis ouverture cœur', !(await locked(page)), `${dt} ms (vérification PBKDF2 comprise)`);
    await page.waitForSelector('html[data-opening="done"]', { timeout: 10_000 });
    await idleCover(page);
    check('plus aucun écran de verrou après l’ouverture', await page.evaluate(() => getComputedStyle(document.querySelector('.lock')!).display === 'none'));

    // ---------- Écran neutre en arrière-plan ----------
    const disp = await hide(page);
    check('visibilitychange=hidden : écran neutre posé de façon synchrone (même tick)', disp === 'grid', `display=${disp}`);
    const box = await page.evaluate(() => { const r = document.querySelector('.privacy__logo')!.getBoundingClientRect(); return { x: r.x - 4, y: r.y - 4, w: r.width + 8, h: r.height + 8 }; });
    const png = decodePng(await page.screenshot());
    let foreign = 0;
    for (let y = 0; y < png.height; y++)
      for (let x = 0; x < png.width; x++) {
        if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) continue;
        const i = (y * png.width + x) * 4;
        if (png.data[i] !== 14 || png.data[i + 1] !== 7 || png.data[i + 2] !== 9) foreign++;
      }
    check('capture pendant l’état « hidden » : uniquement le logo sur #0e0709 (aucun pixel de l’app)', foreign === 0, `${foreign} pixels étrangers sur ${png.width * png.height}`);
    await show(page);
    check('retour rapide (< 30 s) : pas de verrou, écran neutre retiré', !(await locked(page)) && (await page.evaluate(() => !document.querySelector('.privacy')!.classList.contains('on'))));
    await hide(page);
    await show(page, 40_000);
    await waitLocked(page);
    check('retour après > 30 s : verrou remis, écran neutre retiré', (await locked(page)) && (await page.evaluate(() => !document.querySelector('.privacy')!.classList.contains('on'))));
    const underLock = await page.evaluate(() => { const top = document.elementFromPoint(200, 200); return !!top && document.querySelector('.lock')!.contains(top); });
    check('verrou remis : l’interface en dessous n’est pas touchable', underLock);
    await enter(page, PIN);
    await waitUnlocked(page);

    // ---------- Limitation des essais ----------
    await page.evaluate(() => (document.querySelector<HTMLElement>('[data-testid=tools-btn]')!).click());
    await page.click('[data-testid=tools-lock-now]');
    await waitLocked(page);
    for (let i = 0; i < 4; i++) {
      await enter(page, '9999');
      await page.waitForFunction(() => document.querySelector('[data-testid=lock-msg]')!.textContent === 'Code incorrect');
      await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[data-testid=key-1]')!.disabled);
    }
    check('4 erreurs : aucun délai imposé', !(await page.isDisabled('[data-testid=key-1]')));
    await enter(page, '9999');
    await page.waitForFunction(() => /Trop d’essais/.test(document.querySelector('[data-testid=lock-msg]')!.textContent ?? ''), null, { timeout: 5000 });
    check('5e erreur : clavier bloqué avec compte à rebours', (await page.isDisabled('[data-testid=key-1]')) && /Réessayez dans (29|30) s/.test(await msgOf(page)), await msgOf(page));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.lock.on');
    await page.waitForFunction(() => /Trop d’essais/.test(document.querySelector('[data-testid=lock-msg]')!.textContent ?? ''), null, { timeout: 5000 });
    check('le délai survit au rechargement de la page', await page.isDisabled('[data-testid=key-1]'));
    const tries = await page.evaluate(() => JSON.parse(localStorage.getItem('cb-lock-tries')!));
    check('compteur persistant, aucun effacement de données', tries.fails === 5 && tries.until > Date.now() && (await page.evaluate(() => localStorage.length)) >= 2, JSON.stringify(tries));
    await page.evaluate(() => localStorage.setItem('cb-lock-tries', JSON.stringify({ fails: 5, until: Date.now() + 1500 })));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.lock.on');
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[data-testid=key-1]')!.disabled, null, { timeout: 6000 });
    await enter(page, PIN);
    await waitUnlocked(page);
    check('après l’attente : le bon code ouvre à nouveau (jamais de verrou définitif)', true);
    check('compteur remis à zéro après un succès', (await page.evaluate(() => JSON.parse(localStorage.getItem('cb-lock-tries')!))).fails === 0);

    // ---------- Changer le code ----------
    await idleCover(page);
    await page.waitForSelector('html[data-opening="done"]', { timeout: 15_000 });
    await page.click('[data-testid=tools-btn]');
    await page.click('[data-testid=tools-change-pin]');
    await page.waitForFunction(() => document.querySelector('[data-testid=lock-title]')?.textContent === 'Code actuel');
    await enter(page, '1111');
    await page.waitForFunction(() => document.querySelector('[data-testid=lock-msg]')!.textContent === 'Code incorrect');
    check('changer le code : l’ancien code est exigé (un faux est refusé)', (await page.textContent('[data-testid=lock-title]')) === 'Code actuel');
    await enter(page, PIN);
    await page.waitForFunction(() => /Nouveau code/.test(document.querySelector('[data-testid=lock-title]')?.textContent ?? ''));
    await enter(page, '56789');
    await page.click('[data-testid=key-ok]');
    await page.waitForFunction(() => document.querySelector('[data-testid=lock-title]')?.textContent === 'Confirmez le nouveau code');
    await enter(page, '56780');
    await page.waitForFunction(() => document.querySelector('[data-testid=lock-msg]')!.textContent === 'Les deux codes sont différents');
    await enter(page, '56789');
    await page.waitForSelector('[data-testid=flash-note]');
    check('nouveau code à 5 chiffres confirmé et enregistré', !(await locked(page)));
    const stored = await page.evaluate(() => localStorage.getItem('cb-lock-pin') ?? '');
    check('le nouveau code n’est stocké qu’en empreinte (jamais en clair)', !stored.includes('56789') && stored.includes('"iterations":600000'));
    await page.click('[data-testid=tools-btn]');
    await page.click('[data-testid=tools-lock-now]');
    await waitLocked(page);
    check('clavier à 5 chiffres après changement', (await page.locator('.lk__dot').count()) === 5);
    await enter(page, PIN + '0');
    await page.waitForFunction(() => document.querySelector('[data-testid=lock-msg]')!.textContent === 'Code incorrect');
    check('l’ancien code ne marche plus', await locked(page));
    await enter(page, '56789');
    await waitUnlocked(page);
    check('le nouveau code marche', true);
    // retour au code de livraison pour la suite
    await page.evaluate(() => localStorage.removeItem('cb-lock-pin'));

    // ---------- Installation ----------
    const hiddenBefore = await page.evaluate(() => { const b = document.querySelector<HTMLElement>('[data-testid=tools-install]')!; return b.hidden; });
    await page.evaluate(() => {
      const ev = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt: () => Promise<{ outcome: string }> };
      (window as unknown as { __prompted: number }).__prompted = 0;
      ev.prompt = async () => { (window as unknown as { __prompted: number }).__prompted++; return { outcome: 'accepted' }; };
      dispatchEvent(ev);
    });
    await page.click('[data-testid=tools-btn]');
    const shown = await page.evaluate(() => !document.querySelector<HTMLElement>('[data-testid=tools-install]')!.hidden);
    await page.click('[data-testid=tools-install]');
    const prompted = await page.evaluate(() => (window as unknown as { __prompted: number }).__prompted);
    check('« Installer l’app » : caché par défaut, apparaît avec beforeinstallprompt, déclenche l’installation', hiddenBefore && shown && prompted === 1);

    // ---------- Hors ligne ----------
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 20_000 });
    await page.waitForSelector('.lock.on');
    await enter(page, PIN);
    await waitUnlocked(page);
    await idleCover(page);
    const used = await page.evaluate(() => Number(document.querySelector<HTMLElement>('[data-testid=storage]')!.dataset.used));
    const cacheUrls: string[] = await page.evaluate(async () => { const out: string[] = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(r.url); return out; });
    check('service worker actif ; coquille en cache, AUCUN média dans le cache HTTP', cacheUrls.length > 3 && !cacheUrls.some((u) => /\/media\//.test(u)), `${cacheUrls.length} entrées`);
    check('médias présents en IndexedDB', used > 0, `${used} octets`);
    await ctx.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.lock.on', { timeout: 15_000 });
    await enter(page, '0000');
    await page.waitForFunction(() => document.querySelector('[data-testid=lock-msg]')!.textContent === 'Code incorrect');
    await enter(page, PIN);
    await waitUnlocked(page);
    await idleCover(page);
    const usedOff = await page.evaluate(() => Number(document.querySelector<HTMLElement>('[data-testid=storage]')!.dataset.used));
    await page.click('[data-testid=nav-home]').catch(() => undefined);
    await page.evaluate(() => { location.hash = '#/03'; });
    await page.waitForFunction(() => { const s = document.querySelector<HTMLElement>('[data-testid=stage]'); return !!s && s.dataset.state === 'idle' && s.dataset.month === '3'; }, null, { timeout: 15_000 });
    const mediaOk = await page.evaluate(() => Array.from(document.querySelectorAll('img')).some((i) => i.src.startsWith('blob:') && i.naturalWidth > 0));
    check('HORS LIGNE : rechargement, verrou, code, couverture, mois et médias (IndexedDB) fonctionnent', usedOff === used && mediaOk, `used=${usedOff}`);
    await ctx.setOffline(false);

    // ---------- Relivraison : mise à jour sans perte de données ----------
    const log: string[] = [];
    const ver = (p: Page): Promise<number | null> => p.evaluate(() => (window as unknown as { __ver?: number }).__ver ?? null);
    const lockedIn = async (p: Page) => { await p.waitForSelector('.lock.on', { timeout: 15_000 }); await enter(p, PIN); await waitUnlocked(p); await idleCover(p); };
    await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
    await lockedIn(page);
    check('livraison v1 en service', (await ver(page)) === 1);
    deploy(base, live, 2); // le photographe relivre
    await page.reload({ waitUntil: 'domcontentloaded' });
    await lockedIn(page);
    await page.waitForSelector('[data-testid=update-banner]', { timeout: 20_000 });
    log.push(`ouverture 1 après relivraison : version affichée ${await ver(page)}, bandeau « Nouvelle version disponible » visible`);
    check('relivraison v2 : l’app propose « Nouvelle version disponible » sans rien changer d’elle-même', (await ver(page)) === 1);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await lockedIn(page);
    const v2 = await ver(page);
    log.push(`ouverture 2 (simple rechargement, sans accepter) : version affichée ${v2}`);
    await page.close();
    page = await ctx.newPage();
    page.on('pageerror', (e: Error) => errs.push(e.message));
    await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
    await lockedIn(page);
    const v3 = await ver(page);
    log.push(`ouverture 3 (app fermée puis rouverte, sans accepter) : version affichée ${v3}`);
    deploy(base, live, 4);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await lockedIn(page);
    await page.waitForSelector('[data-testid=update-banner]', { timeout: 20_000 });
    const before = await page.evaluate(() => Number(document.querySelector<HTMLElement>('[data-testid=storage]')!.dataset.used));
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => undefined), page.click('[data-testid=update-apply]')]);
    await lockedIn(page);
    await page.waitForFunction(() => (window as unknown as { __ver?: number }).__ver === 4, null, { timeout: 15_000 });
    const after = await page.evaluate(() => Number(document.querySelector<HTMLElement>('[data-testid=storage]')!.dataset.used));
    log.push(`« Mettre à jour » : version affichée ${await ver(page)}, médias avant/après = ${before}/${after} octets`);
    check('« Mettre à jour » applique la nouvelle version sans perte de médias', (await ver(page)) === 4 && before === after && before > 0);
    console.log('--- procédure mesurée ---\n' + log.map((l) => '  ' + l).join('\n'));

    // ---------- Production (build/ produit par `npm run build`, sans CB_TEST) : aucun crochet de test, aucun code en clair ----------
    for (const ed of ['madame', 'monsieur']) {
      const dir = join(ROOT, 'build', `demo-${ed}`);
      if (!existsSync(dir)) { console.log(`INFO build/demo-${ed} absent : contrôle de production ignoré`); continue; }
      const text = walk(dir).filter((f) => /\.(js|html|css|json|webmanifest)$/.test(f)).map((f) => readFileSync(f, 'utf8')).join('\n');
      check(`build de production ${ed} : pas de clé de test du verrou, pas de crochet de poster`, !text.includes('cb-test-lock') && !text.includes('__cbPosterOverride'));
      check(`build de production ${ed} : le code de démonstration (${PIN}) n’apparaît pas en clair`, !text.includes(PIN));
      check(`build de production ${ed} : empreinte PBKDF2 600000 itérations + sel`, /iterations:\s*6e5|iterations:\s*600000|"iterations":600000/.test(text) && /salt/.test(text));
    }
    check('aucune erreur de page', errs.length === 0, errs.join(' | '));
    check('aucune requête réseau hors 127.0.0.1', outbound.length === 0, outbound.join(' '));
  } catch (e) {
    failures++;
    console.log('ERREUR', e instanceof Error ? e.stack : e);
  } finally {
    await ctx.close();
    await browser.close();
    server.close();
  }
  console.log(failures ? `\n${failures} ÉCHEC(S)` : '\nTous les contrôles e2e passent');
  process.exit(failures ? 1 : 0);
}
void main();
