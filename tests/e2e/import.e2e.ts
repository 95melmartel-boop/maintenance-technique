/**
 * Test navigateur réel (Chromium headless, Playwright) — tranche 2.
 *   npm run test:e2e
 * 1. Build demo/madame dans un dossier temporaire, servi en local (127.0.0.1). Toute requête vers un
 *    autre hôte est bloquée ET comptée (doit rester à 0).
 * 2. Premier lancement : médias de séance chargés en IndexedDB (fetch no-store), affichés via blob:,
 *    aucun <img src="media/...">, rien en Cache Storage, rien en localStorage, persist() demandé, espace affiché.
 * 3. Import d'un MP4 d'environ 500 Mo géolocalisé (©xyz GPS, numéro de série, XMP) : stocké sans crash,
 *    octets identiques à l'attendu (métadonnées neutralisées, mdat identique), aucune lecture > 16 Mio.
 * 4. JPEG réel (encodé par Chromium) + Exif GPS injecté : octets = JPEG d'origine, pixels décodés identiques.
 * 5. estimate() simulé faible : import refusé avec message clair, base strictement inchangée.
 * Les gros fichiers sont créés dans le scratchpad et supprimés à la fin (même en cas d'échec).
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readFileSync, rmSync, statfsSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize, resolve } from 'node:path';
import { exifTiff, geoBetweenScans, GPS_TEXT, makeJpeg, mp4Header, SERIAL } from '../fixtures/geo.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SCRATCH = process.env.CB_E2E_DIR ?? '/tmp/claude-0/s/774113948898/scratchpad/e2e';
const PAYLOAD = 500_000_000;
const SLICE = 16 * 1024 * 1024;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = createRequire(import.meta.url)('playwright') as any;

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

/** Bloc pseudo-aléatoire de 1 Mio, varié par index (le contenu de mdat doit être unique par tranche). */
const BLOCK = (() => {
  const b = Buffer.alloc(1 << 20);
  let x = 0x9e3779b9;
  for (let i = 0; i < b.length; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    b[i] = x & 255;
  }
  return b;
})();
function payloadChunk(i: number, len: number): Buffer {
  const c = Buffer.from(BLOCK.subarray(0, len));
  c.writeUInt32BE(i, 0);
  return c;
}

/** Écrit le gros MP4 et renvoie les empreintes SHA-256 par tranche de 16 Mio de la version ATTENDUE. */
function writeBigMp4(path: string): { size: number; expectedSlices: string[] } {
  const { head, expectedHead, mdatHeader } = mp4Header(PAYLOAD);
  const fd = openSync(path, 'w');
  const slices: string[] = [];
  let h = createHash('sha256');
  let inSlice = 0;
  const feed = (b: Buffer) => {
    let o = 0;
    while (o < b.length) {
      const k = Math.min(b.length - o, SLICE - inSlice);
      h.update(b.subarray(o, o + k));
      inSlice += k;
      o += k;
      if (inSlice === SLICE) {
        slices.push(h.digest('hex'));
        h = createHash('sha256');
        inSlice = 0;
      }
    }
  };
  writeSync(fd, head);
  writeSync(fd, mdatHeader);
  feed(expectedHead);
  feed(mdatHeader);
  for (let i = 0, left = PAYLOAD; left > 0; i++) {
    const c = payloadChunk(i, Math.min(left, 1 << 20));
    writeSync(fd, c);
    feed(c);
    left -= c.length;
  }
  if (inSlice) slices.push(h.digest('hex'));
  closeSync(fd);
  return { size: head.length + mdatHeader.length + PAYLOAD, expectedSlices: slices };
}

const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
/** Requêtes /media/ vues par le serveur, avec les en-têtes de cache envoyés par le navigateur. */
const served: Array<{ url: string; cacheControl: string; pragma: string }> = [];
function serve(dir: string): Promise<{ server: Server; port: number }> {
  const server = createServer((req, res) => {
    if (req.url?.includes('/media/')) served.push({ url: req.url, cacheControl: String(req.headers['cache-control'] ?? ''), pragma: String(req.headers.pragma ?? '') });
    const p = normalize(decodeURIComponent((req.url ?? '/').split('?')[0].split('#')[0]));
    const f = join(dir, p === '/' ? 'index.html' : p);
    if (!f.startsWith(dir) || !existsSync(f) || statSync(f).isDirectory()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' });
    createReadStream(f).pipe(res);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, port: (server.address() as { port: number }).port })));
}

