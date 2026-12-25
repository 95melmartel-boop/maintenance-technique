import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { MediaStore, type NewMedia } from '../src/media/db.ts';
import { MonthFullError } from '../src/media/errors.ts';
import { importClientFile, prepareClientImport } from '../src/media/import.ts';
import { addMode, clampIndex, counterText, coverIndex, indexFromScroll, moved, slotLabel, startIndex } from '../src/reel/logic.ts';
import { assessPlayback, fallbackMessage, MIN_FRAMES } from '../src/reel/quality.ts';
import { makePng } from './fixtures/geo.ts';
import { readFileSync } from 'node:fs';

const open = () => MediaStore.open({ factory: new IDBFactory() });
const photo = (t: string): NewMedia => ({ origin: 'client', kind: 'photo', mime: 'image/png', blob: new Blob([t]) });
const roomy = async () => ({ usage: 0, quota: 100e9 });
const png = () => new Blob([new Uint8Array(makePng().file)]);

describe('plafond et bouton Ajouter / Remplacer', () => {
  it('Ajouter tant que < 3, Remplacer à 3/3', () => {
    expect(addMode(0).mode).toBe('add');
    expect(addMode(2).label).toBe('Ajouter');
    expect(addMode(3)).toEqual({ mode: 'replace', label: 'Remplacer' });
  });
  it('la couche de données refuse un 4e média (jamais silencieux)', async () => {
    const s = await open();
    for (const x of 'abc') await s.add(1, photo(x));
    await expect(s.add(1, photo('d'))).rejects.toBeInstanceOf(MonthFullError);
  });
});

describe('remplacement', () => {
  it('prepare : mois plein sans replaceId refusé ; avec replaceId annonce lequel sera effacé', async () => {
    const s = await open();
    for (let i = 0; i < 3; i++) await importClientFile(s, png(), 1, { estimate: roomy, decode: null });
    await expect(prepareClientImport(s, png(), 1, { estimate: roomy, decode: null })).rejects.toBeInstanceOf(MonthFullError);
    const mid = (await s.listMonth(1))[1];
    const p = await prepareClientImport(s, png(), 1, { estimate: roomy, decode: null, replaceId: mid.id });
    expect(p.plan.ok).toBe(true);
    expect(p.plan.message).toContain('remplacera le média 2 / 3');
  });
  it('remplacer écrase le bon média, garde position et couverture, 3 médias restent', async () => {
    const s = await open();
    for (let i = 0; i < 3; i++) await importClientFile(s, png(), 4, { estimate: roomy, decode: null });
    const before = await s.listMonth(4);
    await s.setCover(before[1].id);
    const rec = await importClientFile(s, png(), 4, { estimate: roomy, decode: null, replaceId: before[1].id });
    const after = await s.listMonth(4);
    expect(after).toHaveLength(3);
    expect(after.map((r) => r.id)).toEqual([before[0].id, rec.id, before[2].id]);
    expect(after.map((r) => r.cover)).toEqual([false, true, false]);
  });
  it('replaceId inconnu : refusé, base intacte', async () => {
    const s = await open();
    await s.add(2, photo('x'));
    await expect(prepareClientImport(s, png(), 2, { estimate: roomy, decode: null, replaceId: 'nope' })).rejects.toThrow();
    expect(await s.listMonth(2)).toHaveLength(1);
  });
});

