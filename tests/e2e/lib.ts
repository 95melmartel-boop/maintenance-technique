/** Utilitaires partagés des tests e2e de la tranche 6 (copie de import.e2e.ts : MP4 géolocalisé de 500 Mo, serveur statique, instrumentation). */
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, existsSync, openSync, statSync, writeSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { mp4Header } from '../fixtures/geo.ts';

export const PAYLOAD = 500_000_000;
export const SLICE = 16 * 1024 * 1024;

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
export function writeBigMp4(path: string): { size: number; expectedSlices: string[] } {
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
export const served: Array<{ url: string; cacheControl: string; pragma: string }> = [];
export function serve(dir: string): Promise<{ server: Server; port: number }> {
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
export const INIT = () => {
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

