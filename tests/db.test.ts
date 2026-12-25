import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { MediaStore, type NewMedia } from '../src/media/db.ts';
import { MediaError, MonthFullError, QuotaError } from '../src/media/errors.ts';
import { importClientFile, prepareClientImport, refusalMessage } from '../src/media/import.ts';
import { APP_BUDGET, formatBytes, planImport } from '../src/media/quota.ts';
import { ensureSessionMedia, seedKey, SESSION_LOAD_FAILED, sessionId, skippedMessage } from '../src/media/session.ts';
import type { EditionData } from '../src/ui/edition.ts';
import { GPS_LAT, makeJpeg, makePng, SERIAL } from './fixtures/geo.ts';

const open = (opts: Parameters<typeof MediaStore.open>[0] = {}) => MediaStore.open({ factory: new IDBFactory(), ...opts });
const photo = (txt: string): NewMedia => ({ origin: 'client', kind: 'photo', mime: 'image/png', blob: new Blob([txt]) });
const text = async (b: Blob) => Buffer.from(await b.arrayBuffer()).toString('latin1');
const roomy = async () => ({ usage: 0, quota: 100e9 });

/** Instantané complet de la base (ids, ordre, couverture, contenu des Blob). */
async function snapshot(s: MediaStore) {
  const all = await s.listAll();
  return Promise.all(all.map(async (r) => ({ id: r.id, month: r.month, order: r.order, cover: r.cover, size: r.size, data: await text(r.blob) })));
}

describe('MediaStore (IndexedDB, Blob)', () => {
  it('stocke des Blob, ordre et couverture par défaut (premier)', async () => {
    const s = await open();
    const a = await s.add(1, photo('a'));
    const b = await s.add(1, photo('bb'));
    const list = await s.listMonth(1);
    expect(list.map((r) => r.id)).toEqual([a.id, b.id]);
    expect(list.map((r) => [r.order, r.cover])).toEqual([[0, true], [1, false]]);
    expect(list[1].blob).toBeInstanceOf(Blob);
    expect(await text(list[1].blob)).toBe('bb');
    expect(list[0].origin).toBe('client');
    expect(await s.usage()).toBe(3);
  });

  it('refuse un 4e média dans un mois (erreur typée), base inchangée', async () => {
    const s = await open();
    for (const x of ['1', '2', '3']) await s.add(5, photo(x));
    const before = await snapshot(s);
    const err = await s.add(5, photo('4')).catch((e) => e);
    expect(err).toBeInstanceOf(MonthFullError);
    expect(err).toMatchObject({ code: 'MONTH_FULL', month: 5, max: 3 });
    expect(await snapshot(s)).toEqual(before);
    await expect(s.add(6, photo('ok'))).resolves.toMatchObject({ month: 6 }); // autres mois non affectés
  });

  it('ajouts concurrents sur un même mois : jamais plus de 3', async () => {
    const s = await open();
    const r = await Promise.allSettled(['a', 'b', 'c', 'd', 'e'].map((x) => s.add(2, photo(x))));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(3);
    expect(r.filter((x) => x.status === 'rejected').every((x) => (x as PromiseRejectedResult).reason instanceof MonthFullError)).toBe(true);
    expect(await s.listMonth(2)).toHaveLength(3);
  });

  it('QuotaExceededError pendant un ajout : QuotaError typée, rien écrit, médias existants intacts', async () => {
    let fail = false;
    const s = await open({
      faultBeforeCommit: () => {
        if (fail) throw new DOMException('quota', 'QuotaExceededError');
      },
    });
    await s.add(3, photo('garde-moi'));
    const before = await snapshot(s);
    fail = true;
    const err = await s.add(3, photo('nouveau')).catch((e) => e);
    expect(err).toBeInstanceOf(QuotaError);
    expect(err.message).toBe("Espace de stockage insuffisant sur le téléphone. Import annulé : aucun média n'a été modifié.");
    expect(refusalMessage(err)).toBe(err.message); // pas de répétition
    fail = false;
    expect(await snapshot(s)).toEqual(before);
  });

  it('remplacement interrompu (abandon) : l’ancien média est conservé', async () => {
    let fail = false;
    const s = await open({ faultBeforeCommit: (op) => { if (fail && op === 'replace') throw new Error('panne simulée'); } });
    const old = await s.add(4, photo('ancien'));
    const before = await snapshot(s);
    fail = true;
    await expect(s.replace(old.id, photo('nouveau'))).rejects.toBeInstanceOf(MediaError);
    expect(await snapshot(s)).toEqual(before);
    fail = false;
    const n = await s.replace(old.id, photo('nouveau'));
    expect(n).toMatchObject({ order: 0, cover: true, month: 4 });
    expect((await s.listMonth(4)).map((r) => r.id)).toEqual([n.id]);
  });

  it('retrait : renumérotation, la couverture passe au suivant', async () => {
    const s = await open();
    const a = await s.add(7, photo('a'));
    const b = await s.add(7, photo('b'));
    const c = await s.add(7, photo('c'));
    await s.setCover(c.id);
    expect((await s.listMonth(7)).filter((r) => r.cover).map((r) => r.id)).toEqual([c.id]);
    await s.remove(c.id);
    expect((await s.listMonth(7)).map((r) => [r.id, r.order, r.cover])).toEqual([[a.id, 0, true], [b.id, 1, false]]);
  });

  it('meta : clé/valeur', async () => {
    const s = await open();
    await s.setMeta('x', { y: 1 });
    expect(await s.getMeta('x')).toEqual({ y: 1 });
  });
});

