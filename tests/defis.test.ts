import { IDBFactory } from 'fake-indexeddb';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PAIRS } from '../src/defis/content.ts';
import {
  applyOffer, applyState, buildLaunch, buildStateBody, effectiveLevel, eligiblePairs, emptyState, mediaOn, parseOffer, parseStateBody, pickPairs, reveal, revealDue, revealTimeFor, statsOf, viewOf, visible,
  type DefisState, type Planned,
} from '../src/defis/engine.ts';
import { openStored, saveCapture } from '../src/defis/media.ts';
import { validateDefisAll, validateDefisFile } from '../src/defis/schema.ts';
import { buildOfferFile, buildStateFile, loadDefis, saveDefis, sanitizeState } from '../src/defis/store.ts';
import { validateDefisDir } from '../scripts/lib/content.ts';
import { MediaStore, DB_VERSION } from '../src/media/db.ts';
import { openShare, receiveFile } from '../src/share/channel.ts';
import { makeBaseKey } from '../src/share/crypto.ts';
import { GPS_TEXT, makeJpeg, SERIAL } from './fixtures/geo.ts';

const DIR = join(import.meta.dirname, '..', 'content', 'defis');
const files = () => Object.fromEntries(readdirSync(DIR).map((f) => [f.slice(0, -5), JSON.parse(readFileSync(join(DIR, f), 'utf8'))]));
const T0 = new Date(2027, 2, 4, 12, 0).getTime();
const DAY = '2027-03-04';
const small = { blockLog2: 12 } as const;
const roomy = async () => ({ usage: 0, quota: 100e9 });
const open = () => MediaStore.open({ factory: new IDBFactory() });
const lv = (n: 1 | 2 | 3, media = false) => ({ level: n, media });
const state = (me = lv(3, true), other: ReturnType<typeof lv> | null = lv(3, true)): DefisState => ({ ...emptyState(), me, other });
const pair = (over: Record<string, unknown> = {}) => ({ ...PAIRS.find((p) => !p.media && p.niveau === 2)!, ...over });

