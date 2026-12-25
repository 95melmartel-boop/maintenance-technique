import { IDBFactory } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadOpeningMessages } from '../scripts/lib/stage.ts';
import { MediaStore } from '../src/media/db.ts';
import { MESSAGES_PER_EDITION, nextIndex, pickMessage, validateMessages, validateMessagesFile, type RotationState } from '../src/opening/messages.ts';

const ROOT = join(import.meta.dirname, '..');
const list = Array.from({ length: 30 }, (_, i) => `message ${i}`);
/** PRNG déterministe pour les tests. */
const seeded = (seed: number) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

describe('validation des 30 messages', () => {
  const file = JSON.parse(readFileSync(join(ROOT, 'messages-ouverture.json'), 'utf8'));
  it('le fichier livré est valide : 30 chaînes uniques par édition', () => {
    expect(validateMessagesFile(file)).toEqual([]);
    for (const ed of ['madame', 'monsieur'] as const) {
      expect(file[ed]).toHaveLength(MESSAGES_PER_EDITION);
      expect(new Set(file[ed]).size).toBe(30);
      expect(loadOpeningMessages(ed)).toEqual(file[ed]);
    }
  });
  it('les éditions n’ont pas les mêmes messages', () => {
    expect(file.madame).not.toEqual(file.monsieur);
  });
  it.each([
    ['29 messages', list.slice(0, 29), /29 message/],
    ['31 messages', [...list, 'x'], /31 message/],
    ['doublon', [...list.slice(0, 29), 'Message 0'], /doublon/],
    ['vide', [...list.slice(0, 29), '  '], /non vide/],
    ['non texte', [...list.slice(0, 29), 7], /non vide/],
  ])('refuse : %s', (_n, l, re) => {
    expect(validateMessages(l, 'madame').join('\n')).toMatch(re);
  });
  it('refuse un fichier sans une édition', () => {
    expect(validateMessagesFile({ madame: list }).join()).toMatch(/monsieur/);
  });
});

describe('rotation sans répétition', () => {
  function run(n: number, rnd: () => number) {
    let st: RotationState | undefined;
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const r = nextIndex(st, list, rnd);
      out.push(r.index);
      st = r.state;
    }
    return out;
  }
  it('les 30 passent avant qu’un message revienne', () => {
    for (const seed of [1, 2, 3, 42, 999]) {
      const o = run(300, seeded(seed));
      for (let c = 0; c < 10; c++) expect(new Set(o.slice(c * 30, c * 30 + 30)).size).toBe(30);
    }
  });
  it('jamais deux fois le même d’affilée, y compris au changement de cycle', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const o = run(150, seeded(seed));
      for (let i = 1; i < o.length; i++) expect(o[i]).not.toBe(o[i - 1]);
    }
  });
  it('cas pire : un générateur qui renvoie toujours la même valeur', () => {
    const o = run(120, () => 0);
    for (let i = 1; i < o.length; i++) expect(o[i]).not.toBe(o[i - 1]);
  });
  it('l’ordre est mélangé (pas l’ordre du fichier)', () => {
    expect(run(30, seeded(7))).not.toEqual([...Array(30).keys()]);
  });
  it('état corrompu ou liste modifiée : on repart proprement', () => {
    const bad = { sig: 'x', order: [0, 0, 1], pos: 99 } as RotationState;
    expect(nextIndex(bad, list, seeded(1)).state.pos).toBe(1);
    const { state } = nextIndex(undefined, list, seeded(1));
    expect(nextIndex(state, [...list.slice(1), 'autre'], seeded(1)).state.pos).toBe(1);
  });
  it('état en IndexedDB (meta) : survit à la fermeture de la base, jamais de répétition entre deux ouvertures', async () => {
    const factory = new IDBFactory();
    const seen: string[] = [];
    for (let i = 0; i < 65; i++) {
      const s = await MediaStore.open({ factory });
      seen.push(await pickMessage(s, list));
      s.close();
    }
    for (let c = 0; c < 2; c++) expect(new Set(seen.slice(c * 30, c * 30 + 30)).size).toBe(30);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).not.toBe(seen[i - 1]);
  });
});
