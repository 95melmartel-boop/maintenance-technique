import { IDBFactory } from 'fake-indexeddb';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BLOB_STORES, MediaStore, PLAIN_STORES } from '../src/media/db.ts';
import { pickOpeningMessage } from '../src/opening/messages.ts';
import { buildAlbumFile, buildMessageFile, receiveFile, registerType, shareFileName, nextShareName, receiveErrorMessage } from '../src/share/channel.ts';
import { BLOCK, checkPhrase, decryptPayload, encryptPayload, HEADER_LEN, makeBaseKey, paddedLength, TAG } from '../src/share/crypto.ts';
import { packEnvelope, unpackEnvelope, validateMeta } from '../src/share/envelope.ts';
import { ShareError } from '../src/share/errors.ts';
import { nextDue, parseWhen, recipientOf, validateText, type InboxMessage } from '../src/share/messages.ts';
import { GPS_LAT, GPS_TEXT, makeJpeg, makeMp4, SERIAL } from './fixtures/geo.ts';

const PHRASE = 'notre phrase du couple 2027';
const rnd = (n: number) => {
  const b = Buffer.alloc(n);
  for (let i = 0; i < n; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(n, i + 65536)));
  return b;
};
const blobOf = (b: Uint8Array) => new Blob([new Uint8Array(b)]);
const bytes = async (b: Blob) => Buffer.from(await b.arrayBuffer());
const roomy = async () => ({ usage: 0, quota: 100e9 });
const open = () => MediaStore.open({ factory: new IDBFactory() });
const small = { blockLog2: 12 } as const; // blocs de 4 Kio : tests rapides, mêmes règles

let basePromise: Promise<CryptoKey> | null = null;
const base = () => (basePromise ??= makeBaseKey(PHRASE));
const code = async (p: Promise<unknown>) => ((await p.then(() => null, (e) => e)) as ShareError | null)?.code;

afterEach(() => vi.restoreAllMocks());

