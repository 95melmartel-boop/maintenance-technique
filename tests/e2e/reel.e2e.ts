/**
 * Test navigateur réel (Chromium headless, Playwright) — tranche 3 : roulette 1–3 + netteté immédiate.
 *   npm run test:e2e:reel      (viewport 407×885, deviceScaleFactor 3, aucune requête hors 127.0.0.1)
 */
import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize, resolve } from 'node:path';
import { makePng } from '../fixtures/geo.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SCRATCH = process.env.CB_E2E_DIR ?? '/tmp/claude-0/s/774113948898/scratchpad/e2e-reel';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = createRequire(import.meta.url)('playwright') as any;

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.mp4': 'video/mp4' };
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
  const w = window as unknown as { __imgs: Array<{ complete: boolean; w: number }>; __vibrate: number };
  w.__imgs = [];
  w.__vibrate = 0;
  // La CSP (connect-src 'self') interdit fetch(blob:) : on garde le Blob derrière chaque URL fabriquée.
  const blobs = new Map<string, Blob>();
  (window as unknown as { __blobs: Map<string, Blob> }).__blobs = blobs;
  const orig = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (b: Blob | MediaSource) => {
    const u = orig(b);
    if (b instanceof Blob) blobs.set(u, b);
    return u;
  };
  navigator.vibrate = () => (w.__vibrate++, true);
  // État de chaque image de la roulette AU MOMENT où elle entre dans la page : doit déjà être décodée.
  new MutationObserver((muts) => {
    for (const m of muts)
      for (const n of Array.from(m.addedNodes)) {
        const imgs = n instanceof HTMLImageElement ? [n] : n instanceof Element ? Array.from(n.querySelectorAll('img.media__img')) : [];
        for (const i of imgs as HTMLImageElement[]) w.__imgs.push({ complete: i.complete, w: i.naturalWidth });
      }
  }).observe(document, { childList: true, subtree: true });
};

