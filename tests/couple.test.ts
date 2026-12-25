import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { buildIcs, fold, icsFileName } from '../src/couple/ics.ts';
import { coverLine, countdown, nextRdv } from '../src/couple/logic.ts';
import { describeMerge, mergeItems } from '../src/couple/merge.ts';
import { create, edit, emptyNote, emptyRdv, resolve, startOf, tombstone, validateItem, visiblePlace, type RdvData, type RdvItem } from '../src/couple/model.ts';
import { CoupleRepo, SYNC_TYPE } from '../src/couple/repo.ts';
import { MediaStore, DB_VERSION } from '../src/media/db.ts';
import { receiveFile, openShare } from '../src/share/channel.ts';
import { makeBaseKey } from '../src/share/crypto.ts';

const SECRET = 'Soirée lingerie rouge';
const PLACE = 'Hôtel des Lilas chambre 12';
const T0 = new Date(2027, 2, 4, 12, 0).getTime();
const rdv = (over: Partial<RdvData> = {}, by: 'madame' | 'monsieur' = 'madame', now = T0): RdvItem =>
  create('rdv', { ...emptyRdv(by), cat: 'coquine', publicTitle: 'Dîner', secretTitle: SECRET, discreet: true, date: '2027-03-06', time: '20:00', ...over }, by, now);
const note = (now = T0) => create('note', { ...emptyNote(), title: 'Cadeaux', list: [{ id: 'e1', text: 'livre', done: false }] }, 'madame', now);
const open = () => MediaStore.open({ factory: new IDBFactory() });
const roomy = async () => ({ usage: 0, quota: 100e9 });
const small = { blockLog2: 12 } as const;