/** Instrumentation dans la page (test uniquement) : lectures de Blob et estimate() simulable. */
const INIT = () => {
  const w = window as unknown as { __reads: number[]; __fakeEstimate: StorageEstimate | null };
  w.__reads = [];
  w.__fakeEstimate = null;
  // Le MP4 factice de 500 Mo n'est pas décodable : poster simulé (le vrai décodage est testé dans reel.e2e.ts).
  (globalThis as unknown as { __cbPosterOverride: () => Promise<Blob> }).__cbPosterOverride = async () => new Blob([new Uint8Array(1000)], { type: 'image/jpeg' });
  // tsx/esbuild entoure les fonctions nommées de __name(...) dans le code passé à page.evaluate.
  (globalThis as unknown as { __name: (f: unknown) => unknown }).__name = (f: unknown) => f;
  for (const m of ['arrayBuffer', 'text', 'bytes', 'stream'] as const) {
    const orig = (Blob.prototype as unknown as Record<string, (...a: unknown[]) => unknown>)[m];
    if (!orig) continue;
    (Blob.prototype as unknown as Record<string, unknown>)[m] = function (this: Blob, ...a: unknown[]) {
      w.__reads.push(this.size);
      return orig.apply(this, a);
    };
  }
  const est = navigator.storage.estimate.bind(navigator.storage);
  navigator.storage.estimate = async () => w.__fakeEstimate ?? est();
};