describe('couverture, ordre, retrait', () => {
  it('couverture par défaut = premier ; setCover ; retrait de la couverture → premier', async () => {
    const s = await open();
    const a = await s.add(1, photo('a'));
    const b = await s.add(1, photo('b'));
    const c = await s.add(1, photo('c'));
    expect(coverIndex(await s.listMonth(1))).toBe(0);
    await s.setCover(c.id);
    expect((await s.listMonth(1)).map((r) => r.cover)).toEqual([false, false, true]);
    await s.remove(c.id);
    const l = await s.listMonth(1);
    expect(l.map((r) => r.id)).toEqual([a.id, b.id]);
    expect(l.map((r) => r.cover)).toEqual([true, false]);
  });
  it('move échange avec le voisin, sans effet aux extrémités, couverture suit le média', async () => {
    const s = await open();
    const a = await s.add(1, photo('a'));
    const b = await s.add(1, photo('b'));
    const c = await s.add(1, photo('c'));
    await s.move(a.id, -1);
    expect((await s.listMonth(1)).map((r) => r.id)).toEqual([a.id, b.id, c.id]);
    await s.move(a.id, 1);
    expect((await s.listMonth(1)).map((r) => [r.id, r.order, r.cover])).toEqual([[b.id, 0, false], [a.id, 1, true], [c.id, 2, false]]);
    await s.move(c.id, 1);
    expect((await s.listMonth(1)).map((r) => r.id)).toEqual([b.id, a.id, c.id]);
  });
  it('moved() pur = même résultat', () => {
    const items = [{ id: 'a', order: 0, cover: true }, { id: 'b', order: 1, cover: false }, { id: 'c', order: 2, cover: false }];
    expect(moved(items, 'b', -1).map((r) => r.id)).toEqual(['b', 'a', 'c']);
    expect(moved(items, 'c', 1).map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(moved(items, 'zz', 1)).toHaveLength(3);
  });
});

describe('compteur et défilement', () => {
  it('compteur « 2 / 3 », borné', () => {
    expect(counterText(1, 3)).toBe('2 / 3');
    expect(counterText(9, 3)).toBe('3 / 3');
    expect(counterText(0, 0)).toBe('');
    expect(clampIndex(-4, 3)).toBe(0);
  });
  it('index depuis le défilement et média de départ', () => {
    expect(indexFromScroll(0, 400, 3)).toBe(0);
    expect(indexFromScroll(405, 400, 3)).toBe(1);
    expect(indexFromScroll(5000, 400, 3)).toBe(2);
    const items = [{ id: 'a', order: 0, cover: false }, { id: 'b', order: 1, cover: true }];
    expect(startIndex(items)).toBe(1);
    expect(startIndex(items, 'a')).toBe(0);
    expect(startIndex(items, 'zz')).toBe(1);
    expect(slotLabel(1, 3, true)).toBe('2 / 3 · couverture');
  });
});

describe('poster des vidéos client (compté dans le budget et l’annonce)', () => {
  const mp4 = () => new Blob([readFileSync(new URL('./fixtures/telephone-faststart.mp4', import.meta.url))]);
  it('poster stocké à part, size = vidéo + poster, annonce le mentionne', async () => {
    const s = await open();
    const poster = new Blob([new Uint8Array(1234)], { type: 'image/jpeg' });
    const p = await prepareClientImport(s, mp4(), 6, { estimate: roomy, poster: async () => poster });
    expect(p.poster).toBe(poster);
    expect(p.plan.message).toContain('image d’aperçu');
    const rec = await importClientFile(s, mp4(), 6, { estimate: roomy, poster: async () => poster });
    expect(rec.poster?.size).toBe(1234);
    expect(rec.size).toBe(rec.blob.size + 1234);
  });
  it('vidéo indécodable : refusée avant l’annonce, base intacte', async () => {
    const s = await open();
    await expect(prepareClientImport(s, mp4(), 6, { estimate: roomy, poster: async () => { throw new Error('x'); } })).rejects.toThrow(/ne parvient pas à lire/);
    expect(await s.listMonth(6)).toHaveLength(0);
  });
});

describe('repli qualité (seulement si l’appareil ne suit pas)', () => {
  it('pas de jugement avant MIN_FRAMES, saccade > 10 %', () => {
    expect(assessPlayback(null)).toBe('wait');
    expect(assessPlayback({ totalVideoFrames: MIN_FRAMES - 1, droppedVideoFrames: 80 })).toBe('wait');
    expect(assessPlayback({ totalVideoFrames: 200, droppedVideoFrames: 5 })).toBe('ok');
    expect(assessPlayback({ totalVideoFrames: 200, droppedVideoFrames: 40 })).toBe('stutter');
  });
  it('message en clair, rien d’effacé', () => {
    expect(fallbackMessage('stutter')).toMatch(/image fixe.*intacte/);
    expect(fallbackMessage('decode')).toMatch(/n’arrive pas à lire/);
  });
});