describe('fusion : le plus récent gagne, suppression propagée, rejeu sans doublon', () => {
  it('ajout, modification (descendant), suppression propagée', () => {
    const a = rdv();
    let { changed, stats } = mergeItems([], [a]);
    expect(stats.added).toBe(1);
    const local = changed;
    const a2 = edit(a, { ...a.d, place: 'Bistrot' }, 'monsieur', T0 + 1000);
    ({ changed, stats } = mergeItems(local, [a2]));
    expect(stats.updated).toBe(1);
    expect((changed[0] as RdvItem).d.place).toBe('Bistrot');
    const gone = tombstone(a2, 'madame', T0 + 5000);
    ({ changed, stats } = mergeItems(changed, [gone]));
    expect(stats.removed).toBe(1);
    expect(changed[0].deleted).toBe(true);
    expect((changed[0] as RdvItem).d.secretTitle).toBe(''); // contenu vidé
  });

  it('un même fichier rejoué ne duplique ni ne modifie rien ; un ancien fichier ne ressuscite pas', () => {
    const a = rdv();
    const a2 = edit(a, { ...a.d, place: 'X' }, 'madame', T0 + 10);
    const n = note();
    const first = mergeItems([], [a2, n]);
    const again = mergeItems(first.changed, [a2, n]);
    expect(again.stats).toEqual({ added: 0, updated: 0, removed: 0, conflicts: 0, unchanged: 2 });
    expect(again.changed).toHaveLength(0);
    const old = mergeItems(first.changed, [a]); // version plus ancienne : ignorée
    expect(old.stats.unchanged).toBe(1);
    expect(old.changed).toHaveLength(0);
    const dead = tombstone(a2, 'madame', T0 + 99);
    const m1 = mergeItems(first.changed, [dead]);
    expect(mergeItems(m1.changed, [a2]).changed).toHaveLength(0); // l'élément supprimé ne revient pas par un vieux fichier
    expect(describeMerge(again.stats)).toMatch(/Déjà à jour/);
  });

  it('conflit : deux modifications entre deux synchros → les deux versions conservées, la plus récente affichée', () => {
    const base = rdv();
    const mine = edit(base, { ...base.d, place: 'Chez moi' }, 'madame', T0 + 1000);
    const theirs = edit(base, { ...base.d, place: 'Chez lui' }, 'monsieur', T0 + 2000);
    const { changed, stats } = mergeItems([mine], [theirs]);
    expect(stats.conflicts).toBe(1);
    const it = changed[0] as RdvItem;
    expect(it.d.place).toBe('Chez lui'); // le plus récent s'affiche
    expect(it.conflicts).toHaveLength(1);
    expect((it.conflicts[0] as RdvItem).d.place).toBe('Chez moi'); // l'autre n'est pas perdu
    // côté symétrique : même issue
    const sym = mergeItems([theirs], [mine]);
    expect((sym.changed[0] as RdvItem).d.place).toBe('Chez lui');
    expect(sym.changed[0].conflicts).toHaveLength(1);
    // rejouer le même fichier ne multiplie pas les conflits
    expect(mergeItems(changed, [mine]).changed).toHaveLength(0);
    expect(mergeItems(changed, [theirs]).changed).toHaveLength(0);
    // résolution : choisir la version perdue ; elle descend des deux et se propage sans nouveau conflit chez l'autre
    const fixed = resolve(it, it.conflicts[0], 'madame', T0 + 3000) as RdvItem;
    expect(fixed.d.place).toBe('Chez moi');
    expect(fixed.conflicts).toHaveLength(0);
    const other = mergeItems(sym.changed, [fixed]);
    expect(other.stats.updated).toBe(1);
    expect(other.changed[0].conflicts).toHaveLength(0);
    expect((other.changed[0] as RdvItem).d.place).toBe('Chez moi');
  });

  it('suppression d’un côté, modification de l’autre : conflit visible, rien de perdu', () => {
    const base = rdv();
    const del = tombstone(base, 'madame', T0 + 1000);
    const mod = edit(base, { ...base.d, place: 'Nouveau lieu' }, 'monsieur', T0 + 500);
    const { changed, stats } = mergeItems([mod], [del]);
    expect(stats.conflicts).toBe(1);
    expect(changed[0].deleted).toBe(true);
    expect((changed[0].conflicts[0] as RdvItem).d.place).toBe('Nouveau lieu');
  });

  it('même résultat des deux côtés : pas de faux conflit', () => {
    const base = rdv();
    const a = edit(base, { ...base.d, place: 'Même' }, 'madame', T0 + 1);
    const b = edit(base, { ...base.d, place: 'Même' }, 'monsieur', T0 + 2);
    const r = mergeItems([a], [b]);
    expect(r.stats.conflicts).toBe(0);
    expect(r.changed[0].conflicts).toHaveLength(0);
  });

  it('élément reçu invalide ou démesuré refusé', () => {
    expect(() => validateItem({ ...rdv(), kind: 'autre' })).toThrow();
    expect(() => validateItem({ ...rdv(), d: { ...rdv().d, note: 'x'.repeat(501) } })).toThrow();
    expect(() => validateItem(JSON.parse(JSON.stringify(rdv())))).not.toThrow();
    expect(() => validateItem({ ...rdv(), modified: 1e300 })).toThrow();
    expect(() => validateItem({ ...rdv(), modified: Infinity })).toThrow();
    expect(() => validateItem({ ...rdv(), id: '__proto__' })).toThrow();
    expect(() => validateItem({ ...rdv(), id: 'constructor' })).toThrow();
    expect(() => validateItem({ ...rdv(), d: { ...rdv().d, date: '2027-13-45' } })).toThrow();
    expect(() => validateItem({ ...rdv(), d: { ...rdv().d, date: '2027-02-30' } })).toThrow();
  });
});