async function main() {
  rmSync(SCRATCH, { recursive: true, force: true });
  mkdirSync(SCRATCH, { recursive: true });
  const b = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/build.ts'), '--couple=demo', '--edition=madame'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, CB_TEST: '1', CB_BUILD_DIR: join(SCRATCH, 'build') },
  });
  if (b.status !== 0) throw new Error(`build : ${b.stderr}`);
  const { server, port } = await serve(join(SCRATCH, 'build', 'demo-madame'));
  const origin = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch();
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
  page.on('pageerror', (e: Error) => console.log('pageerror:', e.message));
  const png = join(SCRATCH, 'nouvelle.png');
  writeFileSync(png, makePng(64, 64).file);
  const mp4 = join(ROOT, 'tests/fixtures/telephone-faststart.mp4');

  try {
    await page.goto(`${origin}/`);
    await page.waitForSelector('html[data-ready="1"]', { timeout: 60_000 });
    await page.waitForSelector('html[data-opening=\"playing\"]'); await page.mouse.click(200, 400); await page.waitForSelector('html[data-opening=\"done\"]'); // toucher pour passer l'ouverture

    const counts: number[] = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
      const all = await new Promise<Array<{ month: number }>>((r) => { const q = db.transaction('media').objectStore('media').getAll(); q.onsuccess = () => r(q.result); });
      db.close();
      return Array.from({ length: 12 }, (_, i) => all.filter((x) => x.month === i + 1).length);
    });
    const M2 = counts.findIndex((n) => n === 2) + 1; // mois à 2 médias (roulette, puis 3e ajout)
    const M1 = counts.findIndex((n, i) => n === 1 && i + 1 !== M2) + 1; // mois à 1 média (ajout d'une vidéo)
    const H2 = String(M2).padStart(2, '0');
    const H1 = String(M1).padStart(2, '0');
    check('jeu de démo : un mois à 2 médias et un à 1', M2 > 0 && M1 > 0, `comptes=${counts.join(',')}`);

    // ---- 1. chaque mois : net tout de suite, aucune frame vide ----
    let blank = 0;
    let empties = 0;
    for (let m = 1; m <= 12; m++) {
      await page.evaluate((mm: number) => { (window as unknown as { __imgs: unknown[] }).__imgs = []; location.hash = `#/${String(mm).padStart(2, '0')}`; }, m);
      await page.waitForSelector(`[data-testid=stage][data-state=idle][data-month="${m}"]`);
      const st = await page.evaluate(() => {
        const w = window as unknown as { __imgs: Array<{ complete: boolean; w: number }> };
        const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('.reel img.media__img'));
        return { atInsert: w.__imgs, now: imgs.map((i) => i.complete && i.naturalWidth > 0), n: document.querySelectorAll('.reel__slide').length };
      });
      if (st.n === 0) empties++;
      blank += st.atInsert.filter((x: { complete: boolean; w: number }) => !x.complete || x.w === 0).length + st.now.filter((x: boolean) => !x).length;
    }
    check('chaque mois net dès l’insertion (img décodées avant affichage, aucune frame vide)', blank === 0, `images non décodées : ${blank}, mois sans média : ${empties}`);
    const rect = await page.evaluate(() => { const r = document.querySelector('.media')!.getBoundingClientRect(); return { h: r.height / window.innerHeight }; });
    check('zone média = environ 2/3 de la hauteur', rect.h > 0.55 && rect.h < 0.7, rect.h.toFixed(2));

    // ---- 2. préchargement N−1 / N+1 ----
    await page.evaluate(() => (location.hash = '#/05'));
    await page.waitForFunction(() => document.documentElement.dataset.preloaded === '4,5,6');
    check('couvertures N−1 et N+1 préchargées et décodées', true, await page.evaluate(() => document.documentElement.dataset.preloaded ?? ''));

    // ---- 3. snap + compteur + vibration (mois à 2 médias) ----
    await page.evaluate((h: string) => (location.hash = `#/${h}`), H2);
    await page.waitForSelector(`[data-testid=stage][data-state=idle][data-month="${M2}"] .reel__slide`);
    const c0 = await page.textContent('[data-testid=reel-counter]');
    check('compteur initial « 1 / 2 »', c0?.trim() === '1 / 2', c0 ?? '');
    const w = await page.$eval('.reel', (r: Element) => r.clientWidth);
    await page.$eval('.reel', (r: Element, x: number) => { (r as HTMLElement).scrollLeft = x * 0.62; }, w);
    await page.waitForFunction(() => document.querySelector('[data-testid=reel-counter]')!.textContent!.trim() === '2 / 2', null, { timeout: 5000 });
    await page.waitForTimeout(400);
    const sl = await page.$eval('.reel', (r: Element) => (r as HTMLElement).scrollLeft);
    const snapped = Math.abs(sl - w) < 2;
    check('scroll-snap : la roulette se cale sur la 2e diapositive', snapped, `scrollLeft=${sl} largeur=${w}`);
    check('compteur « 2 / 2 » après le glissement', true);
    check('vibration courte en fin de course', (await page.evaluate(() => (window as unknown as { __vibrate: number }).__vibrate)) >= 1);
    const css = await page.$eval('.reel', (r: Element) => getComputedStyle(r).scrollSnapType);
    check('CSS scroll-snap-type x mandatory (sans librairie)', /x mandatory/.test(css), css);

    // ---- 4. 3e média puis bascule Ajouter → Remplacer ----
    check('à 2/3 : bouton « Ajouter »', /Ajouter/.test((await page.textContent('[data-testid=import-btn]')) ?? ''));
    await page.setInputFiles('[data-testid=import-input]', png);
    await page.click('[data-testid=import-confirm]');
    await page.waitForFunction(() => document.querySelectorAll('.reel__slide').length === 3);
    check('3 médias dans le mois', true);
    const mode = await page.$eval('[data-testid=import-btn]', (e: Element) => ({ t: e.textContent, m: (e as HTMLElement).dataset.mode }));
    check('à 3/3 : le bouton devient « Remplacer »', mode.m === 'replace' && /Remplacer/.test(mode.t ?? ''), JSON.stringify(mode));
    await page.click('[data-testid=import-btn]');
    const slots = await page.$$('[data-testid^=slot-]');
    check('sélecteur : 3 miniatures', slots.length === 3);
    await page.click('[data-testid=slot-1]');
    const info = await page.textContent('[data-testid=replace-info]');
    check('le sélecteur indique lequel sera écrasé', /média 2 \/ 3 sera effacé/.test(info ?? ''), info ?? '');
    const idsBefore: string[] = await page.$$eval('.reel__slide', (l: Element[]) => l.map((s) => (s as HTMLElement).dataset.id!));
    await page.setInputFiles('[data-testid=import-input]', png);
    await page.waitForSelector('[data-testid=import-confirm]');
    const ann = await page.textContent('[data-testid=import-panel]');
    check('annonce de remplacement avant confirmation', /remplacera le média 2 \/ 3/.test(ann ?? ''), (ann ?? '').slice(0, 120));
    await page.click('[data-testid=import-confirm]');
    await page.waitForFunction((old: string[]) => {
      const ids = Array.from(document.querySelectorAll<HTMLElement>('.reel__slide')).map((s) => s.dataset.id!);
      return ids.length === 3 && ids[1] !== old[1];
    }, idsBefore);
    const idsAfter: string[] = await page.$$eval('.reel__slide', (l: Element[]) => l.map((s) => (s as HTMLElement).dataset.id!));
    check('seul le média choisi est remplacé (position conservée)', idsAfter[0] === idsBefore[0] && idsAfter[2] === idsBefore[2] && idsAfter[1] !== idsBefore[1]);

    // ---- 5. couverture, ordre, retrait ----
    const dbRead = (): Promise<string[]> => page.evaluate(async (mm: number) => {
      const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
      const all = await new Promise<Array<{ id: string; month: number; order: number; cover: boolean }>>((r) => { const q = db.transaction('media').objectStore('media').getAll(); q.onsuccess = () => r(q.result); });
      db.close();
      return all.filter((x: { month: number }) => x.month === mm).sort((a, b) => a.order - b.order).map((x) => `${x.id}:${x.cover ? 'C' : '-'}`);
    }, M2);
    await page.click('[data-testid=tool-cover]'); // le média affiché (2e)
    await page.waitForFunction(() => document.querySelector('[data-testid=tool-cover]')?.getAttribute('aria-pressed') === 'true');
    let db1: string[] = await dbRead();
    check('désigner la couverture', db1[1].endsWith(':C') && db1.filter((x) => x.endsWith(':C')).length === 1, db1.join(' '));
    await page.click('[data-testid=tool-left]');
    await page.waitForFunction(() => document.querySelector('[data-testid=reel-counter]')?.textContent?.trim() === '1 / 3');
    db1 = await dbRead() as string[];
    check('réordonner (← échange avec le voisin, couverture suit)', db1[0].endsWith(':C') && db1[0].startsWith(idsAfter[1]), db1.join(' '));
    await page.click('[data-testid=tool-remove]');
    await page.click('[data-testid=tool-remove]');
    await page.waitForFunction(() => document.querySelectorAll('.reel__slide').length === 2);
    db1 = await dbRead() as string[];
    check('retirer (confirmation en 2 temps) → 2 médias, un seul couverture', db1.length === 2 && db1.filter((x) => x.endsWith(':C')).length === 1, db1.join(' '));
    check('retiré → le bouton redevient « Ajouter »', /Ajouter/.test((await page.textContent('[data-testid=import-btn]')) ?? ''));

    // ---- 6. vidéo : muette, poster, playsinline, poster compté ----
    await page.evaluate((h: string) => (location.hash = `#/${h}`), H1);
    await page.waitForSelector(`[data-testid=stage][data-state=idle][data-month="${M1}"] .reel__slide`);
    await page.setInputFiles('[data-testid=import-input]', mp4);
    await page.waitForSelector('[data-testid=import-confirm]', { timeout: 30_000 });
    const vann = (await page.textContent('[data-testid=import-panel]')) ?? '';
    check('annonce : l’image d’aperçu de la vidéo est comptée', /image d’aperçu/.test(vann), vann.slice(0, 140));
    await page.click('[data-testid=import-confirm]');
    await page.waitForFunction(() => document.querySelectorAll('.reel__slide').length === 2);
    const v = await page.$eval('[data-testid=reel-video]', (e: Element) => { const x = e as HTMLVideoElement; return { muted: x.muted, poster: x.poster, inline: x.hasAttribute('playsinline'), auto: x.autoplay, controls: x.controls, paused: x.paused }; });
    check('vidéo muette, playsinline, poster défini, pas d’autoplay sonore', v.muted && v.inline && v.poster.startsWith('blob:') && !v.auto, JSON.stringify(v));
    const rec = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
      const all = await new Promise<Array<{ kind: string; size: number; blob: Blob; poster: Blob | null }>>((r) => { const q = db.transaction('media').objectStore('media').getAll(); q.onsuccess = () => r(q.result); });
      db.close();
      const x = all.find((y) => y.kind === 'video')!;
      return { size: x.size, blob: x.blob.size, poster: x.poster?.size ?? 0, type: x.poster?.type };
    });
    check('poster stocké à part (JPEG), compté dans size (vidéo + poster)', rec.poster > 0 && rec.type === 'image/jpeg' && rec.size === rec.blob + rec.poster, JSON.stringify(rec));
    const src = readFileSync(mp4).length;
    check('vidéo non recompressée (taille ≈ fichier d’origine, métadonnées retirées au plus)', rec.blob <= src && rec.blob > src * 0.9, `${rec.blob} / ${src}`);
    await page.$eval('.reel', (r: Element, x: number) => { (r as HTMLElement).scrollLeft = x; }, await page.$eval('.reel', (r: Element) => r.clientWidth));
    await page.waitForFunction(() => document.querySelector('[data-testid=reel-video]') && !(document.querySelector('[data-testid=reel-video]') as HTMLVideoElement).paused, null, { timeout: 8000 }).catch(() => {});
    const playing = await page.$eval('[data-testid=reel-video]', (e: Element) => ({ paused: (e as HTMLVideoElement).paused, muted: (e as HTMLVideoElement).muted }));
    check('autoplay muet seulement quand visible', !playing.paused && playing.muted, JSON.stringify(playing));
    await page.$eval('.reel', (r: Element) => { (r as HTMLElement).scrollLeft = 0; });
    await page.waitForFunction(() => (document.querySelector('[data-testid=reel-video]') as HTMLVideoElement).paused, null, { timeout: 5000 });
    check('en pause dès que la vidéo n’est plus visible', true);
    check('aucun repli qualité inutile (appareil qui suit)', await page.$eval('[data-testid=reel-notice]', (e: Element) => (e as HTMLElement).hidden));

    // ---- 7. octets affichés = octets en base ----
    let compared = 0;
    let identical = 0;
    for (const m of [5, M2, M1, 9]) {
      await page.evaluate((mm: number) => (location.hash = `#/${String(mm).padStart(2, '0')}`), m);
      await page.waitForSelector(`[data-testid=stage][data-state=idle][data-month="${m}"]`);
      const r = await page.evaluate(async (mm: number) => {
        const db = await new Promise<IDBDatabase>((rs) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => rs(q.result); });
        const all = await new Promise<Array<{ id: string; month: number; kind: string; blob: Blob; poster: Blob | null }>>((rs) => { const q = db.transaction('media').objectStore('media').getAll(); q.onsuccess = () => rs(q.result); });
        db.close();
        const sha = async (b: ArrayBuffer) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (x) => x.toString(16).padStart(2, '0')).join('');
        const out: boolean[] = [];
        for (const s of Array.from(document.querySelectorAll<HTMLElement>('.reel__slide'))) {
          const rec = all.find((x) => x.id === s.dataset.id && x.month === mm)!;
          const el = s.querySelector('img,video') as HTMLImageElement | HTMLVideoElement;
          const url = el instanceof HTMLVideoElement ? el.src : el.src;
          const shown = await (window as unknown as { __blobs: Map<string, Blob> }).__blobs.get(url)!.arrayBuffer();
          out.push((await sha(shown)) === (await sha(await rec.blob.arrayBuffer())));
          if (el instanceof HTMLVideoElement && rec.poster) out.push((await sha(await (window as unknown as { __blobs: Map<string, Blob> }).__blobs.get(el.poster)!.arrayBuffer())) === (await sha(await rec.poster.arrayBuffer())));
        }
        return out;
      }, m);
      compared += r.length;
      identical += r.filter(Boolean).length;
    }
    check('octets affichés = octets stockés (SHA-256, aucune recompression)', compared > 0 && compared === identical, `${identical}/${compared}`);

    check('aucune requête réseau externe', outbound.length === 0, outbound.join(','));
  } finally {
    await browser.close();
    server.close();
    rmSync(SCRATCH, { recursive: true, force: true });
  }
  console.log(failures === 0 ? '\nTOUT PASSE' : `\n${failures} ÉCHEC(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
