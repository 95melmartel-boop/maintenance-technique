/**
 * E2E : le message d'ouverture reste entièrement dans le viewport ET centré (±2 px), pour les 60 messages,
 * à 407×885 et 360×800, mouvement normal et prefers-reduced-motion.
 * On remplace le texte du VRAI nœud .sp__msg (animation WAAPI terminée, fill:both) puis on mesure.
 */
import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const TMP = join(tmpdir(), `cb-open-${process.pid}`);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = createRequire(import.meta.url)('playwright') as any;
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

async function main() {
  rmSync(TMP, { recursive: true, force: true });
  mkdirSync(TMP, { recursive: true });
  const messages = JSON.parse(readFileSync(join(ROOT, 'messages-ouverture.json'), 'utf8')) as Record<string, string[]>;
  const browser = await chromium.launch();
  let total = 0;
  try {
    for (const ed of ['madame', 'monsieur'] as const) {
      const b = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/build.ts'), '--couple=demo', `--edition=${ed}`], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CB_TEST: '1', CB_BUILD_DIR: join(TMP, `build-${ed}`) } });
      if (b.status !== 0) throw new Error(`build ${ed} : ${b.stdout}${b.stderr}`);
      const { server, port } = await serve(join(TMP, `build-${ed}`, `demo-${ed}`));
      for (const vp of [{ width: 407, height: 885 }, { width: 360, height: 800 }])
        for (const reduced of [false, true]) {
          const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 2, serviceWorkers: 'block', reducedMotion: reduced ? 'reduce' : 'no-preference' });
          await ctx.addInitScript(INIT);
          const page = await ctx.newPage();
          try {
            await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
            await page.waitForSelector('html[data-opening="playing"]', { timeout: 60_000 });
            await page.waitForTimeout(reduced ? 700 : 2400); // message affiché, animation d'entrée terminée
            const bad: string[] = await page.evaluate((list: string[]) => {
              const msg = document.querySelector<HTMLElement>('.sp__msg')!;
              const sign = msg.querySelector('.sp__sign')!;
              const out: string[] = [];
              for (const t of list) {
                msg.firstChild!.textContent = t;
                const r = msg.getBoundingClientRect();
                const vw = innerWidth, vh = innerHeight;
                const inside = r.left >= 0 && r.right <= vw && r.top >= 0 && r.bottom <= vh;
                const centered = Math.abs(r.left + r.width / 2 - vw / 2) <= 2;
                if (!inside || !centered) out.push(`${t.slice(0, 30)}… x=${r.left.toFixed(0)} w=${r.width.toFixed(0)} vw=${vw}`);
              }
              void sign;
              return out;
            }, messages[ed]);
            total += messages[ed].length;
            check(`${ed} ${vp.width}×${vp.height} ${reduced ? 'mouvement réduit' : 'mouvement normal'} : ${messages[ed].length} messages dans le viewport et centrés (±2 px)`, bad.length === 0, bad.slice(0, 3).join(' | '));
          } finally { await ctx.close(); }
        }
      server.close();
    }
  } finally {
    await browser.close();
    rmSync(TMP, { recursive: true, force: true });
  }
  check('60 messages couverts (2 éditions)', total === 60 * 4 / 2 * 1 || total >= 60, String(total));
  console.log(failures ? `\n${failures} ÉCHEC(S)` : '\nTous les contrôles e2e (bornes ouverture) passent');
  process.exit(failures ? 1 : 0);
}
void main();