describe('chiffrement par blocs', () => {
  it.each([0, 1, 100, 4096 - 9, 4096 - 8, 4096 - 7, 4096 * 3, 4096 * 3 + 5, 70_000])('aller-retour exact (%i octets, blocs de 4 Kio)', async (n) => {
    const data = rnd(n);
    const enc = await encryptPayload(blobOf(data), await base(), small);
    const dec = await decryptPayload(enc, await base());
    expect((await bytes(dec.payload)).equals(data)).toBe(true);
  });

  it('bloc par défaut = 4 Mio ; les blocs chiffrés font exactement 4 Mio + 16 ; dernier bloc rempli', async () => {
    const data = rnd(9 * 1024 * 1024 + 123);
    const enc = await encryptPayload(blobOf(data), await base());
    expect(BLOCK).toBe(4 * 1024 * 1024);
    expect(enc.size).toBe(HEADER_LEN + 3 * (BLOCK + TAG)); // 9 Mio + 123 → 3 blocs pleins (remplissage)
    expect((await bytes((await decryptPayload(enc, await base())).payload)).equals(data)).toBe(true);
  });

  it('taille masquée : un petit contenu donne un fichier de taille arrondie (puissance de 2, ≥ 16 Kio)', async () => {
    const a = await encryptPayload(blobOf(rnd(10)), await base());
    const b = await encryptPayload(blobOf(rnd(9000)), await base());
    expect(a.size).toBe(b.size);
    expect(a.size).toBe(HEADER_LEN + 16384 + TAG);
    expect(paddedLength(BLOCK, BLOCK)).toBe(2 * BLOCK);
    expect(paddedLength(BLOCK - 8, BLOCK)).toBe(BLOCK);
  });

  it('en-tête minimal, rien de reconnaissable en clair, entropie élevée', async () => {
    const jpeg = makeJpeg().file;
    const env = packEnvelope({ v: 1, type: 'album', id: 'abc', modified: 1, from: 'madame', kind: 'photo', mime: 'image/jpeg' }, blobOf(jpeg));
    const f = await bytes(await encryptPayload(env, await base(), small));
    expect(f[0]).toBe(1); // version
    for (const s of ['album', 'photo', 'image/jpeg', 'madame', 'Exif', 'JFIF']) expect(f.includes(Buffer.from(s, 'latin1'))).toBe(false);
    expect(f.includes(Buffer.from([0xff, 0xd8, 0xff]))).toBe(false);
    const counts = new Array(256).fill(0);
    for (const x of f.subarray(HEADER_LEN)) counts[x]++;
    const n = f.length - HEADER_LEN;
    const H = -counts.reduce((s, c) => (c ? s + (c / n) * Math.log2(c / n) : s), 0);
    expect(H).toBeGreaterThan(7.9);
  });

  it('sel, préfixe de nonce et blocs distincts d’un fichier à l’autre (nonce unique)', async () => {
    const data = Buffer.alloc(4096 * 3, 7); // trois blocs identiques en clair
    const a = await bytes(await encryptPayload(blobOf(data), await base(), small));
    const b = await bytes(await encryptPayload(blobOf(data), await base(), small));
    expect(a.subarray(6, 22).equals(b.subarray(6, 22))).toBe(false); // sel
    expect(a.subarray(22, 30).equals(b.subarray(22, 30))).toBe(false); // préfixe de nonce
    const ch = 4096 + TAG;
    const blocks = [0, 1, 2, 3].map((i) => a.subarray(HEADER_LEN + i * ch, HEADER_LEN + (i + 1) * ch).toString('hex'));
    expect(new Set(blocks).size).toBe(4);
  });

  it('mauvaise phrase → refus net', async () => {
    const enc = await encryptPayload(blobOf(rnd(5000)), await base(), small);
    expect(await code(decryptPayload(enc, await makeBaseKey('une autre phrase secrète')))).toBe('UNREADABLE');
  });

  it('un seul octet altéré (en-tête, bloc, étiquette, dernier octet) → refus', async () => {
    const enc = await bytes(await encryptPayload(blobOf(rnd(4096 * 2 + 10)), await base(), small));
    for (const pos of [0, 1, 3, 10, 25, HEADER_LEN, HEADER_LEN + 2000, HEADER_LEN + 4096 + TAG + 5, enc.length - 1]) {
      const bad = Buffer.from(enc);
      bad[pos] ^= 1;
      expect(['UNREADABLE', 'BAD_FORMAT']).toContain(await code(decryptPayload(blobOf(bad), await base())));
    }
  });

  it('fichier tronqué (frontière de bloc, milieu de bloc, en-tête seul) ou prolongé → refus', async () => {
    const enc = await bytes(await encryptPayload(blobOf(rnd(4096 * 3)), await base(), small));
    const ch = 4096 + TAG;
    for (const len of [HEADER_LEN + ch, HEADER_LEN + 2 * ch, HEADER_LEN + 2 * ch + 100, HEADER_LEN, 10, enc.length - 1]) {
      expect(['UNREADABLE', 'BAD_FORMAT']).toContain(await code(decryptPayload(blobOf(enc.subarray(0, len)), await base())));
    }
    expect(await code(decryptPayload(blobOf(Buffer.concat([enc, Buffer.alloc(30, 1)])), await base()))).toBe('UNREADABLE');
    expect(await code(decryptPayload(blobOf(Buffer.concat([enc, enc.subarray(HEADER_LEN, HEADER_LEN + ch)])), await base()))).toBe('UNREADABLE');
  });

  it('blocs réordonnés → refus', async () => {
    const enc = await bytes(await encryptPayload(blobOf(rnd(4096 * 4)), await base(), small));
    const ch = 4096 + TAG;
    const blk = (i: number) => enc.subarray(HEADER_LEN + i * ch, HEADER_LEN + (i + 1) * ch);
    const swapped = Buffer.concat([enc.subarray(0, HEADER_LEN), blk(1), blk(0), blk(2), blk(3)]);
    expect(await code(decryptPayload(blobOf(swapped), await base()))).toBe('UNREADABLE');
    const swapLast = Buffer.concat([enc.subarray(0, HEADER_LEN), blk(0), blk(1), blk(3), blk(2)]);
    expect(await code(decryptPayload(blobOf(swapLast), await base()))).toBe('UNREADABLE');
  });

  it('en-tête : itérations abaissées ou version inconnue → refus', async () => {
    const enc = Buffer.from(await bytes(await encryptPayload(blobOf(rnd(100)), await base(), small)));
    const low = Buffer.from(enc);
    low.writeUInt32BE(1000, 2);
    expect(await code(decryptPayload(blobOf(low), await base()))).toBe('BAD_FORMAT');
    const v = Buffer.from(enc);
    v[0] = 9;
    expect(await code(decryptPayload(blobOf(v), await base()))).toBe('BAD_FORMAT');
    expect(new DataView(enc.buffer, enc.byteOffset).getUint32(2)).toBeGreaterThanOrEqual(600_000);
  });

  it('flux : aucune lecture de Blob au-delà de la taille de bloc (chiffrement ET déchiffrement)', async () => {
    const reads: number[] = [];
    const orig = Blob.prototype.arrayBuffer;
    vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementation(function (this: Blob) {
      reads.push(this.size);
      return orig.call(this);
    });
    const data = rnd(13 * 1024 * 1024);
    const enc = await encryptPayload(blobOf(data), await base());
    const dec = await decryptPayload(enc, await base());
    expect(dec.payload.size).toBe(data.length);
    expect(Math.max(...reads)).toBeLessThanOrEqual(BLOCK + TAG);
    expect(reads.length).toBeGreaterThan(8);
  });

  it('phrase : trop courte refusée, espaces et Unicode normalisés', async () => {
    expect(checkPhrase('court')).not.toBeNull();
    expect(checkPhrase(PHRASE)).toBeNull();
    const enc = await encryptPayload(blobOf(rnd(50)), await makeBaseKey('  notre   phrase du couple 2027 '), small);
    await decryptPayload(enc, await base());
  });

  it('la clé de base est non exportable et survit à IndexedDB (jamais la phrase)', async () => {
    const k = await base();
    await expect(crypto.subtle.exportKey('raw', k)).rejects.toBeTruthy();
    const s = await open();
    await s.setMeta('share-key', k);
    const back = await s.getMeta<CryptoKey>('share-key');
    expect(back?.extractable).toBe(false);
    const enc = await encryptPayload(blobOf(rnd(50)), back!, small);
    await decryptPayload(enc, await base());
  });
});

