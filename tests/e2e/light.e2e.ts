/**
 * E2E (Chromium headless) : contraste WCAG ≥ 4,5:1 avec des couvertures TRÈS CLAIRES (spec #11) + bornes du message d'ouverture.
 *   npx tsx tests/e2e/light.e2e.ts
 * Les couvertures claires sont générées dans un dossier TEMPORAIRE (CB_ASSETS_DIR), jamais dans assets/.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { decodePng } from '../fixtures/pngdecode.ts';
import { worstContrast, type RGB } from '../../src/ui/wcag.ts';
import { Canvas } from '../../scripts/lib/png.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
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
const INIT = () => { (globalThis as unknown as { __name: (f: unknown) => unknown }).__name = (f: unknown) => f; };
const idle = (page: Page, m: number) =>
  page.waitForFunction((x: number) => { const s = document.querySelector<HTMLElement>('[data-testid=stage]'); return !!s && s.dataset.state === 'idle' && s.dataset.month === String(x); }, m, { timeout: 15_000 });

/** Couverture très claire : blanc pur, blanc cassé, pastel, rayures claires. */
function lightCover(kind: number, seed: number, uid: number): Buffer {
  const W = 480, H = 640;
  const c = new Canvas(W, H);
  const pastels: RGB[] = [[255, 230, 238], [230, 245, 255], [255, 250, 215], [232, 255, 236]];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let rgb: RGB;
      if (kind === 0) rgb = [255, 255, 255];
      else if (kind === 1) rgb = [250, 247, 240];
      else if (kind === 2) rgb = pastels[seed % 4];
      else rgb = Math.floor(x / 12) % 2 ? [255, 255, 255] : [236, 232, 226];
      c.set(x, y, rgb[0], rgb[1], rgb[2]);
    }
  c.set(0, 0, 255 - (uid % 5), 255 - Math.floor(uid / 5), 255); // octets uniques par fichier (étanchéité : pas deux médias identiques)
  return c.toPng();
}

async function measureContrast(page: Page): Promise<{ worst: number; at: string; n: number; outN: number }> {
  type Item = { x: number; y: number; w: number; h: number; rgb: number[]; alpha: number; text: string; out: boolean };
  const items: Item[] = await page.evaluate(() => {
    const norm = (css: string) => { const c = document.createElement('canvas'); c.width = c.height = 1; const g = c.getContext('2d')!; g.fillStyle = css; g.fillRect(0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data; return { rgb: [d[0], d[1], d[2]], alpha: d[3] / 255 }; };
    const out: Array<Item> = [] as never;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('.stage .month .lower__page :is(td, th, h2, .legend)'))) {
      const tn = Array.from(el.childNodes).find((n) => n.nodeType === 3 && n.textContent!.trim());
      if (!tn) continue;
      const r = document.createRange();
      r.selectNodeContents(tn);
      const b = r.getBoundingClientRect();
      out.push({ x: b.x, y: b.y, w: b.width, h: b.height, ...norm(getComputedStyle(el).color), text: el.textContent!.trim(), out: el.classList.contains('out') });
    }
    return out;
  });
  const handle = await page.addStyleTag({ content: '.lower__page * { color: transparent !important; }' });
  await page.waitForTimeout(60);
  const png = decodePng(await page.screenshot());
  await handle.evaluate((e: Element) => e.remove());
  const k = png.width / (await page.evaluate(() => innerWidth));
  let worst = Infinity, at = '', outN = 0;
  for (const it of items) {
    const x0 = Math.max(0, Math.floor(it.x * k)), x1 = Math.min(png.width, Math.ceil((it.x + it.w) * k));
    const y0 = Math.max(0, Math.floor(it.y * k)), y1 = Math.min(png.height, Math.ceil((it.y + it.h) * k));
    const px: number[] = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.push(png.data[(y * png.width + x) * 4], png.data[(y * png.width + x) * 4 + 1], png.data[(y * png.width + x) * 4 + 2], 255);
    if (it.out) outN++;
    const c = worstContrast(it.rgb as unknown as RGB, it.alpha, px, 0.01);
    if (c < worst) { worst = c; at = `« ${it.text} »${it.out ? ' (hors mois)' : ''} ${c.toFixed(2)}:1`; }
  }
  return { worst, at, n: items.length, outN };
}

async function main() {
  const tmp = mkdtempSync(join(tmpdir(), 'cb-light-'));
  try {
    // Couple « demo » factice dont toutes les images sont remplacées par des couvertures claires.
    const assets = join(tmp, 'assets');
    cpSync(join(ROOT, 'assets', 'demo'), join(assets, 'demo'), { recursive: true });
    const manifest = JSON.parse(readFileSync(join(assets, 'demo', 'manifest.json'), 'utf8'));
    let uid = 0;
    for (const [pi, person] of (['madame', 'monsieur'] as const).entries())
      for (const m of manifest[person].months) for (const [i, md] of m.media.entries()) writeFileSync(join(assets, 'demo', person, md.file), lightCover((m.month + pi * 2 + i) % 4, m.month, ++uid));
    const outDirs: Record<string, string> = {};
    for (const ed of ['madame', 'monsieur']) {
      const b = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/build.ts'), '--couple=demo', `--edition=${ed}`], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CB_TEST: '1', CB_ASSETS_DIR: assets, CB_BUILD_DIR: join(tmp, `build-${ed}`) } });
      if (b.status !== 0) throw new Error(`build ${ed} : ${b.stdout}${b.stderr}`);
      outDirs[ed] = join(tmp, `build-${ed}`, `demo-${ed}`);
    }
    const browser = await chromium.launch();
    let worstAll = Infinity, worstAt = '';
    for (const ed of ['madame', 'monsieur'] as const) {
      const { server, port } = await serve(outDirs[ed]);
      const ctx = await browser.newContext({ viewport: { width: 407, height: 885 }, deviceScaleFactor: 3, serviceWorkers: 'block' });
      await ctx.addInitScript(INIT);
      const page = await ctx.newPage();
      page.on('pageerror', (e: Error) => { failures++; console.log('pageerror:', e.message); });
      try {
        await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('html[data-opening="playing"]', { timeout: 60_000 });
        await page.mouse.click(200, 400);
        await page.waitForSelector('html[data-opening="done"]');
        let outN = 0, total = 0;
        for (let m = 1; m <= 12; m++) {
          await page.evaluate((mm: number) => (location.hash = `#/${String(mm).padStart(2, '0')}`), m);
          await idle(page, m);
          await page.waitForTimeout(80);
          const r = await measureContrast(page);
          total += r.n; outN += r.outN;
          if (r.worst < worstAll) { worstAll = r.worst; worstAt = `${ed} mois ${m} ${r.at}`; }
        }
        check(`couvertures très claires (${ed}) : textes mesurés, dont jours hors-mois`, total > 300 && outN > 0, `${total} textes, ${outN} hors-mois`);
      } finally { await ctx.close(); server.close(); }
    }
    check('contraste WCAG ≥ 4,5:1 sur 12 mois avec couvertures très claires (blanc, blanc cassé, pastel, rayures)', worstAll >= 4.5, `pire : ${worstAt}`);
    console.log(`PIRE_CONTRASTE_CLAIR ${worstAll.toFixed(2)}`);
    await browser.close();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log(failures ? `\n${failures} ÉCHEC(S)` : '\nTous les contrôles e2e (couvertures claires) passent');
  process.exit(failures ? 1 : 0);
}
void main();