describe('discrétion : le titre secret ne sort jamais de l’app', () => {
  it('.ics : titre neutre seulement, aucun titre secret / lieu / note pour un RDV discret ; alarme configurable', () => {
    const r = rdv({ place: PLACE, note: SECRET, outfit: SECRET });
    const ics = buildIcs(r.id, r.d, { alarmMin: 60, now: T0 });
    expect(ics).toContain('SUMMARY:Dîner');
    expect(ics).toContain('TRIGGER:-PT60M');
    expect(ics).toContain('DTSTART:20270306T200000');
    for (const leak of [SECRET, 'lingerie', PLACE, 'Lilas', '🔥', 'coquine']) expect(ics).not.toContain(leak);
    expect(icsFileName(r.d)).toBe('rdv-2027-03-06.ics');
    const surprise = rdv({ cat: 'surprise', discreet: false, place: PLACE, outfit: 'chic' });
    const s = buildIcs(surprise.id, surprise.d, { alarmMin: 15, now: T0 });
    expect(s).not.toContain('Lilas');
    expect(s).not.toContain('chic');
    const open = rdv({ cat: 'sortie', discreet: false, secretTitle: '', publicTitle: 'Cinéma', place: 'Le Rex' });
    const o = buildIcs(open.id, open.d, { alarmMin: 15, now: T0 });
    expect(o).not.toContain('Le Rex'); // jamais de lieu, même pour un RDV non discret
    expect(o).not.toContain('LOCATION');
    expect(o).toContain('SUMMARY:Cinéma');
    const withNote = rdv({ cat: 'sortie', discreet: false, publicTitle: 'Cinéma', place: 'Le Rex', note: 'apporter les billets' });
    const n = buildIcs(withNote.id, withNote.d, { alarmMin: 15, now: T0 });
    expect(n).not.toContain('billets');
    expect(n.match(/DESCRIPTION/g)?.length).toBe(1); // seule celle de l'alarme (titre public)
  });
  it('.ics : pliage à 75 octets UTF-8 sans couper un caractère', () => {
    const line = 'SUMMARY:' + 'é🔥'.repeat(40);
    const folded = fold(line);
    for (const l of folded.split('\r\n')) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(folded.split('\r\n').map((l, i) => (i ? l.slice(1) : l)).join('')).toBe(line);
    expect(folded).not.toContain('\ufffd');
  });

  it('couverture et compte à rebours : titre public seulement ; prochain rendez-vous à venir', () => {
    const past = rdv({ date: '2027-03-01', publicTitle: 'Passé' });
    const soon = rdv({ date: '2027-03-06', time: '20:00' });
    const later = rdv({ date: '2027-04-01', publicTitle: 'Plus tard' });
    const gone = tombstone(rdv({ date: '2027-03-05', publicTitle: 'Supprimé' }), 'madame', T0 + 1);
    expect(nextRdv([past, later, soon, gone], T0)?.id).toBe(soon.id);
    const line = coverLine([later, soon], T0)!;
    expect(line).toBe('Dîner · dans 2 j 8 h');
    for (const leak of [SECRET, 'lingerie', '🔥']) expect(line).not.toContain(leak);
    expect(coverLine([past], T0)).toBeNull();
    expect(countdown(T0 + 30 * 60_000, T0)).toBe('dans 30 min');
    expect(countdown(T0 + 90 * 60_000, T0)).toBe('dans 1 h 30 min');
    expect(countdown(T0, T0)).toBe('c’est maintenant');
  });
});

describe('RDV surprise : le lieu ne voyage pas avant l’heure', () => {
  it('le lieu secret reste local ; il entre dans l’élément seulement au dévoilement, après l’heure', async () => {
    const store = await open();
    let now = T0;
    const repo = new CoupleRepo(store, 'madame', () => now);
    const s = create('rdv', { ...emptyRdv('madame'), cat: 'surprise', publicTitle: 'RDV', secretTitle: 'Surprise !', discreet: true, date: '2027-03-06', time: '20:00', outfit: 'habille-toi chic', placeHidden: true }, 'madame', T0);
    await repo.save(s);
    await repo.setPlace(s.id, PLACE);
    // rien dans les éléments stockés ni dans le fichier de synchronisation
    expect(JSON.stringify(await store.listCouple())).not.toContain('Lilas');
    const key = await makeBaseKey('une phrase très secrète du couple');
    const file = await repo.buildSync(key, small);
    const opened = await openShare(file, key, 'monsieur');
    expect(await opened.body.text()).not.toContain('Lilas');
    expect(opened.meta.type).toBe(SYNC_TYPE);
    await expect(repo.revealPlace(s)).rejects.toThrow(/pas encore l’heure/);
    now = startOf(s.d) + 1;
    const revealed = await repo.revealPlace(s);
    expect(revealed.d.place).toBe(PLACE);
    expect(revealed.d.placeHidden).toBe(false);
    expect(await repo.place(s.id)).toBe('');
    const body = await (await openShare(await repo.buildSync(key, small), key, 'monsieur')).body.text();
    expect(body).toContain('Lilas');
  });

  it('chez le destinataire : lieu masqué avant l’heure même si un fichier le contenait déjà', () => {
    const d: RdvData = { ...emptyRdv('madame'), cat: 'surprise', date: '2027-03-06', time: '20:00', place: PLACE, placeHidden: false };
    const t = startOf(d);
    expect(visiblePlace(d, 'monsieur', t - 1)).toEqual({ text: '', hidden: true });
    expect(visiblePlace(d, 'monsieur', t)).toEqual({ text: PLACE, hidden: false });
    expect(visiblePlace({ ...d, placeHidden: true, place: '' }, 'monsieur', t + 1e9).hidden).toBe(true);
    expect(visiblePlace({ ...d, revealAt: t + 3600_000 }, 'monsieur', t).hidden).toBe(true);
  });
});