describe('enveloppes', () => {
  const ok = { v: 1, type: 'message', id: 'a1', modified: 5, from: 'madame', text: 'coucou', notBefore: null };
  it('aller-retour typé', async () => {
    const u = await unpackEnvelope(packEnvelope(ok as never, blobOf(Buffer.from('corps'))));
    expect(u.meta).toEqual(ok);
    expect(Buffer.from(await u.body.arrayBuffer()).toString()).toBe('corps');
  });
  it.each([
    ['version', { ...ok, v: 2 }],
    ['édition', { ...ok, from: 'x' }],
    ['id', { ...ok, id: '../x' }],
    ['message trop long', { ...ok, text: 'a'.repeat(121) }],
    ['message vide', { ...ok, text: '  ' }],
    ['album sans type MIME', { ...ok, type: 'album', kind: 'photo', mime: 'text/html' }],
  ])('refuse : %s', (_n, m) => expect(() => validateMeta(m)).toThrow(ShareError));
  it('type inconnu accepté par l’enveloppe (les tranches suivantes l’enregistrent)', () => {
    expect(validateMeta({ v: 1, type: 'defi', id: 'z', modified: 1, from: 'monsieur' }).type).toBe('defi');
  });
});

describe('canal : album', () => {
  const deps = async (store: MediaStore, edition: 'madame' | 'monsieur') => ({ store, base: await base(), edition, estimate: roomy, decode: null, poster: null });

  it('strip EXIF/GPS avant chiffrement, réception, budget, album distinct du calendrier', async () => {
    const geo = makeJpeg().file;
    expect(geo.includes(Buffer.from(GPS_LAT)) || geo.includes(Buffer.from(SERIAL))).toBe(true);
    const bin = await buildAlbumFile(blobOf(geo), 'madame', await base(), small);
    expect(Buffer.from(await bin.arrayBuffer()).includes(Buffer.from(SERIAL))).toBe(false);
    const store = await open();
    const before = await store.usage();
    const prep = await receiveFile(bin, await deps(store, 'monsieur'));
    expect(prep.type).toBe('album');
    expect(prep.confirm).toBe(true);
    expect(prep.announce).toMatch(/va occuper/);
    expect(await store.listAlbum()).toHaveLength(0); // rien écrit avant confirmation
    await prep.commit();
    const [rec] = await store.listAlbum();
    expect(rec.origin).toBe('album');
    expect(rec.from).toBe('madame');
    const stored = await bytes(rec.blob);
    expect(stored.includes(Buffer.from(SERIAL))).toBe(false);
    expect(stored.includes(Buffer.from(GPS_TEXT))).toBe(false);
    expect(await store.listAll()).toHaveLength(0); // espace distinct du calendrier
    expect(await store.usage()).toBe(before + rec.size);
    // Même fichier reçu une 2e fois : pas de doublon.
    expect(await code(receiveFile(bin, await deps(store, 'monsieur')))).toBe('ALREADY');
  });

  it('un fichier de sa propre édition est refusé (le destinataire est l’autre édition)', async () => {
    const bin = await buildAlbumFile(blobOf(makeJpeg().file), 'madame', await base(), small);
    const store = await open();
    expect(await code(receiveFile(bin, await deps(store, 'madame')))).toBe('OWN_FILE');
    expect(recipientOf('madame')).toBe('monsieur');
    expect(recipientOf('monsieur')).toBe('madame');
  });

  it('mauvaise phrase / fichier altéré : refus, base intacte, message clair en français', async () => {
    const bin = await bytes(await buildAlbumFile(blobOf(makeJpeg().file), 'madame', await base(), small));
    const store = await open();
    const snap = async () => JSON.stringify([await store.listAlbum(), await store.listInbox(), await store.usage()]);
    const s0 = await snap();
    const wrong = { ...(await deps(store, 'monsieur')), base: await makeBaseKey('mauvaise phrase du couple') };
    const e1 = await receiveFile(blobOf(bin), wrong).catch((e) => e);
    expect(receiveErrorMessage(e1)).toMatch(/phrase secrète.*Rien n'a été ajouté\.$/);
    bin[bin.length - 3] ^= 4;
    const e2 = await receiveFile(blobOf(bin), await deps(store, 'monsieur')).catch((e) => e);
    expect(e2).toBeInstanceOf(ShareError);
    expect(await snap()).toBe(s0);
  });

  it('refus d’espace avant même de déchiffrer', async () => {
    const bin = await buildAlbumFile(blobOf(makeJpeg().file), 'madame', await base(), small);
    const store = await open();
    const d = { ...(await deps(store, 'monsieur')), estimate: async () => ({ usage: 0, quota: 10_000 }) };
    await expect(receiveFile(bin, d)).rejects.toMatchObject({ code: 'QUOTA' });
    expect(await store.listAlbum()).toHaveLength(0);
  });

  it('vidéo MP4 : strip puis réception, octets du mdat intacts', async () => {
    const mp4 = makeMp4(rnd(50_000)).file;
    const bin = await buildAlbumFile(blobOf(mp4), 'monsieur', await base(), small);
    const store = await open();
    const prep = await receiveFile(bin, await deps(store, 'madame'));
    await prep.commit();
    const [rec] = await store.listAlbum();
    expect(rec.kind).toBe('video');
    expect(rec.blob.size).toBe(mp4.length);
  });

  it('type inconnu non enregistré → refus ; type enregistré → traité (canal générique)', async () => {
    const store = await open();
    const bin = await encryptPayload(packEnvelope({ v: 1, type: 'defi-test', id: 'x1', modified: 1, from: 'madame' }, null), await base(), small);
    expect(await code(receiveFile(bin, await deps(store, 'monsieur')))).toBe('UNSUPPORTED_TYPE');
    registerType('defi-test', async () => ({ type: 'defi-test', announce: '', confirm: false, commit: async () => 'ok' }));
    expect((await receiveFile(bin, await deps(store, 'monsieur'))).type).toBe('defi-test');
  });

  it('nom neutre partage-<date>-<n>.bin, numéro croissant dans la journée', async () => {
    const d = new Date(2027, 2, 4);
    expect(shareFileName(d, 2)).toBe('partage-2027-03-04-2.bin');
    const store = await open();
    expect(await nextShareName(store, d)).toBe('partage-2027-03-04-1.bin');
    expect(await nextShareName(store, d)).toBe('partage-2027-03-04-2.bin');
    expect(await nextShareName(store, new Date(2027, 2, 5))).toBe('partage-2027-03-05-1.bin');
  });
});

describe('usage() : tous les magasins portant des Blob', () => {
  it('chaque magasin de la base est classé ; album + calendrier + flou comptés', async () => {
    const s = await open();
    expect([...s.storeNames()].sort()).toEqual([...BLOB_STORES, ...PLAIN_STORES].sort());
    await s.add(1, { origin: 'client', kind: 'photo', mime: 'image/png', blob: new Blob(['aaaa']) });
    await s.putAlbum({ id: 'a', origin: 'album', from: 'madame', kind: 'photo', mime: 'image/png', size: 10, blob: new Blob(['0123456789']), poster: null, modified: 1, receivedAt: 1 });
    expect(await s.usage()).toBe(14);
    await s.putBlur({ month: 1, srcId: (await s.listMonth(1))[0].id, aspect: 1, blob: new Blob(['xxxxx']), mime: 'image/jpeg' });
    expect(await s.usage()).toBe(19);
  });
});

describe('messages personnels', () => {
  const msg = (id: string, over: Partial<InboxMessage> = {}): InboxMessage => ({ id, from: 'monsieur', text: `texte ${id}`, notBefore: null, modified: 1, receivedAt: 1, state: 'pending', ...over });
  const list = Array.from({ length: 30 }, (_, i) => `rotation ${i}`);

  it('texte ≤ 120 caractères, date avec heure facultative', () => {
    expect(validateText('a'.repeat(120))).toBeNull();
    expect(validateText('a'.repeat(121))).toMatch(/120/);
    expect(validateText('   ')).not.toBeNull();
    expect(parseWhen('2027-03-04', '')).toBe(new Date(2027, 2, 4, 0, 0).getTime());
    expect(parseWhen('2027-03-04', '20:30')).toBe(new Date(2027, 2, 4, 20, 30).getTime());
    expect(parseWhen('2027-02-30', '')).toBeNull();
    expect(parseWhen('', '')).toBeNull();
  });

  it('seuls les messages dont la date est atteinte sont dus ; le plus ancien d’abord', () => {
    const l = [msg('c', { notBefore: 300 }), msg('a', { notBefore: 100 }), msg('b', { notBefore: 200 }), msg('z', { notBefore: 9999 }), msg('s', { state: 'shown', notBefore: 1 })];
    expect(nextDue(l, 50)).toBeUndefined();
    expect(nextDue(l, 250)?.id).toBe('a');
    expect(nextDue(l.filter((m) => m.id !== 'a'), 250)?.id).toBe('b');
    expect(nextDue(l, 100000)?.id).toBe('a');
  });

  it('« prochaine ouverture » : dû dès la réception, ordre d’arrivée', () => {
    expect(nextDue([msg('x', { receivedAt: 20 }), msg('y', { receivedAt: 10 })], 30)?.id).toBe('y');
  });

  it('priorité sur la rotation, un par ouverture, affiché une fois puis dans le carnet', async () => {
    const s = await open();
    await s.putInbox(msg('m2', { notBefore: 200, modified: 2 }));
    await s.putInbox(msg('m1', { notBefore: 100, modified: 1 }));
    await s.putInbox(msg('futur', { notBefore: 5000 }));
    const t = (n: number) => pickOpeningMessage(s, list, n);
    expect(await t(50)).toMatchObject({ from: null }); // rien de dû : rotation
    const a = await t(300);
    expect(a).toEqual({ text: 'texte m1', from: 'monsieur' }); // le plus ancien d'abord
    const b = await t(300);
    expect(b.text).toBe('texte m2'); // un par ouverture
    expect((await t(300)).from).toBeNull(); // « futur » pas encore dû
    expect((await t(6000)).text).toBe('texte futur');
    expect((await t(7000)).from).toBeNull();
    const carnet = (await s.listInbox()).filter((m) => m.state === 'shown');
    expect(carnet.map((m) => m.id).sort()).toEqual(['futur', 'm1', 'm2']);
  });

  it('la rotation des 30 n’avance pas quand un message personnel est servi', async () => {
    const s = await open();
    const first = await pickOpeningMessage(s, list, 1);
    const st1 = await s.getMeta('opening-rotation');
    await s.putInbox(msg('p'));
    expect((await pickOpeningMessage(s, list, 2)).from).toBe('monsieur');
    expect(await s.getMeta('opening-rotation')).toEqual(st1);
    expect(first.text).toMatch(/rotation/);
  });

  it('message reçu : par le canal chiffré, ré-envoi ignoré, jamais ré-affiché', async () => {
    const m = { id: 'q1', text: 'Je pense à toi', modified: 7, notBefore: null, state: 'scheduled' as const };
    const bin = await buildMessageFile(m, 'monsieur', await base(), small);
    expect(Buffer.from(await bin.arrayBuffer()).includes(Buffer.from('Je pense'))).toBe(false);
    const s = await open();
    const d = { store: s, base: await base(), edition: 'madame' as const, estimate: roomy };
    const p = await receiveFile(bin, d);
    expect(p.confirm).toBe(false);
    expect(await p.commit()).toMatch(/prochaine ouverture/);
    await pickOpeningMessage(s, list, Date.now());
    expect(await code((await receiveFile(bin, d)).commit())).toBe('ALREADY');
    expect(await pickOpeningMessage(s, list, Date.now())).toMatchObject({ from: null });
  });

  it('annulation : possible tant que non envoyé, plus après', async () => {
    const s = await open();
    await s.putOutbox({ id: 'o1', text: 'a', notBefore: null, modified: 1, state: 'scheduled' });
    await s.putOutbox({ id: 'o2', text: 'b', notBefore: null, modified: 2, state: 'scheduled' });
    expect(await s.cancelOutbox('o1')).toBe('cancelled');
    expect(await s.cancelOutbox('o1')).toBe('missing');
    await s.markSent('o2', 5);
    expect(await s.cancelOutbox('o2')).toBe('sent');
    const l = await s.listOutbox();
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ id: 'o2', state: 'sent', sentAt: 5 });
  });
});

describe('garde-fous du code', () => {
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const src = walk(join(import.meta.dirname, '..', 'src')).filter((f) => /\.(ts|js)$/.test(f) && !f.includes(`${join('src', 'verify')}`));
  const text = (f: string) => readFileSync(f, 'utf8');

  it('aucune analyse d’image ni détection de genre', () => {
    const re = /FaceDetector|face-api|faceapi|tensorflow|tfjs|onnx|mediapipe|ImageClassifier|gender|genre\s*detect|detectGender|\bml5\b/i;
    expect(src.filter((f) => re.test(text(f)))).toEqual([]);
  });

  it('aucune requête réseau dans le canal de partage (hors rechargement des médias de séance)', () => {
    const re = /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts\s*\(\s*['"]https?:/;
    const files = src.filter((f) => /[/\\](share|ui[/\\]share)/.test(f));
    expect(files.length).toBeGreaterThan(4);
    expect(files.filter((f) => re.test(text(f)))).toEqual([]);
  });
});
