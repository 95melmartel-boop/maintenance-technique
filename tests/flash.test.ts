import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { MediaStore } from '../src/media/db.ts';
import { destroyFlash, loadFlash, buildFlashFile, MAX_FLASH_BYTES } from '../src/flash/store.ts';
import { receiveFile } from '../src/share/channel.ts';
import { makeBaseKey } from '../src/share/crypto.ts';
import { DIM_MIN, veilOpacity } from '../src/ui/dim.ts';
import { makeJpeg } from './fixtures/geo.ts';

const roomy = async () => ({ usage: 0, quota: 100e9 });
const small = { blockLog2: 12 } as const;

describe('luminosité à l’ouverture', () => {
  it('le voile est au plus sombre au minimum, et disparaît à 100 %', () => {
    expect(veilOpacity(DIM_MIN)).toBe(0.8);
    expect(veilOpacity(1)).toBe(0);
    expect(veilOpacity(0)).toBe(0.8); // jamais plus sombre que le minimum
    expect(veilOpacity(5)).toBe(0);
  });
});

describe('photo éphémère', () => {
  it('reçue une fois, vue une fois : après destruction, le même fichier est refusé', async () => {
    const base = await makeBaseKey('notre phrase du couple 2027');
    const store = await MediaStore.open({ factory: new IDBFactory() });
    const file = await buildFlashFile(new Blob([new Uint8Array(makeJpeg().file)], { type: 'image/jpeg' }), 'madame', base, Date.now(), small);
    const deps = { store, base, edition: 'monsieur' as const, estimate: roomy, decode: null };
    expect(await loadFlash(store)).toBeNull();
    const msg = await (await receiveFile(file, deps)).commit();
    expect(msg).toMatch(/Photo éphémère reçue/);
    const rec = await loadFlash(store);
    expect(rec?.from).toBe('madame');
    expect(rec?.blob.size).toBeGreaterThan(0);
    // même fichier avant ouverture : refusé (déjà en attente)
    await expect((await receiveFile(file, deps)).commit()).rejects.toThrow(/attend déjà/);
    await destroyFlash(store, rec!.id);
    expect(await loadFlash(store)).toBeNull();
    // après destruction : plus jamais
    await expect(receiveFile(file, deps)).rejects.toThrow(/déjà été vue/);
  });

  it('refuse sa propre édition et les photos trop lourdes', async () => {
    const base = await makeBaseKey('notre phrase du couple 2027');
    const store = await MediaStore.open({ factory: new IDBFactory() });
    const file = await buildFlashFile(new Blob([new Uint8Array(makeJpeg().file)], { type: 'image/jpeg' }), 'madame', base, Date.now(), small);
    await expect(receiveFile(file, { store, base, edition: 'madame', estimate: roomy, decode: null })).rejects.toThrow(/propre téléphone/);
    await expect(buildFlashFile(new Blob([new Uint8Array(MAX_FLASH_BYTES + 1)]), 'madame', base, Date.now(), small)).rejects.toThrow(/trop lourde/);
  });
});
