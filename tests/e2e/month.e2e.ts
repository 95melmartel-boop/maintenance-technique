/**
 * Test navigateur réel (Chromium headless, Playwright) — tranche 4 : écran mois, fond flouté, dévoilement, ouverture.
 *   npm run test:e2e:month      (viewport 407×885, deviceScaleFactor 3, aucune requête hors 127.0.0.1)
 * Les mesures de fluidité sont INDICATIVES : Chromium headless n'est pas le Xiaomi 17.
 */
import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize, resolve } from 'node:path';
import { decodePng } from '../fixtures/pngdecode.ts';
import { worstContrast, type RGB } from '../../src/ui/wcag.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SCRATCH = process.env.CB_E2E_DIR ?? '/tmp/claude-0/s/774113948898/scratchpad/e2e-month';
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
    res.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' });
    createReadStream(f).pipe(res);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, port: (server.address() as { port: number }).port })));
}

const INIT = () => {
  (globalThis as unknown as { __name: (f: unknown) => unknown }).__name = (f: unknown) => f;
  const w = window as unknown as { __imgs: Array<{ cls: string; complete: boolean; w: number }>; __vib: unknown[] };
  w.__imgs = [];
  w.__vib = [];
  navigator.vibrate = ((p: VibratePattern) => (w.__vib.push(p), true)) as typeof navigator.vibrate;
  new MutationObserver((muts) => {
    for (const m of muts)
      for (const n of Array.from(m.addedNodes)) {
        const imgs = n instanceof HTMLImageElement ? [n] : n instanceof Element ? Array.from(n.querySelectorAll('img')) : [];
        for (const i of imgs as HTMLImageElement[]) w.__imgs.push({ cls: i.className, complete: i.complete, w: i.naturalWidth });
      }
  }).observe(document, { childList: true, subtree: true });
};

const idle = (page: Page, m: number) =>
  page.waitForFunction((x: number) => { const s = document.querySelector<HTMLElement>('[data-testid=stage]'); return !!s && s.dataset.state === 'idle' && s.dataset.month === String(x); }, m, { timeout: 15_000 });
const stageMonth = (page: Page): Promise<number> => page.evaluate(() => Number(document.querySelector<HTMLElement>('[data-testid=stage]')!.dataset.month));
async function swipe(page: Page, dir: 1 | -1) {
  const y0 = 560;
  await page.mouse.move(200, y0);
  await page.mouse.down();
  await page.mouse.move(202, y0 - dir * 40, { steps: 3 });
  await page.mouse.move(204, y0 - dir * 120, { steps: 3 });
  await page.mouse.up();
}
/** Contraste WCAG du texte de la grille : pixels RÉELS derrière chaque texte (texte rendu transparent, halo conservé). */
async function measureContrast(page: Page): Promise<{ worst: number; at: string; n: number }> {
  type Item = { x: number; y: number; w: number; h: number; rgb: number[]; alpha: number; text: string };
  const items: Item[] = await page.evaluate(() => {
    const norm = (css: string) => { const c = document.createElement('canvas'); c.width = c.height = 1; const g = c.getContext('2d')!; g.fillStyle = css; g.fillRect(0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data; return { rgb: [d[0], d[1], d[2]], alpha: d[3] / 255 }; };
    const out: Array<{ x: number; y: number; w: number; h: number; rgb: number[]; alpha: number; text: string }> = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('.stage .month .lower__page :is(td, th, h2, .legend)'))) {
      const tn = Array.from(el.childNodes).find((n) => n.nodeType === 3 && n.textContent!.trim());
      if (!tn) continue;
      const r = document.createRange();
      r.selectNodeContents(tn);
      const b = r.getBoundingClientRect();
      out.push({ x: b.x, y: b.y, w: b.width, h: b.height, ...norm(getComputedStyle(el).color), text: el.textContent!.trim() });
    }
    return out;
  });
  const handle = await page.addStyleTag({ content: '.lower__page * { color: transparent !important; }' });
  await page.waitForTimeout(60);
  const png = decodePng(await page.screenshot());
  await handle.evaluate((e: Element) => e.remove());
  const k = png.width / (await page.evaluate(() => innerWidth));
  let worst = Infinity;
  let at = '';
  for (const it of items) {
    const x0 = Math.max(0, Math.floor(it.x * k)), x1 = Math.min(png.width, Math.ceil((it.x + it.w) * k));
    const y0 = Math.max(0, Math.floor(it.y * k)), y1 = Math.min(png.height, Math.ceil((it.y + it.h) * k));
    const px: number[] = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.push(png.data[(y * png.width + x) * 4], png.data[(y * png.width + x) * 4 + 1], png.data[(y * png.width + x) * 4 + 2], 255);
    const c = worstContrast(it.rgb as unknown as RGB, it.alpha, px, 0.01);
    if (c < worst) { worst = c; at = `« ${it.text} » ${c.toFixed(2)}:1`; }
  }
  return { worst, at, n: items.length };
}