describe('synchronisation par le canal chiffré, dans les deux sens', () => {
  it('madame → monsieur → madame ; secret présent dans le fichier déchiffré, absent du .ics ; rejeu sans doublon', async () => {
    const key = await makeBaseKey('une phrase très secrète du couple');
    const mS = await open();
    const nS = await open();
    const M = new CoupleRepo(mS, 'madame', () => T0);
    const N = new CoupleRepo(nS, 'monsieur', () => T0 + 5000);
    const r = rdv();
    await M.save(r);
    await M.save(note());
    const f1 = await M.buildSync(key, small);
    expect(Buffer.from(await f1.arrayBuffer()).includes(Buffer.from('lingerie'))).toBe(false); // chiffré
    expect(await (await openShare(f1, key, 'monsieur')).body.text()).toContain(SECRET); // déchiffré : le secret y est
    const deps = (store: MediaStore, edition: 'madame' | 'monsieur') => ({ store, base: key, edition, estimate: roomy });
    const p = await receiveFile(f1, deps(nS, 'monsieur'));
    expect(await p.commit()).toMatch(/2 ajoutés/);
    expect((await nS.listCouple()).filter((i) => !i.deleted)).toHaveLength(2);
    expect(await (await receiveFile(f1, deps(nS, 'monsieur'))).commit()).toMatch(/Déjà à jour/); // rejeu
    expect(await nS.listCouple()).toHaveLength(2);
    // monsieur modifie, supprime la note ; renvoie
    const rn = (await nS.listCouple()).find((i) => i.kind === 'rdv')! as RdvItem;
    await N.save(edit(rn, { ...rn.d, place: 'Bistrot' }, 'monsieur', T0 + 5000));
    await N.remove((await nS.listCouple()).find((i) => i.kind === 'note')!);
    const f2 = await N.buildSync(key, small);
    expect(await (await receiveFile(f2, deps(mS, 'madame'))).commit()).toMatch(/1 modifié, 1 supprimé/);
    const back = await mS.listCouple();
    expect((back.find((i) => i.kind === 'rdv') as RdvItem).d.place).toBe('Bistrot');
    expect(back.find((i) => i.kind === 'note')!.deleted).toBe(true);
    // son propre fichier est refusé
    await expect(receiveFile(f2, deps(nS, 'monsieur'))).rejects.toThrow(/propre téléphone/);
    // le .ics produit depuis le fichier déchiffré ne contient pas le titre secret
    const got = (await mS.listCouple()).find((i) => i.kind === 'rdv') as RdvItem;
    expect(buildIcs(got.id, got.d, { alarmMin: 60, now: T0 })).not.toContain('lingerie');
  });

  it('conflit détecté après deux modifications croisées, puis tranché et propagé', async () => {
    const key = await makeBaseKey('une phrase très secrète du couple');
    const mS = await open();
    const nS = await open();
    const M = new CoupleRepo(mS, 'madame', () => T0 + 1000);
    const N = new CoupleRepo(nS, 'monsieur', () => T0 + 2000);
    const dep = (s: MediaStore, e: 'madame' | 'monsieur') => ({ store: s, base: key, edition: e, estimate: roomy });
    await M.save(rdv());
    await (await receiveFile(await M.buildSync(key, small), dep(nS, 'monsieur'))).commit();
    const mine = (await mS.listCouple())[0] as RdvItem;
    const theirs = (await nS.listCouple())[0] as RdvItem;
    await M.save(edit(mine, { ...mine.d, place: 'A' }, 'madame', T0 + 1000));
    await N.save(edit(theirs, { ...theirs.d, place: 'B' }, 'monsieur', T0 + 2000));
    expect(await (await receiveFile(await M.buildSync(key, small), dep(nS, 'monsieur'))).commit()).toMatch(/1 conflit/);
    expect(await (await receiveFile(await N.buildSync(key, small), dep(mS, 'madame'))).commit()).toMatch(/1 conflit/);
    const cm = (await mS.listCouple())[0];
    const cn = (await nS.listCouple())[0];
    expect(cm.conflicts).toHaveLength(1);
    expect(cn.conflicts).toHaveLength(1);
    const fixed = resolve(cm, cm.conflicts[0], 'madame', T0 + 9000);
    await M.save(fixed);
    expect(await (await receiveFile(await M.buildSync(key, small), dep(nS, 'monsieur'))).commit()).toMatch(/1 modifié/);
    expect((await nS.listCouple())[0].conflicts).toHaveLength(0);
  });
});

