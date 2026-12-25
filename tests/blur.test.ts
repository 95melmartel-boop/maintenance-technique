import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { MediaStore, type BlurRecord, type NewMedia } from '../src/media/db.ts';
import { blend, contrast, luminance, worstContrast } from '../src/ui/wcag.ts';
import { classify, swipeStep } from '../src/ui/gestures.ts';

const open = () => MediaStore.open({ factory: new IDBFactory() });
const photo = (t: string): NewMedia => ({ origin: 'client', kind: 'photo', mime: 'image/png', blob: new Blob([t]) });
const blurOf = (month: number, srcId: string, aspect = 0.69): BlurRecord => ({ month, srcId, aspect, blob: new Blob(['flou']), mime: 'image/webp' });

describe('fond flouté dérivé : stockage et invalidation', () => {
  it('stocké puis relu pour la même couverture et le même cadrage', async () => {
    const s = await open();
    const a = await s.add(3, photo('a'));
    await s.putBlur(blurOf(3, a.id));
    expect((await s.getBlur(3, a.id, 0.69))?.srcId).toBe(a.id);
    expect((await s.getBlur(3, a.id, 0.695))?.srcId).toBe(a.id); // tolérance 2 %
  });
  it('cadrage différent (> 2 %) ou autre source : périmé', async () => {
    const s = await open();
    const a = await s.add(3, photo('a'));
    await s.putBlur(blurOf(3, a.id));
    expect(await s.getBlur(3, a.id, 0.8)).toBeUndefined();
    expect(await s.getBlur(3, 'autre', 0.69)).toBeUndefined();
  });
  it('setCover invalide le flou du mois', async () => {
    const s = await open();
    const a = await s.add(3, photo('a'));
    const b = await s.add(3, photo('b'));
    await s.putBlur(blurOf(3, a.id));
    await s.setCover(b.id);
    expect(await s.blurMonths()).toEqual([]);
    expect(await s.getBlur(3, a.id, 0.69)).toBeUndefined();
  });
  it('replace invalide le flou (nouvelle couverture)', async () => {
    const s = await open();
    const a = await s.add(4, photo('a'));
    await s.putBlur(blurOf(4, a.id));
    await s.replace(a.id, photo('z'));
    expect(await s.blurMonths()).toEqual([]);
  });
  it('remove invalide le flou', async () => {
    const s = await open();
    const a = await s.add(5, photo('a'));
    await s.add(5, photo('b'));
    await s.putBlur(blurOf(5, a.id));
    await s.remove(a.id);
    expect(await s.blurMonths()).toEqual([]);
  });
  it('ajouter un média à un mois non vide ne touche pas au flou ; dans un mois vide, si', async () => {
    const s = await open();
    const a = await s.add(6, photo('a'));
    await s.putBlur(blurOf(6, a.id));
    await s.add(6, photo('b'));
    expect(await s.blurMonths()).toEqual([6]);
  });
  it('move ne change pas la couverture : flou conservé', async () => {
    const s = await open();
    const a = await s.add(7, photo('a'));
    const b = await s.add(7, photo('b'));
    await s.putBlur(blurOf(7, a.id));
    await s.move(b.id, -1);
    expect(await s.blurMonths()).toEqual([7]);
  });
  it('un flou calculé sur une ancienne couverture n’est pas écrit', async () => {
    const s = await open();
    const a = await s.add(8, photo('a'));
    const b = await s.add(8, photo('b'));
    await s.setCover(b.id);
    await s.putBlur(blurOf(8, a.id));
    expect(await s.blurMonths()).toEqual([]);
  });
});

describe('contraste WCAG', () => {
  it('valeurs de référence', () => {
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(contrast([119, 119, 119], [255, 255, 255])).toBeCloseTo(4.48, 1);
    expect(luminance([255, 255, 255])).toBeCloseTo(1, 5);
  });
  it('texte semi-transparent : couleur effective', () => {
    expect(blend([255, 255, 255], 0.5, [0, 0, 0]).map(Math.round)).toEqual([128, 128, 128]);
  });
  it('pire pixel d’un fond : un pixel clair dans un fond sombre fait échouer', () => {
    const dark = [10, 5, 7, 255];
    const px = (n: number) => Array.from({ length: n }).flatMap(() => dark);
    const white = [255, 255, 255, 255];
    expect(worstContrast([244, 237, 228], 1, px(100))).toBeGreaterThan(4.5);
    expect(worstContrast([244, 237, 228], 1, [...px(10), ...white], 0)).toBeLessThan(1.3);
  });
});

describe('geste vertical vs horizontal', () => {
  it('classification', () => {
    expect(classify(3, 4)).toBe('pending');
    expect(classify(5, -40)).toBe('vertical');
    expect(classify(60, 20)).toBe('horizontal');
    expect(classify(40, -45)).toBe('horizontal'); // diagonale : on laisse la roulette
  });
  it('pas de mois suivant/précédent', () => {
    expect(swipeStep(-80, 300)).toBe(1);
    expect(swipeStep(80, 300)).toBe(-1);
    expect(swipeStep(-20, 300)).toBe(0);
    expect(swipeStep(-30, 40)).toBe(1); // flick rapide
  });
});