async function main() {
  rmSync(SCRATCH, { recursive: true, force: true });
  mkdirSync(SCRATCH, { recursive: true });
  const outDirs: Record<string, string> = {};
  for (const ed of ['madame', 'monsieur']) {
    const b = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/build.ts'), '--couple=demo', `--edition=${ed}`], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CB_TEST: '1', CB_BUILD_DIR: join(SCRATCH, `build-${ed}`) } });
    if (b.status !== 0) throw new Error(`build ${ed} : ${b.stderr}`);
    outDirs[ed] = join(SCRATCH, `build-${ed}`, `demo-${ed}`);
  }
  const messagesFile = JSON.parse(readFileSync(join(ROOT, 'messages-ouverture.json'), 'utf8')) as Record<string, string[]>;
  const browser = await chromium.launch();

  for (const ed of ['madame', 'monsieur'] as const) {
    console.log(`\n=== édition ${ed} ===`);
    const { server, port } = await serve(outDirs[ed]);
    const origin = `http://127.0.0.1:${port}`;
    const ctx = await browser.newContext({ viewport: { width: 407, height: 885 }, deviceScaleFactor: 3, serviceWorkers: 'block' });
    const outbound: string[] = [];
    await ctx.route('**/*', (route: { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => {
      const u = route.request().url();
      if (u.startsWith(origin) || u.startsWith('blob:') || u.startsWith('data:')) return route.continue();
      outbound.push(u);
      return route.abort();
    });
    await ctx.addInitScript(INIT);
    const page = await ctx.newPage();
    page.on('pageerror', (e: Error) => { failures++; console.log('pageerror:', e.message); });

    try {
      // ---------- Ouverture ----------
      await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
      const first = await page.evaluate(() => {
        const s = document.getElementById('splash')!;
        const l = s.querySelector('.sp__logo')!.getBoundingClientRect();
        return { bg: getComputedStyle(s).backgroundColor, visible: !s.hidden, cx: l.x + l.width / 2, cy: l.y + l.height / 2, vw: innerWidth, vh: innerHeight, beat: getComputedStyle(s.querySelector('.sp__beat')!).animationName };
      });
      check('première image = logo sur fond #0e0709, centré, cœur qui bat', first.bg === 'rgb(14, 7, 9)' && first.visible && Math.abs(first.cx - first.vw / 2) < 1 && Math.abs(first.cy - first.vh / 2) < 1 && first.beat === 'sp-beat', JSON.stringify(first));
      await page.waitForSelector('html[data-opening="playing"]', { timeout: 60_000 });
      const t0 = Date.now();
      const msg0: string = await page.textContent('.sp__msg');
      check('message affiché pris dans la liste de l’édition (' + ed + ')', messagesFile[ed].some((m) => msg0.startsWith(m)), msg0);
      await page.waitForTimeout(1000);
      const mid = await page.evaluate(() => ({ heart: !!document.querySelector('.sp__heart'), pageOp: Number(getComputedStyle(document.querySelector('.sp__pagegrp')!).opacity), covered: document.querySelector('[data-testid=cover]') !== null }));
      check('la page du logo s’efface, le cœur reste seul ; la couverture est déjà posée dessous', mid.heart && mid.pageOp < 0.05 && mid.covered, JSON.stringify(mid));
      await page.waitForTimeout(900);
      const shards = await page.evaluate(() => ({ n: document.querySelectorAll('.sp__shard').length, vib: (window as unknown as { __vib: unknown[] }).__vib }));
      check('explosion : éclats SVG et vibration forte', shards.n >= 30 && shards.vib.some((v: unknown) => Array.isArray(v) && v.length >= 3), `${shards.n} éclats, vibrations=${JSON.stringify(shards.vib)}`);
      await page.waitForSelector('html[data-opening="done"]', { timeout: 8000 });
      const dur = Date.now() - t0;
      check('durée totale de l’ouverture ≤ 5 s', dur <= 5300, `${dur} ms (marge 300 ms de mesure)`);
      // nature des animations : transform + opacity seulement
      // ---------- Messages différents, passage d’un toucher, rejeu ----------
      const seen = [msg0];
      for (let i = 0; i < 3; i++) {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForSelector('html[data-opening="playing"]', { timeout: 60_000 });
        seen.push(await page.textContent('.sp__msg'));
        const t = Date.now();
        await page.mouse.click(200, 400);
        await page.waitForSelector('html[data-opening="done"]');
        if (i === 0) check('ouverture passée d’un toucher (< 600 ms)', Date.now() - t < 600, `${Date.now() - t} ms`);
      }
      check('message différent à chaque ouverture', new Set(seen).size === seen.length, `${seen.length} ouvertures`);
      await page.click('[data-testid=replay-opening]');
      await page.waitForSelector('html[data-opening="playing"]');
      const msgR: string = await page.textContent('.sp__msg');
      check('rejouable depuis la couverture (nouveau message)', !seen.includes(msgR), msgR);
      await page.mouse.click(200, 400);
      await page.waitForSelector('html[data-opening="done"]');
      await page.waitForFunction(() => document.getElementById('splash')!.hidden);

      // ---------- Fonds floutés en base ----------
      const blurKeys: number[] = await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
        const k = await new Promise<number[]>((r) => { const q = db.transaction('blur').objectStore('blur').getAllKeys(); q.onsuccess = () => r(q.result as number[]); });
        db.close();
        return k;
      });
      check('12 fonds floutés calculés une fois et stockés en IndexedDB', blurKeys.length === 12, blurKeys.join(','));

      // ---------- Navigation 12 mois, deux sens, Décembre → Janvier, avec dévoilement ----------
      await page.evaluate(() => { (window as unknown as { __imgs: unknown[] }).__imgs = []; });
      await swipe(page, 1);
      await idle(page, 1);
      let ok = true;
      const trail: number[] = [1];
      for (let i = 0; i < 12; i++) {
        const before = await stageMonth(page);
        await swipe(page, 1);
        // en cours d'animation : un seul état « revealing », deux écrans, uniquement transform/opacity
        if (i === 3) {
          await page.waitForFunction(() => document.querySelector<HTMLElement>('[data-testid=stage]')!.dataset.state === 'revealing');
          const info = await page.evaluate(() => {
            const anims = document.getAnimations();
            const props = new Set<string>();
            for (const a of anims) for (const k of (a.effect as KeyframeEffect).getKeyframes()) for (const p of Object.keys(k)) if (!['offset', 'easing', 'composite', 'computedOffset'].includes(p)) props.add(p);
            return { n: anims.length, props: [...props], dur: anims.map((a) => (a.effect as KeyframeEffect).getTiming().duration), ease: (anims[0]?.effect as KeyframeEffect | undefined)?.getTiming().easing, screens: document.querySelectorAll('.stage > .screen').length };
          });
          check('dévoilement : transform + opacity uniquement, ~600 ms, cubic-bezier(.22,.61,.36,1), 2 écrans superposés', info.props.every((p: string) => p === 'transform' || p === 'opacity') && info.props.length > 0 && info.dur.includes(600) && info.ease === 'cubic-bezier(0.22, 0.61, 0.36, 1)' && info.screens === 2, JSON.stringify(info));
        }
        const expected = before === 12 ? 1 : before + 1;
        await idle(page, expected).catch(async (e: Error) => { console.log('DIAG', i, expected, await page.evaluate(() => [location.hash, document.querySelector<HTMLElement>('[data-testid=stage]')!.dataset.state, document.querySelector<HTMLElement>('[data-testid=stage]')!.dataset.month, document.querySelectorAll('.stage > .screen').length])); throw e; });
        trail.push(expected);
        if ((await stageMonth(page)) !== expected) ok = false;
      }
      check('12 mois vers l’avant par swipe vertical, Décembre → Janvier compris', ok && trail.join() === '1,2,3,4,5,6,7,8,9,10,11,12,1', trail.join('>'));
      for (let i = 0; i < 12; i++) {
        const before = await stageMonth(page);
        await swipe(page, -1);
        const expected = before === 1 ? 12 : before - 1;
        await idle(page, expected);
        if (i === 0 && expected !== 12) ok = false;
      }
      check('mois précédent (séquence inversée) : 12 pas en arrière, Janvier → Décembre compris', ok && (await stageMonth(page)) === 1);
      const imgs: Array<{ cls: string; complete: boolean; w: number }> = await page.evaluate(() => (window as unknown as { __imgs: Array<{ cls: string; complete: boolean; w: number }> }).__imgs);
      const bad = imgs.filter((i) => !i.complete || i.w === 0);
      check('aucune frame floue de chargement : toute image (photo, fond flou) est décodée à son insertion', imgs.length >= 50 && bad.length === 0, `${imgs.length} images insérées, ${bad.length} non décodées`);
      const nBg = imgs.filter((i) => i.cls === 'bg__img').length;
      check('fond flouté présent à chaque écran', nBg >= 25, `${nBg}`);

      // flèches discrètes + clavier
      await page.click('[data-testid=nav-next]');
      await idle(page, 2);
      await page.keyboard.press('ArrowUp');
      await idle(page, 1);
      check('flèches discrètes et clavier changent de mois', true);

      // roulette horizontale distincte : un glissement horizontal ne change pas de mois
      await page.evaluate(() => (location.hash = '#/02'));
      await idle(page, 2);
      await page.mouse.move(300, 300); await page.mouse.down(); await page.mouse.move(100, 330, { steps: 6 }); await page.mouse.up();
      await page.waitForTimeout(900);
      check('swipe horizontal (roulette) ≠ swipe vertical : le mois ne change pas', (await stageMonth(page)) === 2);

      // ---------- Interruptible ----------
      await page.evaluate(() => (location.hash = '#/05'));
      await idle(page, 5);
      await swipe(page, 1);
      await page.waitForTimeout(150);
      await swipe(page, 1); // geste pendant l'animation : la termine, enchaîne
      await idle(page, 7);
      check('geste pendant l’animation : terminée proprement puis enchaînée (5 → 7)', (await page.evaluate(() => document.querySelectorAll('.stage > .screen').length)) === 1);
      await swipe(page, 1);
      await page.waitForTimeout(200);
      await swipe(page, -1); // renverse
      await idle(page, 7);
      check('geste inverse pendant l’animation : retour propre au mois d’origine, aucun état bloqué', (await page.evaluate(() => document.querySelectorAll('.stage > .screen').length)) === 1);
      for (let i = 0; i < 6; i++) { await page.keyboard.press('ArrowDown'); await page.waitForTimeout(70); }
      await page.waitForFunction(() => document.querySelector<HTMLElement>('[data-testid=stage]')!.dataset.state === 'idle', null, { timeout: 15_000 });
      check('rafale de 6 gestes : état final cohérent (7 + 6 = 1)', (await stageMonth(page)) === 1 && (await page.evaluate(() => document.querySelectorAll('.stage > .screen').length)) === 1, String(await stageMonth(page)));

      // ---------- Fluidité (INDICATIF : headless ≠ Xiaomi 17) ----------
      await page.evaluate(() => {
        const w = window as unknown as { __frames: number[] };
        w.__frames = [];
        let last = performance.now();
        const loop = (t: number) => { w.__frames.push(t - last); last = t; if (w.__frames.length < 400) requestAnimationFrame(loop); };
        requestAnimationFrame(loop);
      });
      for (let i = 0; i < 4; i++) { await swipe(page, 1); await page.waitForTimeout(750); }
      const frames: number[] = await page.evaluate(() => (window as unknown as { __frames: number[] }).__frames);
      const f = frames.slice(1);
      const lost = f.filter((d) => d > 20).length;
      console.log(`INFO fluidité (indicatif, headless) : ${f.length} images, moyenne ${(f.reduce((a, b) => a + b, 0) / f.length).toFixed(1)} ms, > 20 ms : ${lost}, pire ${Math.max(...f).toFixed(0)} ms`);

      // ---------- Contraste WCAG ≥ 4,5 sur les 12 mois ----------
      let worst = Infinity;
      let worstAt = '';
      let total = 0;
      for (let m = 1; m <= 12; m++) {
        await page.evaluate((mm: number) => (location.hash = `#/${String(mm).padStart(2, '0')}`), m);
        await idle(page, m);
        await page.waitForTimeout(80);
        const r = await measureContrast(page);
        total += r.n;
        if (r.worst < worst) { worst = r.worst; worstAt = `mois ${m} ${r.at}`; }
      }
      check('contraste WCAG ≥ 4,5:1 sur les 12 mois (pixels réels derrière chaque chiffre)', worst >= 4.5 && total > 300, `pire : ${worstAt} sur ${total} textes`);
    } catch (e) {
      failures++;
      console.log('ERREUR', e instanceof Error ? e.stack : e);
    } finally {
      check('aucune requête réseau hors 127.0.0.1', outbound.length === 0, outbound.join(' '));
      await ctx.close();
      server.close();
    }
  }
  await browser.close();
  console.log(failures ? `\n${failures} ÉCHEC(S)` : '\nTous les contrôles e2e passent');
  process.exit(failures ? 1 : 0);
}
void main();