describe('IndexedDB v3 → v4 sans perte', () => {
  it('une base v3 remplie est migrée : tous les anciens magasins intacts, nouveau magasin « couple »', async () => {
    expect(DB_VERSION).toBe(5);
    const factory = new IDBFactory();
    // base v3 telle que livrée par la tranche 6
    await new Promise<void>((res, rej) => {
      const q = factory.open('calendrier-boudoir', 3);
      q.onupgradeneeded = () => {
        const db = q.result;
        db.createObjectStore('media', { keyPath: 'id' }).createIndex('month', 'month');
        db.createObjectStore('meta');
        db.createObjectStore('blur', { keyPath: 'month' });
        db.createObjectStore('album', { keyPath: 'id' });
        db.createObjectStore('inbox', { keyPath: 'id' });
        db.createObjectStore('outbox', { keyPath: 'id' });
      };
      q.onsuccess = () => {
        const db = q.result;
        const t = db.transaction(['media', 'meta', 'album', 'inbox', 'outbox'], 'readwrite');
        t.objectStore('media').put({ id: 'm1', month: 3, order: 0, cover: true, origin: 'client', kind: 'photo', mime: 'image/png', size: 4, blob: new Blob(['abcd']), poster: null, caption: 'légende', crop: null, addedAt: 1 });
        t.objectStore('meta').put({ ok: 1 }, 'share-seq');
        t.objectStore('album').put({ id: 'a1', origin: 'album', from: 'madame', kind: 'photo', mime: 'image/png', size: 3, blob: new Blob(['xyz']), poster: null, modified: 1, receivedAt: 1 });
        t.objectStore('inbox').put({ id: 'i1', from: 'madame', text: 'bonjour', notBefore: null, modified: 1, receivedAt: 1, state: 'pending' });
        t.objectStore('outbox').put({ id: 'o1', text: 'coucou', notBefore: null, modified: 1, state: 'scheduled' });
        t.oncomplete = () => (db.close(), res());
        t.onerror = () => rej(t.error);
      };
    });
    const s = await MediaStore.open({ factory });
    expect((await s.listMonth(3))[0].caption).toBe('légende');
    expect(await s.getMeta('share-seq')).toEqual({ ok: 1 });
    expect((await s.listAlbum())[0].id).toBe('a1');
    expect((await s.listInbox())[0].text).toBe('bonjour');
    expect((await s.listOutbox())[0].text).toBe('coucou');
    expect(await s.usage()).toBe(7);
    expect(await s.listCouple()).toEqual([]);
    await s.putCouple([note()]);
    expect(await s.listCouple()).toHaveLength(1);
    s.close();
    expect((await (await MediaStore.open({ factory })).listCouple())).toHaveLength(1); // réouverture : persisté
  });
});

describe('masquage rapide : double tape à deux doigts', () => {
  it('deux tapes brèves à deux doigts déclenchent ; un doigt, un seul tape, une tape longue ou trop espacée non', async () => {
    const { DoubleTwoFingerTap } = await import('../src/ui/quickhide.ts');
    let n = 0;
    const g = new DoubleTwoFingerTap(() => n++);
    const tap = (t: number, fingers = 2, dur = 100) => { for (let i = 1; i <= fingers; i++) g.down(i, t); g.up(fingers - 1 === 0 ? 0 : 1, t + dur / 2); g.up(0, t + dur); };
    tap(0); expect(n).toBe(0);
    tap(300); expect(n).toBe(1);
    tap(2000, 1); tap(2200, 1); expect(n).toBe(1); // un doigt
    tap(4000); tap(5000); expect(n).toBe(1); // trop espacées (> 600 ms)
    tap(7000, 2, 600); tap(7700); expect(n).toBe(1); // première tape trop longue
    tap(9000); tap(9250); expect(n).toBe(2);
  });
});

describe('envoi : taille, pierres tombales anciennes, usage()', () => {
  it('pierres tombales de plus de 180 jours non envoyées ; trop d’éléments : message clair', async () => {
    const s = await open();
    const key = await makeBaseKey('une phrase secrète assez longue pour le test');
    const old = tombstone(rdv(), 'madame', T0);
    const fresh = tombstone(rdv({ date: '2027-03-07' }), 'madame', T0 + 150 * 86_400_000);
    await s.putCouple([old, fresh, rdv({ date: '2027-03-08' })]);
    const repo = new CoupleRepo(s, 'madame', () => T0 + 200 * 86_400_000);
    const blob = await repo.buildSync(key, small);
    expect(blob.size).toBeGreaterThan(0);
    const many = Array.from({ length: 2001 }, (_, i) => note(T0 + i));
    await s.putCouple(many);
    await expect(repo.buildSync(key, small)).rejects.toThrow(/trop d’éléments/);
  });
  it('usage() compte le partage en attente', async () => {
    const s = await open();
    expect(await s.usage()).toBe(0);
    await s.setMeta('pending-share', new Blob([new Uint8Array(1234)]));
    expect(await s.usage()).toBe(1234);
  });
});