describe('contenus des défis', () => {
  it('copies fidèles : 186 + 81 + 32 paires, valides, ≥ 80 paires par niveau, aucun champ de consentement', () => {
    const f = files();
    expect(validateDefisAll(f)).toEqual([]);
    expect([f['complices-1-2'].items.length, f['complices-3'].items.length, f.media.items.length]).toEqual([186, 81, 32]);
    expect(JSON.stringify(f)).not.toMatch(/consent/i);
    expect(PAIRS).toHaveLength(299);
  });
  it('sont identiques aux originaux fournis (sauf nom de fichier)', () => {
    const orig = (n: string) => JSON.parse(readFileSync(`/home/user/contenus/${n}.json`, 'utf8'));
    const f = files();
    expect(f['complices-1-2']).toEqual(orig('defis-complices-1-2'));
    // niveau 3 et média : missions réécrites après audit (une mission lue seule ne doit pas faire deviner l'autre) ; le reste est inchangé
    for (const [name, o] of [['complices-3', orig('defis-complices-3')], ['media', orig('defis-media')]] as const) {
      expect(f[name].items.map((i: { id: string }) => i.id)).toEqual(o.items.map((i: { id: string }) => i.id));
      for (const [k, it] of f[name].items.entries()) {
        const x = o.items[k];
        expect([it.niveau, it.tags, it.revelation, it.theme]).toEqual([x.niveau, x.tags, x.revelation, x.theme]);
      }
    }
  });
  it('le build refuse : champ de consentement, doublon, défi média sur le partenaire, capture à l’insu, extérieur explicite, fichier manquant', () => {
    const f = files();
    const clone = () => JSON.parse(JSON.stringify(f)) as typeof f;
    let x = clone();
    x.media.items[0].consentement_media = true;
    expect(validateDefisAll(x).join()).toMatch(/consentement_media.*interdit/);
    x = clone();
    x['complices-1-2'].items[1].id = x['complices-1-2'].items[0].id;
    expect(validateDefisAll(x).join()).toMatch(/id en double/);
    x = clone();
    x['complices-1-2'].items[1].mission_madame = x['complices-1-2'].items[0].mission_madame;
    expect(validateDefisAll(x).join()).toMatch(/en double/);
    x = clone();
    x.media.items[0].sur = 'partenaire';
    expect(validateDefisAll(x).join()).toMatch(/sur : « soi »/);
    x = clone();
    x.media.items[1].mission_madame = 'Filme-le à son insu pendant le dîner.';
    expect(validateDefisAll(x).join()).toMatch(/à l'insu/);
    x = clone();
    x['complices-1-2'].items[0].tags = ['exterieur'];
    x['complices-1-2'].items[0].mission_madame = 'Retrouve-le en lingerie dans le parc.';
    expect(validateDefisAll(x).join()).toMatch(/extérieur/);
    x = clone();
    delete (x as Record<string, unknown>).media;
    expect(validateDefisAll(x).join()).toMatch(/media.json : fichier manquant/);
    expect(validateDefisFile('inconnu', {})[0]).toMatch(/inconnu/);
    expect(validateDefisDir(DIR)).toEqual([]);
    expect(validateDefisDir('/nulle/part')[0]).toMatch(/introuvable/);
  });
  it('défis média : tous sur soi, jamais en extérieur, niveaux 2 et 3 seulement', () => {
    for (const p of PAIRS.filter((x) => x.media)) {
      expect(p.sur).toBe('soi');
      expect(p.tags).not.toContain('exterieur');
      expect(p.niveau).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('niveaux et réglage photo/vidéo', () => {
  it('le plus bas des deux s’applique ; sans réglage de l’autre : niveau 1', () => {
    expect(effectiveLevel(state(lv(3), lv(2)))).toBe(2);
    expect(effectiveLevel(state(lv(1), lv(3)))).toBe(1);
    expect(effectiveLevel(state(lv(3), null))).toBe(1);
  });
  it('photo/vidéo seulement si activé dans LES DEUX apps ; désactivé par l’un : disparaît aussitôt', () => {
    const only = (s: DefisState) => eligiblePairs(PAIRS, s).filter((p) => p.media);
    expect(only(state(lv(3, true), lv(3, true))).length).toBeGreaterThan(20);
    expect(only(state(lv(3, true), lv(3, false)))).toHaveLength(0);
    expect(only(state(lv(3, false), lv(3, true)))).toHaveLength(0);
    expect(only(state(lv(3, true), null))).toHaveLength(0);
    expect(mediaOn(state(lv(3, true), lv(3, true)))).toBe(true);
    // une entrée média déjà reçue disparaît si l'un des deux retire le réglage
    const st = state();
    const e = { ...baseEntry(), media: 'photo' as const };
    expect(viewOf(e, st, T0, DAY)).toBe('mission');
    st.other = lv(3, false);
    expect(viewOf(e, st, T0, DAY)).toBe('ecarte');
    st.other = lv(3, true);
    st.me.media = false;
    expect(viewOf(e, st, T0, DAY)).toBe('ecarte');
  });
  it('un niveau trop haut pour le niveau commun est écarté, jamais affiché', () => {
    const st = state(lv(1), lv(3));
    expect(viewOf({ ...baseEntry(), level: 3 }, st, T0, DAY)).toBe('ecarte');
    expect(eligiblePairs(PAIRS, st).every((p) => p.niveau === 1)).toBe(true);
  });
  it('tirage : pas de répétition avant le tour complet, au plus une paire photo/vidéo par lancement', () => {
    const pool = eligiblePairs(PAIRS, state());
    const a = pickPairs(pool, [], 7);
    expect(new Set(a.map((p) => p.id)).size).toBe(7);
    expect(a.filter((p) => p.media).length).toBeLessThanOrEqual(1);
    const b = pickPairs(pool, a.map((p) => p.id), 7);
    expect(b.some((p) => a.some((q) => q.id === p.id))).toBe(false);
    const all = pickPairs(pool, pool.map((p) => p.id).slice(1), 3); // presque tout épuisé : on recommence sans doublon
    expect(new Set(all.map((p) => p.id)).size).toBe(all.length);
  });
});

function baseEntry() {
  return {
    id: 'e1', role: 'receiver' as const, date: DAY, revealAt: new Date(2027, 2, 4, 21).getTime(), level: 2 as const, theme: 't', moment: 'soiree', duree: '30 min', media: null, capture: false,
    mine: 'ma mission', hint: 'indice', sealed: { iv: 'AAAA', ct: 'AAAA' }, myKey: 'AAAA', otherKey: null, myDone: false, otherDone: false, passed: false, otherPassed: false, doneAt: null,
    mediaId: null, mediaSent: false, createdAt: T0,
  };
}

describe('missions secrètes : chacun la sienne, l’autre ne la voit jamais', () => {
  const plan = (n = 1): Planned[] => Array.from({ length: n }, (_, i) => ({ pair: pair({ id: `x-${i}`, mission_monsieur: `MISSION-MONSIEUR-${i}-QZX`, mission_madame: `MISSION-MADAME-${i}-WVK`, revelation: `REV-${i}` }) as never, date: DAY }));

  it('l’offre ne contient que la mission du destinataire en clair ; celle du lanceur est scellée ; le lanceur ne garde pas celle de l’autre', async () => {
    const { mine, offer } = await buildLaunch(plan(), 'madame', T0);
    const text = JSON.stringify(offer);
    expect(text).toContain('MISSION-MONSIEUR-0-QZX'); // c'est la mission du destinataire
    expect(text).not.toContain('MISSION-MADAME'); // celle du lanceur n'y est pas
    expect(text).not.toContain('REV-0');
    const own = JSON.stringify(mine);
    expect(own).toContain('MISSION-MADAME-0-WVK');
    expect(own).not.toContain('MISSION-MONSIEUR');
    expect(own).not.toContain('REV-0');
    expect(mine[0].otherKey).toBeNull();
    expect(offer.entries[0].key).not.toBe(mine[0].myKey); // clés distinctes
  });

  it('le destinataire ne peut ni lire la mission scellée du lanceur avant l’envoi de sa clé, ni la révéler trop tôt', async () => {
    const { mine, offer } = await buildLaunch(plan(), 'madame', T0);
    const r = state(lv(3), lv(3));
    applyOffer(r, parseOffer(JSON.parse(JSON.stringify(offer))), T0);
    const e = r.entries[0];
    expect(e.mine).toContain('MISSION-MONSIEUR');
    expect(JSON.stringify(r)).not.toContain('MISSION-MADAME');
    expect(await reveal(e, T0)).toBe('trop-tot');
    expect(await reveal(e, e.revealAt + 1)).toBe('attente-cle'); // l'heure est venue mais la clé n'est pas arrivée
    // l'état de madame (lanceur) n'embarque la clé qu'à la révélation
    const before = buildStateBody({ ...state(), entries: mine }, T0);
    expect(JSON.stringify(before)).not.toMatch(/"key"/);
    expect(JSON.stringify(before)).not.toContain('MISSION');
    const after = buildStateBody({ ...state(), entries: mine }, mine[0].revealAt);
    expect(after.entries[0].key).toBe(mine[0].myKey);
    expect(JSON.stringify(after)).not.toContain('MISSION');
    applyState(r, parseStateBody(JSON.parse(JSON.stringify(after))));
    const rv = await reveal(r.entries[0], e.revealAt + 1);
    expect(rv).toMatchObject({ m: 'MISSION-MADAME-0-WVK', rev: 'REV-0' });
  });

  it('révélation commune : à l’heure fixée, ou dès que les deux ont validé ; les deux textes côte à côte des deux côtés', async () => {
    const { mine, offer } = await buildLaunch(plan(), 'madame', T0);
    const m = state(lv(3), lv(3));
    m.entries = mine;
    const o = state(lv(3), lv(3));
    applyOffer(o, parseOffer(offer), T0);
    expect(revealDue(mine[0], T0)).toBe(false);
    m.entries[0].myDone = true;
    o.entries[0].myDone = true;
    applyState(m, parseStateBody(buildStateBody(o, T0))); // monsieur → madame : done, pas de clé
    applyState(o, parseStateBody(buildStateBody(m, T0)));
    expect(revealDue(m.entries[0], T0)).toBe(true);
    expect(revealDue(o.entries[0], T0)).toBe(true);
    expect(viewOf(m.entries[0], m, T0, DAY)).toBe('revelation');
    // les deux ont validé : chacun libère sa clé au prochain envoi
    applyState(m, parseStateBody(buildStateBody(o, T0)));
    applyState(o, parseStateBody(buildStateBody(m, T0)));
    expect(await reveal(o.entries[0], T0)).toMatchObject({ m: 'MISSION-MADAME-0-WVK' });
    expect(await reveal(m.entries[0], T0)).toMatchObject({ m: 'MISSION-MONSIEUR-0-QZX' });
  });

  it('« j’écris sa mission » : la mission écrite par le lanceur est celle du destinataire ; rejeu d’une offre sans doublon', async () => {
    const { offer } = await buildLaunch([{ ...plan()[0], customOther: 'Cache un mot doux dans son manteau.' }], 'monsieur', T0);
    expect(offer.entries[0].mine).toBe('Cache un mot doux dans son manteau.');
    const r = state();
    expect(applyOffer(r, parseOffer(offer), T0)).toBe(1);
    expect(applyOffer(r, parseOffer(offer), T0)).toBe(0);
    expect(r.entries).toHaveLength(1);
  });

  it('indice neutre et mission future : rien avant le jour ; passer écarte sans reproche', async () => {
    const e = { ...baseEntry(), date: '2027-03-09' };
    expect(viewOf(e, state(), T0, DAY)).toBe('futur');
    expect(viewOf({ ...baseEntry(), passed: true }, state(), T0, DAY)).toBe('ecarte');
    expect(viewOf({ ...baseEntry(), otherPassed: true }, state(), T0, DAY)).toBe('ecarte');
    expect(visible({ ...state(), entries: [{ ...baseEntry(), passed: true }, baseEntry()] }, T0, DAY)).toHaveLength(1);
    expect(revealTimeFor('2027-03-04', 'soiree')).toBe(new Date(2027, 2, 4, 21).getTime());
  });

  it('fichiers reçus : validation stricte (id, clés, dates, tailles)', () => {
    const ok = { entries: [{ id: 'a1', date: DAY, revealAt: T0, level: 1, theme: 't', moment: 'soiree', duree: '1 h', media: null, capture: false, mine: 'm', hint: '', sealed: { iv: 'AAAA', ct: 'AAAA' }, key: 'AAAA' }] };
    expect(() => parseOffer(ok)).not.toThrow();
    for (const mut of [(e: Record<string, unknown>) => (e.id = '__proto__'), (e: Record<string, unknown>) => (e.date = '2027-13-45x'), (e: Record<string, unknown>) => (e.revealAt = 1e300), (e: Record<string, unknown>) => (e.key = '<script>'), (e: Record<string, unknown>) => (e.mine = ' '), (e: Record<string, unknown>) => (e.media = 'gif')]) {
      const bad = JSON.parse(JSON.stringify(ok));
      mut(bad.entries[0]);
      expect(() => parseOffer(bad)).toThrow();
    }
    expect(() => parseOffer({ entries: [] })).toThrow();
    expect(() => parseStateBody({ profile: { level: 2, media: true }, entries: [{ id: 'a', done: 'oui', passed: false }] })).toThrow();
    expect(() => parseStateBody({ profile: null, entries: [] })).toThrow();
  });
});

describe('points, série, trophées', () => {
  it('dix points par mission, cinq de plus si révélée à deux ; série qui ne se casse pas avant la fin de la journée', () => {
    const d = (date: string, both = false) => ({ ...baseEntry(), id: date, date, myDone: true, otherDone: both });
    const s = statsOf([d('2027-03-02', true), d('2027-03-03'), baseEntry()], '2027-03-04');
    expect(s).toMatchObject({ done: 2, points: 25, streak: 2 });
    expect(s.trophies.map((t) => t.id)).toEqual(['premier', 'duo']);
    expect(statsOf([d('2027-03-01')], '2027-03-04').streak).toBe(0);
  });
});

describe('canal chiffré : offre et état entre deux téléphones', () => {
  it('madame lance, monsieur reçoit sa mission, les états se croisent, la révélation sort des deux côtés ; rejeu refusé ; fichier propre refusé', async () => {
    const key = await makeBaseKey('une phrase très secrète du couple');
    const mS = await open();
    const nS = await open();
    const deps = (store: MediaStore, edition: 'madame' | 'monsieur') => ({ store, base: key, edition, estimate: roomy, now: () => T0 });
    const { mine, offer } = await buildLaunch([{ pair: pair({ mission_monsieur: 'SA-MISSION-QZX', mission_madame: 'MA-MISSION-WVK', revelation: 'REVEL-XYZ' }) as never, date: DAY }], 'madame', T0);
    await saveDefis(mS, { ...state(), entries: mine });
    const file = await buildOfferFile(offer, 'madame', key, T0, small);
    const raw = Buffer.from(await file.arrayBuffer());
    expect(raw.includes(Buffer.from('SA-MISSION'))).toBe(false); // chiffré
    const opened = await (await openShare(file, key, 'monsieur')).body.text(); // déchiffré : pas la mission de madame
    expect(opened).toContain('SA-MISSION-QZX');
    expect(opened).not.toContain('MA-MISSION-WVK');
    expect(opened).not.toContain('REVEL-XYZ');
    expect(await (await receiveFile(file, deps(nS, 'monsieur'))).commit()).toMatch(/mission secrète/);
    await expect((await receiveFile(file, deps(nS, 'monsieur'))).commit()).rejects.toThrow(/déjà reçus/);
    await expect(receiveFile(file, deps(mS, 'madame'))).rejects.toThrow();
    const n1 = await loadDefis(nS);
    expect(JSON.stringify(n1)).not.toContain('MA-MISSION'); // la mission de madame n'est nulle part chez monsieur
    n1.me = lv(3, true);
    n1.entries[0].myDone = true;
    await saveDefis(nS, n1);
    const m1 = await loadDefis(mS);
    m1.entries[0].myDone = true;
    await saveDefis(mS, m1);
    // états croisés (deux tours : les deux ont validé → clés libérées)
    for (let i = 0; i < 2; i++) {
      await (await receiveFile(await buildStateFile(await loadDefis(nS), 'monsieur', key, T0, small), deps(mS, 'madame'))).commit();
      await (await receiveFile(await buildStateFile(await loadDefis(mS), 'madame', key, T0, small), deps(nS, 'monsieur'))).commit();
    }
    const mFinal = await loadDefis(mS);
    const nFinal = await loadDefis(nS);
    expect(await reveal(nFinal.entries[0], T0)).toMatchObject({ m: 'MA-MISSION-WVK', rev: 'REVEL-XYZ' });
    expect(await reveal(mFinal.entries[0], T0)).toMatchObject({ m: 'SA-MISSION-QZX' });
    expect(nFinal.other).toEqual({ level: 3, media: true }); // réglages reçus
  }, 30_000);
  it('état abîmé en base : valeurs par défaut, entrées invalides écartées', () => {
    expect(sanitizeState(null)).toEqual(emptyState());
    expect(sanitizeState({ entries: [{ id: 1 }, null, 'x'], me: { level: 9, media: 'oui' } }).entries).toEqual([]);
    expect(sanitizeState({ me: { level: 9, media: 'oui' } }).me).toEqual({ level: 1, media: false });
  });
});

describe('capture photo : chiffrée, nettoyée, jamais en clair en base', () => {
  it('EXIF/GPS retirés avant chiffrement, octets stockés illisibles sans la phrase, relecture OK, comptée dans usage(), suppression', async () => {
    const key = await makeBaseKey('une phrase très secrète du couple');
    const s = await open();
    const jpg = makeJpeg();
    const before = await s.usage();
    const rec = await saveCapture(s, new Blob([new Uint8Array(jpg.file)], { type: 'image/jpeg' }), 'entry1', 'madame', key, T0, small);
    const stored = Buffer.from(await (await s.getDefiMedia(rec.id))!.blob.arrayBuffer());
    expect(stored.includes(Buffer.from(SERIAL))).toBe(false);
    expect(stored.includes(Buffer.from(GPS_TEXT))).toBe(false);
    expect(stored.subarray(0, 2).equals(Buffer.from([0xff, 0xd8]))).toBe(false); // pas un JPEG en clair
    const { blob, mime } = await openStored(rec, key);
    expect(mime).toBe('image/jpeg');
    const clear = Buffer.from(await blob.arrayBuffer());
    expect(clear.includes(Buffer.from(SERIAL))).toBe(false);
    expect(clear.includes(Buffer.from('Exif')) && clear.includes(Buffer.from(GPS_TEXT))).toBe(false);
    expect(await s.usage()).toBe(before + rec.size);
    const again = await saveCapture(s, new Blob([new Uint8Array(jpg.file)], { type: 'image/jpeg' }), 'entry1', 'madame', key, T0 + 1, small); // refaire : remplace
    expect(await s.listDefiMedia()).toHaveLength(1);
    expect(again.id).toBe(rec.id);
    await s.removeDefiMedia(again.id);
    expect(await s.listDefiMedia()).toHaveLength(0);
    expect(await s.usage()).toBe(before);
  });
});

describe('IndexedDB v4 → v5 sans perte', () => {
  it('une base v4 remplie est migrée : tout intact, magasin « defimedia » créé et utilisable', async () => {
    expect(DB_VERSION).toBe(5);
    const factory = new IDBFactory();
    await new Promise<void>((res, rej) => {
      const q = factory.open('calendrier-boudoir', 4);
      q.onupgradeneeded = () => {
        const db = q.result;
        db.createObjectStore('media', { keyPath: 'id' }).createIndex('month', 'month');
        db.createObjectStore('meta');
        db.createObjectStore('blur', { keyPath: 'month' });
        db.createObjectStore('album', { keyPath: 'id' });
        db.createObjectStore('inbox', { keyPath: 'id' });
        db.createObjectStore('outbox', { keyPath: 'id' });
        db.createObjectStore('couple', { keyPath: 'id' });
      };
      q.onsuccess = () => {
        const db = q.result;
        const t = db.transaction(['media', 'meta', 'album', 'inbox', 'couple'], 'readwrite');
        t.objectStore('media').put({ id: 'm1', month: 3, order: 0, cover: true, origin: 'client', kind: 'photo', mime: 'image/png', size: 4, blob: new Blob(['abcd']), poster: null, caption: 'légende', crop: null, addedAt: 1 });
        t.objectStore('meta').put({ ok: 1 }, 'share-seq');
        t.objectStore('meta').put({ me: { level: 2, media: false }, other: null, entries: [], used: ['dc-001'] }, 'defis-state');
        t.objectStore('album').put({ id: 'a1', origin: 'album', from: 'madame', kind: 'photo', mime: 'image/png', size: 3, blob: new Blob(['xyz']), poster: null, modified: 1, receivedAt: 1 });
        t.objectStore('inbox').put({ id: 'i1', from: 'madame', text: 'bonjour', notBefore: null, modified: 1, receivedAt: 1, state: 'pending' });
        t.objectStore('couple').put({ id: 'c1', kind: 'note' });
        t.oncomplete = () => (db.close(), res());
        t.onerror = () => rej(t.error);
      };
    });
    const s = await MediaStore.open({ factory });
    expect((await s.listMonth(3))[0].caption).toBe('légende');
    expect(await s.getMeta('share-seq')).toEqual({ ok: 1 });
    expect((await s.listAlbum())[0].id).toBe('a1');
    expect((await s.listInbox())[0].text).toBe('bonjour');
    expect((await s.listCouple())[0].id).toBe('c1');
    expect(await s.usage()).toBe(7);
    expect((await loadDefis(s)).me.level).toBe(2);
    expect(await s.listDefiMedia()).toEqual([]);
    await s.putDefiMedia({ id: 'd1', entryId: 'e', kind: 'photo', size: 5, blob: new Blob(['12345']), createdAt: 1 });
    expect(await s.usage()).toBe(12);
    s.close();
    expect(await (await MediaStore.open({ factory })).listDefiMedia()).toHaveLength(1); // persisté
  });
});