async function main() {
  const fsInfo = statfsSync('/tmp');
  const free = fsInfo.bavail * fsInfo.bsize;
  console.log(`Espace libre avant : ${(free / 1e9).toFixed(1)} Go`);
  if (free < 3e9) throw new Error('Moins de 3 Go libres : test annulé.');
  rmSync(SCRATCH, { recursive: true, force: true });
  mkdirSync(SCRATCH, { recursive: true });

  const b = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/build.ts'), '--couple=demo', '--edition=madame'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, CB_TEST: '1', CB_BUILD_DIR: join(SCRATCH, 'build') },
  });
  if (b.status !== 0) throw new Error(`build : ${b.stderr}`);
  const site = join(SCRATCH, 'build', 'demo-madame');
  const { server, port } = await serve(site);
  const origin = `http://127.0.0.1:${port}`;

  const big = join(SCRATCH, 'video-geo-500mo.mp4');
  const t0 = Date.now();
  const { size: bigSize, expectedSlices } = writeBigMp4(big);
  console.log(`MP4 factice : ${(bigSize / 1e6).toFixed(0)} Mo écrits en ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  const ctx = await chromium.launchPersistentContext(join(SCRATCH, 'profile'), { headless: true, serviceWorkers: 'block' });
  try {
    const outbound: string[] = [];
    const mediaRequests: string[] = [];
    await ctx.route('**/*', (route: { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => {
      const u = route.request().url();
      if (u.startsWith(origin) || u.startsWith('blob:') || u.startsWith('data:')) return route.continue();
      outbound.push(u);
      return route.abort();
    });
    ctx.on('request', (r: { url(): string }) => {
      if (r.url().includes('/media/')) mediaRequests.push(r.url());
    });
    await ctx.addInitScript(INIT);
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    page.on('pageerror', (e: Error) => console.log('pageerror:', e.message));

    // ---- 1er lancement ----
    await page.goto(`${origin}/`);
    await page.waitForSelector('html[data-ready="1"]', { timeout: 60_000 });
    await page.waitForSelector('html[data-opening=\"playing\"]'); await page.mouse.click(200, 400); await page.waitForSelector('html[data-opening=\"done\"]'); // toucher pour passer l'ouverture
    const st = await page.textContent('[data-testid=storage]');
    check('#16 espace utilisé affiché en permanence', /Espace utilisé : .+ sur 20 Go/.test(st ?? ''), st ?? '');
    check('#16 protection contre l’effacement affichée', /effacement automatique : (oui|non)/.test(st ?? ''), st ?? '');
    const seeded = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
      const all = await new Promise<Array<{ month: number; origin: string; blob: Blob }>>((r) => { const q = db.transaction('media').objectStore('media').getAll(); q.onsuccess = () => r(q.result); });
      const meta = await new Promise((r) => { const q = db.transaction('meta').objectStore('meta').get('persist-asked'); q.onsuccess = () => r(q.result); });
      db.close();
      return { n: all.length, blobs: all.every((x) => x.blob instanceof Blob), origins: [...new Set(all.map((x) => x.origin))], meta };
    });
    check('séance chargée en IndexedDB (Blob)', seeded.n === 16 && seeded.blobs && seeded.origins.join() === 'seance', JSON.stringify({ n: seeded.n, origins: seeded.origins }));
    check('persist() demandé au premier lancement (mémorisé)', !!seeded.meta, JSON.stringify(seeded.meta));
    // cache:'no-store' => Chromium envoie Cache-Control/Pragma: no-cache et n'écrit pas la réponse dans le cache HTTP.
    check('#13 médias chargés avec cache:no-store', served.length === 16 && served.every((m) => /no-cache/.test(m.cacheControl) && /no-cache/.test(m.pragma)), `${served.length} requêtes, cache-control=${[...new Set(served.map((m) => m.cacheControl))].join(',')}`);

    await page.goto(`${origin}/#/01`);
    await page.waitForFunction((x: string) => { const st = document.querySelector<HTMLElement>('[data-testid=stage]'); return !!st && st.dataset.state === 'idle' && st.dataset.month === String(Number(x)); }, `01`);
    await page.waitForSelector('.media__img');
    const imgs: string[] = await page.$$eval('img', (l: Element[]) => l.map((i) => i.getAttribute('src') ?? ''));
    check('#13 affichage depuis IndexedDB (blob:), aucun src="media/…"', imgs.length > 0 && imgs.every((s) => s.startsWith('blob:') || s.includes('/icons/')), imgs.join(' '));
    const storageChecks = await page.evaluate(async () => {
      const keys = await caches.keys();
      const entries = (await Promise.all(keys.map(async (k) => (await (await caches.open(k)).keys()).map((r) => r.url)))).flat();
      return { media: entries.filter((u) => u.includes('/media/')), ls: localStorage.length };
    });
    check('#13 aucun média en Cache Storage', storageChecks.media.length === 0, storageChecks.media.join(','));
    check('#13 rien en localStorage', storageChecks.ls === 0);
    const before24 = mediaRequests.length;
    await page.reload();
    await page.waitForSelector('html[data-ready="1"]');
    await page.waitForSelector('html[data-opening=\"playing\"]'); await page.mouse.click(200, 400); await page.waitForSelector('html[data-opening=\"done\"]'); // toucher pour passer l'ouverture
    check('2e lancement : aucun re-téléchargement des médias', mediaRequests.length === before24);
    // Révocation des URLs blob: au changement d'écran.
    const firstSrc: string = await page.$eval('.media__img', (i: Element) => (i as HTMLImageElement).src).catch(() => '');
    await page.goto(`${origin}/#/02`);
    await page.waitForFunction((x: string) => { const st = document.querySelector<HTMLElement>('[data-testid=stage]'); return !!st && st.dataset.state === 'idle' && st.dataset.month === String(Number(x)); }, `02`);
    await page.waitForFunction((s: string) => !document.querySelector(`img[src="${s}"]`), firstSrc);
    const revoked = await page.evaluate(async (u: string) => { try { await fetch(u); return false; } catch { return true; } }, firstSrc);
    check('URL blob: de l’écran précédent révoquée', !!firstSrc && revoked);

    // Mois avec de la place (< 3 médias).
    const counts: Record<number, number> = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
      const all = await new Promise<Array<{ month: number }>>((r) => { const q = db.transaction('media').objectStore('media').getAll(); q.onsuccess = () => r(q.result); });
      db.close();
      const c: Record<number, number> = {};
      for (let m = 1; m <= 12; m++) c[m] = all.filter((x) => x.month === m).length;
      return c;
    });
    const free3 = Object.entries(counts).filter(([, n]) => n < 3).map(([m]) => Number(m));
    const [mBig, mJpeg, mProg] = free3;

    // ---- Import 500 Mo ----
    await page.goto(`${origin}/#/${String(mBig).padStart(2, '0')}`);
    await page.waitForFunction((x: string) => { const st = document.querySelector<HTMLElement>('[data-testid=stage]'); return !!st && st.dataset.state === 'idle' && st.dataset.month === String(Number(x)); }, `${String(mBig).padStart(2, '0')}`);
    await page.waitForSelector('[data-testid=import-input]', { state: 'attached' });
    await page.evaluate(() => ((window as unknown as { __reads: number[] }).__reads = []));
    await page.setInputFiles('[data-testid=import-input]', big);
    await page.waitForSelector('[data-testid=import-panel][data-state=confirm]', { timeout: 60_000 });
    const announce = await page.textContent('[data-testid=import-panel]');
    check('#7 estimation annoncée avant import', /va occuper 500(,\d)? Mo.*il restera .+ autorisés par le navigateur/.test(announce ?? ''), announce ?? '');
    const t1 = Date.now();
    await page.click('[data-testid=import-confirm]');
    await page.waitForSelector('[data-testid=import-panel][data-state=done], [data-testid=import-panel][data-state=refused]', { timeout: 300_000 });
    const res = await page.textContent('[data-testid=import-panel]');
    check('#6 import 500 Mo terminé sans crash', /Média ajouté/.test(res ?? ''), `${res} (${((Date.now() - t1) / 1000).toFixed(1)} s)`);
    const maxRead = await page.evaluate(() => Math.max(0, ...(window as unknown as { __reads: number[] }).__reads));
    check('#6 aucune lecture de Blob > 16 Mio pendant l’import (pas d’arrayBuffer() entier)', maxRead <= 16 * 1024 * 1024, `plus grosse lecture : ${maxRead} o`);

    const sliceHashes = async () =>
      page.evaluate(async ({ slice }: { slice: number }) => {
        const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
        const all = await new Promise<Array<{ id: string; origin: string; kind: string; size: number; blob: Blob }>>((r) => { const q = db.transaction('media').objectStore('media').getAll(); q.onsuccess = () => r(q.result); });
        db.close();
        const v = all.find((x) => x.origin === 'client' && x.kind === 'video');
        if (!v) return null;
        const hashes: string[] = [];
        for (let o = 0; o < v.blob.size; o += slice) {
          const d = await crypto.subtle.digest('SHA-256', await v.blob.slice(o, o + slice).arrayBuffer());
          hashes.push([...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join(''));
        }
        const head = new TextDecoder('latin1').decode(await v.blob.slice(0, 4096).arrayBuffer());
        return { id: v.id, size: v.blob.size, recSize: v.size, hashes, head, total: all.length };
      }, { slice: SLICE });
    const stored: { id: string; size: number; recSize: number; hashes: string[]; head: string; total: number } | null = await sliceHashes();
    check('#6 stocké en IndexedDB, taille identique', !!stored && stored.size === bigSize, `${stored?.size} / ${bigSize}`);
    check('#3/#10 octets identiques à l’attendu (mdat intact, métadonnées neutralisées)', !!stored && stored.hashes.length === expectedSlices.length && stored.hashes.every((x, i) => x === expectedSlices[i]), `${stored?.hashes.length} tranches de 16 Mio comparées`);
    check('#10 GPS et numéro de série absents', !!stored && !stored.head.includes(GPS_TEXT) && !stored.head.includes(SERIAL));

    // ---- JPEG réel : pixels intacts ----
    const jpegB64: string = await page.evaluate(async () => {
      const c = new OffscreenCanvas(64, 48);
      const g = c.getContext('2d')!;
      for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) { g.fillStyle = `rgb(${x * 4},${y * 5},${(x * y) % 255})`; g.fillRect(x, y, 1, 1); }
      const b = await c.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
      const u = new Uint8Array(await b.arrayBuffer());
      let s = '';
      for (const v of u) s += String.fromCharCode(v);
      return btoa(s);
    });
    const clean = Buffer.from(jpegB64, 'base64');
    const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.from([0, 0]), Buffer.from('Exif\0\0', 'latin1'), exifTiff(1)]);
    app1.writeUInt16BE(app1.length - 2, 2);
    const geoJpeg = Buffer.concat([clean.subarray(0, 2), app1, clean.subarray(2)]);
    const jpegPath = join(SCRATCH, 'photo-geo.jpg');
    writeFileSync(jpegPath, geoJpeg);
    await page.goto(`${origin}/#/${String(mJpeg).padStart(2, '0')}`);
    await page.waitForFunction((x: string) => { const st = document.querySelector<HTMLElement>('[data-testid=stage]'); return !!st && st.dataset.state === 'idle' && st.dataset.month === String(Number(x)); }, `${String(mJpeg).padStart(2, '0')}`);
    await page.waitForSelector('[data-testid=import-input]', { state: 'attached' });
    await page.setInputFiles('[data-testid=import-input]', jpegPath);
    await page.waitForSelector('[data-testid=import-panel][data-state=confirm]');
    await page.click('[data-testid=import-confirm]');
    await page.waitForSelector('[data-testid=import-panel][data-state=done]');
    const px: { same: boolean; pxEqual: boolean; n: number } = await page.evaluate(async ({ geo, clean }: { geo: string; clean: string }) => {
      const dec = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
      const all = await new Promise<Array<{ origin: string; mime: string; blob: Blob }>>((r) => { const q = db.transaction('media').objectStore('media').getAll(); q.onsuccess = () => r(q.result); });
      db.close();
      const rec = all.find((x) => x.origin === 'client' && x.mime === 'image/jpeg')!;
      const stored = new Uint8Array(await rec.blob.arrayBuffer());
      const ref = dec(clean);
      const same = stored.length === ref.length && stored.every((v, i) => v === ref[i]);
      const pixels = async (b: Blob) => {
        const bm = await createImageBitmap(b);
        const c = new OffscreenCanvas(bm.width, bm.height);
        const g = c.getContext('2d')!;
        g.drawImage(bm, 0, 0);
        return g.getImageData(0, 0, bm.width, bm.height).data;
      };
      const a = await pixels(new Blob([dec(geo)]));
      const b = await pixels(rec.blob);
      return { same, pxEqual: a.length === b.length && a.every((v, i) => v === b[i]), n: a.length / 4 };
    }, { geo: geoJpeg.toString('base64'), clean: jpegB64 });
    check('#10 JPEG : octets stockés = JPEG d’origine sans l’APP1 GPS', px.same);
    check('#3/#10 JPEG : pixels décodés identiques avant/après', px.pxEqual, `${px.n} pixels comparés`);

    // ---- JPEG PROGRESSIF avec APP1 Exif GPS + COM entre deux scans ----
    const prog = readFileSync(join(ROOT, 'tests/fixtures/progressive.jpg'));
    const progGeoPath = join(SCRATCH, 'progressif-geo.jpg');
    writeFileSync(progGeoPath, geoBetweenScans(prog));
    await page.goto(`${origin}/#/${String(mProg).padStart(2, '0')}`);
    await page.waitForFunction((x: string) => { const st = document.querySelector<HTMLElement>('[data-testid=stage]'); return !!st && st.dataset.state === 'idle' && st.dataset.month === String(Number(x)); }, `${String(mProg).padStart(2, '0')}`);
    await page.waitForSelector('[data-testid=import-input]', { state: 'attached' });
    await page.setInputFiles('[data-testid=import-input]', progGeoPath);
    await page.waitForSelector('[data-testid=import-panel][data-state=confirm]');
    await page.click('[data-testid=import-confirm]');
    await page.waitForSelector('[data-testid=import-panel][data-state=done]');
    const pg: { same: boolean; pxEqual: boolean; n: number; clean: boolean } = await page.evaluate(async ({ geo, ref, month }: { geo: string; ref: string; month: number }) => {
      const dec = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
      const all = await new Promise<Array<{ origin: string; month: number; blob: Blob }>>((r) => { const q = db.transaction('media').objectStore('media').getAll(); q.onsuccess = () => r(q.result); });
      db.close();
      const rec = all.find((x) => x.origin === 'client' && x.month === month)!;
      const stored = new Uint8Array(await rec.blob.arrayBuffer());
      const r0 = dec(ref);
      const pixels = async (b: Blob) => {
        const bm = await createImageBitmap(b);
        const c = new OffscreenCanvas(bm.width, bm.height);
        const g = c.getContext('2d')!;
        g.drawImage(bm, 0, 0);
        return g.getImageData(0, 0, bm.width, bm.height).data;
      };
      const a = await pixels(new Blob([dec(geo)]));
      const b = await pixels(rec.blob);
      const txt = new TextDecoder('latin1').decode(stored);
      return { same: stored.length === r0.length && stored.every((v, i) => v === r0[i]), pxEqual: a.length === b.length && a.every((v, i) => v === b[i]), n: a.length / 4, clean: !txt.includes('48.858370') && !txt.includes('SN-CAM-0042-XYZ') };
    }, { geo: geoBetweenScans(prog).toString('base64'), ref: prog.toString('base64'), month: mProg });
    check('V1b JPEG progressif : APP1 GPS + COM entre scans retirés (GPS et n° de série absents)', pg.clean);
    check('V1b JPEG progressif : octets stockés = progressif d’origine', pg.same);
    check('V1b JPEG progressif : pixels décodés identiques avant/après', pg.pxEqual, `${pg.n} pixels comparés`);

    // ---- V1a : 2e JPEG géolocalisé collé (sans MPF) : refusé AVANT le bouton Importer ----
    const appendedPath = join(SCRATCH, 'deux-jpeg.jpg');
    writeFileSync(appendedPath, makeJpeg({ appendGeoJpeg: true }).file);
    await page.goto(`${origin}/#/${String(free3[free3.length - 1]).padStart(2, '0')}`);
    await page.waitForFunction((x: string) => { const st = document.querySelector<HTMLElement>('[data-testid=stage]'); return !!st && st.dataset.state === 'idle' && st.dataset.month === String(Number(x)); }, `${String(free3[free3.length - 1]).padStart(2, '0')}`);
    await page.waitForSelector('[data-testid=import-input]', { state: 'attached' });
    await page.setInputFiles('[data-testid=import-input]', appendedPath);
    await page.waitForSelector('[data-testid=import-panel][data-state=refused]');
    const refA = await page.textContent('[data-testid=import-panel]');
    check('V1a JPEG + 2e JPEG géolocalisé : refusé avant l’annonce, message clair', /seconde image/.test(refA ?? '') && /Aucun média n'a été modifié\.$/.test(refA ?? ''), refA ?? '');

    // ---- Quota insuffisant (estimate() simulé faible) ----
    const snap = async () =>
      page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
        const all = await new Promise<Array<{ id: string; month: number; order: number; cover: boolean; size: number; blob: Blob }>>((r) => { const q = db.transaction('media').objectStore('media').getAll(); q.onsuccess = () => r(q.result); });
        db.close();
        return all.map((x) => `${x.id}|${x.month}|${x.order}|${x.cover}|${x.size}|${x.blob.size}`).sort().join('\n');
      });
    const before = await snap();
    await page.evaluate(() => ((window as unknown as { __fakeEstimate: StorageEstimate }).__fakeEstimate = { usage: 5e9, quota: 5e9 + 20e6 }));
    const [mQuota] = free3.filter((m) => m !== mBig && m !== mJpeg && m !== mProg).concat(free3);
    await page.goto(`${origin}/#/${String(mQuota).padStart(2, '0')}`);
    await page.waitForFunction((x: string) => { const st = document.querySelector<HTMLElement>('[data-testid=stage]'); return !!st && st.dataset.state === 'idle' && st.dataset.month === String(Number(x)); }, `${String(mQuota).padStart(2, '0')}`);
    await page.waitForSelector('[data-testid=import-input]', { state: 'attached' });
    await page.setInputFiles('[data-testid=import-input]', jpegPath);
    await page.waitForSelector('[data-testid=import-panel][data-state=refused]');
    const refusal = await page.textContent('[data-testid=import-panel]');
    check('#7 import refusé proprement (quota simulé faible), message clair', /réserve de sécurité de 64 Mo/.test(refusal ?? '') && /Aucun média n'a été modifié/.test(refusal ?? ''), refusal ?? '');
    const after = await snap();
    check('#7 base strictement inchangée après refus', before === after, `${after.split('\n').length} enregistrements`);
    const again: { hashes: string[] } | null = await sliceHashes();
    check('#7 vidéo de 500 Mo toujours intacte après refus', !!again && again.hashes.every((x, i) => x === expectedSlices[i]));

    check('#1 aucune requête sortante (hors 127.0.0.1)', outbound.length === 0, outbound.join(' '));
    server.close();
  } finally {
    await ctx.close();
    rmSync(SCRATCH, { recursive: true, force: true });
    console.log(`Nettoyage : ${SCRATCH} supprimé (${existsSync(SCRATCH) ? 'ÉCHEC' : 'ok'}).`);
  }
}

main()
  .then(() => {
    console.log(failures ? `${failures} contrôle(s) en échec` : 'Tous les contrôles e2e passent');
    process.exit(failures ? 1 : 0);
  })
  .catch((e) => {
    rmSync(SCRATCH, { recursive: true, force: true });
    console.error(e);
    process.exit(1);
  });
