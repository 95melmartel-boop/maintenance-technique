import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { checkPhrase, MIN_PHRASE, normalizePhrase } from '../src/share/crypto.ts';
import { hasValidShareHeader } from '../src/share/incoming.ts';

const header = (over: Partial<{ v: number; log2: number; it: number }> = {}) => {
  const h = new Uint8Array(30);
  h[0] = over.v ?? 1;
  h[1] = over.log2 ?? 22;
  new DataView(h.buffer).setUint32(2, over.it ?? 600_000);
  return h;
};

describe('tranche 6 — mineurs', () => {
  it('phrase : 20 caractères minimum, comparée après la même normalisation que la clé', () => {
    expect(MIN_PHRASE).toBe(20);
    expect(checkPhrase('trop court')).toMatch(/20 caractères/);
    expect(checkPhrase('notre phrase du couple 2027')).toBeNull();
    // NFKC + fusion des espaces : « é » décomposé = « é » composé ; espaces multiples/insécables fusionnés
    expect(normalizePhrase('cafe\u0301   du  matin')).toBe(normalizePhrase('café du\u00a0matin'));
  });

  it('en-tête valide : version 1, bloc 2^12..2^24, itérations bornées', () => {
    expect(hasValidShareHeader(header(), 100)).toBe(true);
    expect(hasValidShareHeader(header({ v: 2 }), 100)).toBe(false);
    expect(hasValidShareHeader(header({ log2: 11 }), 100)).toBe(false);
    expect(hasValidShareHeader(header({ log2: 25 }), 100)).toBe(false);
    expect(hasValidShareHeader(header({ it: 1000 }), 100)).toBe(false);
    expect(hasValidShareHeader(header({ it: 99_000_000 }), 100)).toBe(false);
    expect(hasValidShareHeader(header(), 20)).toBe(false);
  });

  it('service worker : garde un fichier à en-tête valide, refuse tout autre fichier', async () => {
    const src = readFileSync(join(import.meta.dirname, '..', 'src/share/sw-share-target.js'), 'utf8');
    let handler: (e: unknown) => void = () => undefined;
    const put: unknown[] = [];
    const run = async (file: Blob) => {
      put.length = 0;
      const ctx = {
        self: { addEventListener: (_: string, f: typeof handler) => (handler = f), registration: { scope: 'https://x/' } },
        caches: { open: async () => ({ put: async (...a: unknown[]) => void put.push(a) }) },
        Response: class { constructor(public body: unknown) {} static redirect = (u: string, s: number) => ({ u, s }) },
        URL,
        Uint8Array,
        DataView,
      };
      runInNewContext(src, ctx);
      let out: Promise<unknown> = Promise.resolve();
      handler({ request: { method: 'POST', url: 'https://x/share-target', formData: async () => ({ get: () => file }) }, respondWith: (p: Promise<unknown>) => (out = p) });
      await out;
      return put.length;
    };
    const good = new Blob([header(), new Uint8Array(40)]);
    expect(await run(good)).toBe(1);
    expect(await run(new Blob([new Uint8Array(200).fill(7)]))).toBe(0);
    expect(await run(new Blob([header({ it: 5 }), new Uint8Array(40)]))).toBe(0);
    expect(await run(new Blob([new TextEncoder().encode('<html>')]))).toBe(0);
  });
});