describe('quota / budget', () => {
  it('annonce ce que le fichier occupera et ce qui restera', () => {
    const p = planImport(450e6, 1e9, { usage: 1e9, quota: 150e9 });
    expect(p.ok).toBe(true);
    expect(p.message).toContain(formatBytes(450e6));
    expect(p.message).toContain(formatBytes(APP_BUDGET - 1e9 - 450e6));
    expect(formatBytes(450e6)).toBe('450 Mo');
  });
  it('arrondi : jamais « 20 Go restants » après un import, réserve explicite, quota présenté comme autorisation du navigateur', () => {
    const p = planImport(87_000, 0, { usage: 0, quota: 150e9 });
    expect(p.message).toContain('il restera 19,99 Go sur le budget de 20 Go');
    expect(p.message).toMatch(/autorisés par le navigateur \(l’espace réel du téléphone peut être inférieur\)/);
    const q = planImport(17_000, 0, { usage: 0, quota: 20e6 });
    expect(q.message).toContain('il faut 17 ko pour le fichier + une réserve de sécurité de 64 Mo');
    expect(q.message).toMatch(/Aucun média n'a été modifié\.$/);
  });
  it('refus si le budget 20 Go serait dépassé, même avec un quota navigateur énorme', () => {
    expect(planImport(1e9, 19.5e9, { usage: 0, quota: 150e9 })).toMatchObject({ ok: false, reason: 'budget' });
  });
  it('refus si le quota navigateur est insuffisant', () => {
    expect(planImport(500e6, 0, { usage: 0, quota: 300e6 })).toMatchObject({ ok: false, reason: 'quota' });
  });
  it('refus si estimate() indisponible', () => {
    expect(planImport(1, 0, null)).toMatchObject({ ok: false, reason: 'no-estimate' });
  });
});

describe('import client', () => {
  it('JPEG géolocalisé : stocké sans GPS ni numéro de série, octets attendus', async () => {
    const s = await open();
    const { file, expected } = makeJpeg();
    const rec = await importClientFile(s, new Blob([new Uint8Array(file)]), 1, { estimate: roomy });
    const out = Buffer.from(await (await s.get(rec.id))!.blob.arrayBuffer());
    expect(out.equals(expected)).toBe(true);
    expect(out.includes(Buffer.from(GPS_LAT))).toBe(false);
    expect(out.includes(Buffer.from(SERIAL))).toBe(false);
    expect(rec).toMatchObject({ origin: 'client', kind: 'photo', mime: 'image/jpeg' });
  });

  it('quota insuffisant : refus propre, base intacte', async () => {
    const s = await open();
    await importClientFile(s, new Blob([new Uint8Array(makePng().file)]), 1, { estimate: roomy });
    const before = await snapshot(s);
    const big = new Blob([new Uint8Array(makeJpeg().file)]);
    const err = await importClientFile(s, big, 1, { estimate: async () => ({ usage: 0, quota: 1000 }) }).catch((e) => e);
    expect(err).toBeInstanceOf(QuotaError);
    expect(err.message).toMatch(/Aucun média n'a été modifié/);
    expect(await snapshot(s)).toEqual(before);
  });

  it('format non géré (WebP) : refus avant toute écriture', async () => {
    const s = await open();
    const webp = new Blob([new Uint8Array(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(20)]))]);
    await expect(importClientFile(s, webp, 1, { estimate: roomy })).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
    expect(await s.listAll()).toEqual([]);
  });

  it('fichier corrompu : refusé dès la préparation (avant l’annonce), message non technique', async () => {
    const s = await open();
    const { file } = makeJpeg();
    const err = await prepareClientImport(s, new Blob([new Uint8Array(file.subarray(0, 300))]), 1, { estimate: roomy }).catch((e) => e);
    expect(err).toMatchObject({ code: 'MALFORMED' });
    expect(refusalMessage(err)).toBe("Ce fichier semble endommagé ou incomplet : il ne peut pas être importé. Aucun média n'a été modifié.");
  });

  it('photo indécodable (createImageBitmap échoue) : refus propre, rien écrit', async () => {
    const s = await open();
    const err = await importClientFile(s, new Blob([new Uint8Array(makePng().file)]), 1, {
      estimate: roomy,
      decode: async () => {
        throw new DOMException('x', 'InvalidStateError');
      },
    }).catch((e) => e);
    expect(err).toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
    expect(refusalMessage(err)).toMatch(/ne peut pas être affichée .+ Aucun média n'a été modifié\.$/);
    expect(await s.listAll()).toEqual([]);
  });

  it('messages de refus : jamais de nom d’erreur technique, toujours « Aucun média n’a été modifié. »', () => {
    expect(refusalMessage(new TypeError('Failed to fetch'))).toBe("L'import n'a pas pu aboutir. Aucun média n'a été modifié.");
    expect(refusalMessage(new MonthFullError(3, 3))).toBe("Ce mois contient déjà 3 médias (maximum 3). Aucun média n'a été modifié.");
  });

  it('mois plein : MonthFullError dès la préparation', async () => {
    const s = await open();
    for (const x of 'abc') await s.add(9, photo(x));
    await expect(prepareClientImport(s, new Blob([new Uint8Array(makePng().file)]), 9, { estimate: roomy })).rejects.toBeInstanceOf(MonthFullError);
  });
});

describe('médias de séance → IndexedDB', () => {
  const png = makePng();
  const data: EditionData = {
    edition: 'madame',
    year: 2027,
    appName: 'T',
    openingMessages: [],
    lock: { record: { salt: '', hash: '', iterations: 1, length: 4 }, delaySeconds: 30 },
    theme: { background: '#000000', surface: '#000000', text: '#ffffff', accent: '#ffffff', holiday: '#ffffff' },
    months: [
      { month: 1, cover: 1, media: [0, 1].map((i) => ({ src: `media/ed-madame-01-${i + 1}.png`, type: 'photo' as const, poster: null, crop: null, caption: `c${i}`, bytes: png.file.length, sha256: `sha-01-${i}` })) },
      { month: 2, cover: 0, media: [{ src: 'media/ed-madame-02-1.png', type: 'photo' as const, poster: null, crop: null, caption: '', bytes: png.file.length, sha256: 'sha-02-0' }] },
    ],
  };

  function fakeFetch(log: Array<{ url: string; init?: RequestInit }>, failOn?: string) {
    return (async (url: string, init?: RequestInit) => {
      log.push({ url, init });
      if (url === failOn) throw new TypeError('réseau coupé');
      return new Response(new Uint8Array(png.file));
    }) as unknown as typeof fetch;
  }

  it('fetch en cache:no-store, stocké en Blob (métadonnées retirées), couverture du manifeste', async () => {
    const s = await open();
    const log: Array<{ url: string; init?: RequestInit }> = [];
    const r = await ensureSessionMedia(s, data, { fetchFn: fakeFetch(log), estimate: roomy });
    expect(r).toEqual({ written: 3, total: 3, skippedFull: 0, updated: 0 });
    expect(log.every((l) => l.init?.cache === 'no-store')).toBe(true);
    const m1 = await s.listMonth(1);
    expect(m1.map((x) => [x.id, x.cover, x.origin])).toEqual([[sessionId(1, 0), false, 'seance'], [sessionId(1, 1), true, 'seance']]);
    expect(Buffer.from(await m1[0].blob.arrayBuffer()).equals(png.expected)).toBe(true);
    expect(await s.getMeta('seed')).toBe(seedKey(data));
    // Second lancement : aucune requête.
    const log2: typeof log = [];
    expect(await ensureSessionMedia(s, data, { fetchFn: fakeFetch(log2), estimate: roomy })).toMatchObject({ written: 0, total: 3 });
    expect(log2).toEqual([]);
  });

  it('chargement interrompu : reprise sans doublon', async () => {
    const s = await open();
    await expect(ensureSessionMedia(s, data, { fetchFn: fakeFetch([], 'media/ed-madame-02-1.png'), estimate: roomy })).rejects.toThrow();
    expect(await s.listAll()).toHaveLength(2);
    expect(await s.getMeta('seed')).toBeUndefined();
    const log: Array<{ url: string }> = [];
    expect(await ensureSessionMedia(s, data, { fetchFn: fakeFetch(log), estimate: roomy })).toMatchObject({ written: 1, total: 3 });
    expect(log.map((l) => l.url)).toEqual(['media/ed-madame-02-1.png']);
    expect(await s.listAll()).toHaveLength(3);
  });

  it('média de séance retiré ou remplacé par le client : jamais réinjecté (même après relivraison)', async () => {
    const s = await open();
    await ensureSessionMedia(s, data, { fetchFn: fakeFetch([]), estimate: roomy });
    await s.remove(sessionId(1, 0));
    await s.replace(sessionId(2, 0), photo('à moi'));
    expect([...(await s.dismissedSession())].sort()).toEqual([sessionId(1, 0), sessionId(2, 0)]);
    // Relivraison du build (empreinte différente) : relance du chargement.
    const v2 = { ...data, months: data.months.map((m) => ({ ...m, media: m.media.map((x) => ({ ...x, sha256: `${x.sha256}-v2` })) })) };
    const log: Array<{ url: string }> = [];
    // Seul le média NON touché par le client (s-01-2) est rechargé et remplacé.
    expect(await ensureSessionMedia(s, v2, { fetchFn: fakeFetch(log), estimate: roomy })).toEqual({ written: 0, total: 3, skippedFull: 0, updated: 1 });
    expect(log.map((l) => l.url)).toEqual(['media/ed-madame-01-2.png']);
    expect((await s.listMonth(1)).map((r) => r.id)).toEqual([sessionId(1, 1)]);
    expect((await s.listMonth(2)).map((r) => r.origin)).toEqual(['client']);
  });

  it('mois déjà plein (ajouts du client avant chargement) : pas d’erreur bloquante, média ignoré et compté', async () => {
    const s = await open();
    for (const x of 'abc') await s.add(2, photo(x));
    const r = await ensureSessionMedia(s, data, { fetchFn: fakeFetch([]), estimate: roomy });
    expect(r).toEqual({ written: 2, total: 3, skippedFull: 1, updated: 0 });
    expect(skippedMessage(r)).toBe('1 visuel de votre photographe n’a pas été ajouté car le mois est déjà complet (3 médias).');
    expect(skippedMessage({ ...r, skippedFull: 0 })).toBeNull();
    expect(await s.listMonth(2)).toHaveLength(3);
    expect(await s.getMeta('seed')).toBe(seedKey(data));
  });

  it('relivraison : contenu changé au même identifiant, non modifié par le client → remplacé (position et couverture gardées)', async () => {
    const s = await open();
    await ensureSessionMedia(s, data, { fetchFn: fakeFetch([]), estimate: roomy });
    await s.setCover(sessionId(1, 0)); // choix de couverture du client : conservé
    const before = (await s.get(sessionId(1, 1)))!;
    const v2 = { ...data, months: data.months.map((m) => (m.month === 1 ? { ...m, media: m.media.map((x, i) => (i === 1 ? { ...x, sha256: 'nouveau' } : x)) } : m)) };
    const other = makeJpeg();
    const f = (async () => new Response(new Uint8Array(other.file))) as unknown as typeof fetch;
    expect(await ensureSessionMedia(s, v2, { fetchFn: f, estimate: roomy })).toMatchObject({ updated: 1, written: 0 });
    const after = (await s.get(sessionId(1, 1)))!;
    expect(after).toMatchObject({ order: before.order, cover: false, origin: 'seance', mime: 'image/jpeg', sourceSha: 'nouveau' });
    expect(Buffer.from(await after.blob.arrayBuffer()).equals(other.expected)).toBe(true);
    expect((await s.get(sessionId(1, 0)))!.cover).toBe(true);
    // Relancé une 3e fois : plus rien à faire.
    expect(await ensureSessionMedia(s, v2, { fetchFn: f, estimate: roomy })).toMatchObject({ updated: 0, written: 0 });
  });

  it('échec du premier chargement (réseau, fichier absent) : message client non technique, détail en cause', async () => {
    const s = await open();
    const f = (async () => new Response('x', { status: 404 })) as unknown as typeof fetch;
    const err = await ensureSessionMedia(s, data, { fetchFn: f, estimate: roomy }).catch((e) => e);
    expect(err.message).toBe(SESSION_LOAD_FAILED);
    expect(err.message).not.toMatch(/404|HTTP|Error/);
    expect(String(err.cause)).toMatch(/HTTP 404/);
  });

  it('message clair au premier chargement si l’espace manque', async () => {
    const s = await open();
    const err = await ensureSessionMedia(s, data, { fetchFn: fakeFetch([]), estimate: async () => ({ usage: 0, quota: 10 }) }).catch((e) => e);
    expect(err.message).toMatch(/^Les 3 médias de votre calendrier demandent .+ réserve de sécurité .+ autorisés par le navigateur .+ rouvrez l’app\.$/);
  });

  it('quota insuffisant pour la séance : refus avant tout téléchargement', async () => {
    const s = await open();
    const log: Array<{ url: string }> = [];
    await expect(ensureSessionMedia(s, data, { fetchFn: fakeFetch(log), estimate: async () => ({ usage: 0, quota: 10 }) })).rejects.toBeInstanceOf(QuotaError);
    expect(log).toEqual([]);
    expect(await s.listAll()).toEqual([]);
  });
});
