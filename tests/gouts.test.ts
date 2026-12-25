import { IDBFactory } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
import { ambianceAvailable } from '../src/jeux/engine.ts';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cardOfDay, drawNext } from '../src/jeux/engine.ts';
import type { Card } from '../src/jeux/schema.ts';
import { pickPairs } from '../src/defis/engine.ts';
import type { Pair } from '../src/defis/schema.ts';
import {
  applyBody, buildBody, clearVote, dismissLower, emptyGouts, isExcluded, isFavorite, isSpecialDay, keyOf, parseBody, pickerFor, putAside, recordPass, refuseTag, restoreTag, sanitizeGouts, setVote,
  shouldSuggestLower, tagProposals, weightOf,
} from '../src/gouts/engine.ts';
import { buildGoutsFile, loadGouts, saveGouts } from '../src/gouts/store.ts';
import { catalog, defiKey } from '../src/gouts/catalog.ts';
import { DB_VERSION, MediaStore } from '../src/media/db.ts';
import { openShare, receiveFile } from '../src/share/channel.ts';
import { makeBaseKey } from '../src/share/crypto.ts';

const ROOT = join(import.meta.dirname, '..');
const T = 1_700_000_000_000;
const roomy = async () => ({ usage: 0, quota: 100e9 });
const small = { blockLog2: 12 } as const;
const card = (n: number, tags: string[] = [], niveau: 1 | 2 | 3 = 1): Card => ({ id: `c-${String(n).padStart(3, '0')}`, texte: `texte ${n}`, niveau, tags });

describe('goûts : règles du consentement', () => {
  it('le « pas pour nous » d’un seul exclut pour les deux ; ♥ des deux = favori ; bof ne l’exclut pas', () => {
    const st = emptyGouts();
    const k = keyOf('carte', 'c-001');
    expect(isExcluded(st, k, [])).toBe(false);
    setVote(st, k, 'non', [], T);
    expect(isExcluded(st, k, [])).toBe(true);
    // Le non de l'AUTRE seul suffit aussi.
    const st2 = emptyGouts();
    st2.theirs[k] = 'non';
    expect(isExcluded(st2, k, [])).toBe(true);
    // Favori : les deux ♥.
    const st3 = emptyGouts();
    setVote(st3, k, 'love', [], T);
    expect(isFavorite(st3, k)).toBe(false);
    st3.theirs[k] = 'love';
    expect(isFavorite(st3, k)).toBe(true);
    // bof : pas exclu, moins souvent.
    setVote(st3, k, 'bof', [], T);
    expect(isExcluded(st3, k, [])).toBe(false);
    expect(weightOf(st3, k, [])).toBeLessThan(1.5);
    expect(weightOf(emptyGouts(), k, [])).toBe(1);
    expect(weightOf(st3, k, [])).toBeGreaterThanOrEqual(0.25);
  });

  it('un élément exclu ne sort jamais : aucun tirage sur 400, cycles complets compris', () => {
    const st = emptyGouts();
    const cards = Array.from({ length: 10 }, (_, i) => card(i));
    setVote(st, keyOf('carte', 'c-003'), 'non', [], T);
    st.theirs[keyOf('carte', 'c-007')] = 'non';
    const pk = pickerFor<Card>(st, 'carte');
    const pool = cards.filter(pk.ok);
    expect(pool).toHaveLength(8);
    let used: string[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const d = drawNext(pool, used, Math.random, pk.w)!;
      used = d.used;
      seen.add(d.card.id);
    }
    expect(seen.has('c-003')).toBe(false);
    expect(seen.has('c-007')).toBe(false);
    expect(seen.size).toBe(8); // tout le reste revient : la rotation est inchangée
  });

  it('rotation : aucune répétition avant d’avoir fait le tour, même avec des ♥', () => {
    const st = emptyGouts();
    const cards = Array.from({ length: 6 }, (_, i) => card(i));
    setVote(st, 'carte:c-001', 'love', [], T);
    st.theirs['carte:c-001'] = 'love';
    const pk = pickerFor<Card>(st, 'carte');
    let used: string[] = [];
    const firstRound: string[] = [];
    for (let i = 0; i < 6; i++) {
      const d = drawNext(cards, used, Math.random, pk.w)!;
      used = d.used;
      firstRound.push(d.card.id);
    }
    expect(new Set(firstRound).size).toBe(6);
  });

  it('♥ revient plus souvent, bof moins souvent (pondération seulement)', () => {
    const st = emptyGouts();
    const cards = [card(1), card(2), card(3)];
    setVote(st, 'carte:c-001', 'love', [], T);
    setVote(st, 'carte:c-003', 'bof', [], T);
    const pk = pickerFor<Card>(st, 'carte');
    let seed = 7;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const n: Record<string, number> = { 'c-001': 0, 'c-002': 0, 'c-003': 0 };
    for (let i = 0; i < 3000; i++) n[drawNext(cards, [], rng, pk.w)!.card.id]++;
    expect(n['c-001']).toBeGreaterThan(n['c-002']);
    expect(n['c-002']).toBeGreaterThan(n['c-003']);
    expect(n['c-003']).toBeGreaterThan(0); // jamais exclu
  });

  it('étiquettes : après 3 « pas pour nous » l’app PROPOSE, rien n’est exclu sans accord', () => {
    const st = emptyGouts();
    for (let i = 1; i <= 3; i++) {
      expect(tagProposals(st)).toEqual([]);
      setVote(st, keyOf('carte', `c-00${i}`), 'non', ['massage'], T);
    }
    expect(tagProposals(st)).toEqual(['massage']);
    // Pas d'exclusion silencieuse : une 4e carte « massage » jamais votée reste jouable.
    expect(isExcluded(st, 'carte:c-009', ['massage'])).toBe(false);
    putAside(st, 'massage', T);
    expect(isExcluded(st, 'carte:c-009', ['massage'])).toBe(true);
    expect(tagProposals(st)).toEqual([]);
    restoreTag(st, 'massage', T);
    expect(isExcluded(st, 'carte:c-009', ['massage'])).toBe(false);
    expect(tagProposals(st)).toEqual([]); // restauré : pas re-proposé aussitôt
    const st2 = emptyGouts();
    for (let i = 1; i <= 3; i++) setVote(st2, keyOf('carte', `c-00${i}`), 'non', ['bain'], T);
    refuseTag(st2, 'bain', T);
    expect(tagProposals(st2)).toEqual([]);
  });

  it('étiquette mise de côté par l’autre : exclusion aussi, sans que son choix soit lisible ici', () => {
    const st = emptyGouts();
    st.theirsAside = ['photo'];
    expect(isExcluded(st, 'carte:c-001', ['photo'])).toBe(true);
  });

  it('jamais de montée automatique : seulement une proposition de redescendre, plancher au niveau 1', () => {
    const st = emptyGouts();
    for (let i = 0; i < 20; i++) recordPass(st, 1, T);
    expect(shouldSuggestLower(st, 1)).toBe(false);
    for (let i = 0; i < 5; i++) recordPass(st, 3, T);
    expect(shouldSuggestLower(st, 3)).toBe(false);
    recordPass(st, 3, T);
    expect(shouldSuggestLower(st, 3)).toBe(true);
    dismissLower(st, 3, T);
    expect(shouldSuggestLower(st, 3)).toBe(false);
    // Aucune API ne monte le niveau : le moteur n'exporte rien qui touche au piment.
    const src = readFileSync(join(ROOT, 'src/gouts/engine.ts'), 'utf8');
    expect(src).not.toMatch(/\.piment|piment\s*[:=]/);
  });

  it('corriger : retirer son vote remet l’élément en jeu (si l’autre n’a pas dit non)', () => {
    const st = emptyGouts();
    setVote(st, 'carte:c-001', 'non', [], T);
    clearVote(st, 'carte:c-001', T);
    expect(isExcluded(st, 'carte:c-001', [])).toBe(false);
  });
});

describe('goûts : cartes du jour', () => {
  const cards = Array.from({ length: 12 }, (_, i) => card(i, [], 2));
  it('sans préférence : identique au comportement d’origine', () => {
    for (const d of ['2027-01-01', '2027-03-05', '2028-02-29']) for (const sk of [0, 1, 5]) {
      const pool = [...cards].sort((a, b) => a.id.localeCompare(b.id));
      const epoch = Math.round((new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)), 12).getTime() - new Date(2024, 0, 1, 12).getTime()) / 86_400_000);
      expect(cardOfDay(cards, 2, d, sk)).toBe(pool[(((epoch + sk) % 12) + 12) % 12]);
    }
  });
  it('exclu : jamais proposé ; stable dans la journée', () => {
    const st = emptyGouts();
    setVote(st, 'carte:c-004', 'non', [], T);
    const pk = pickerFor<Card>(st, 'carte');
    for (let day = 1; day <= 28; day++) {
      const d = `2027-02-${String(day).padStart(2, '0')}`;
      const a = cardOfDay(cards, 2, d, 0, { ok: pk.ok, w: pk.w });
      expect(a?.id).not.toBe('c-004');
      expect(cardOfDay(cards, 2, d, 0, { ok: pk.ok, w: pk.w })).toBe(a);
    }
  });
  it('un ♥ revient plus souvent, un bof moins, sur un an ; tout le paquet reste joué', () => {
    const st = emptyGouts();
    setVote(st, 'carte:c-001', 'love', [], T);
    st.theirs['carte:c-001'] = 'love';
    setVote(st, 'carte:c-002', 'bof', [], T);
    const pk = pickerFor<Card>(st, 'carte');
    const n = new Map<string, number>();
    for (let i = 0; i < 365; i++) {
      const c = cardOfDay(cards, 2, new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10), 0, { ok: pk.ok, w: pk.w })!;
      n.set(c.id, (n.get(c.id) ?? 0) + 1);
    }
    expect(n.get('c-001')!).toBeGreaterThan(n.get('c-005')!);
    expect(n.get('c-002')!).toBeLessThan(n.get('c-005')!);
    expect(n.size).toBe(12);
  });
  it('dates qui comptent : Saint-Valentin ou anniversaire → un de MES ♥ est proposé', () => {
    expect(isSpecialDay('2027-02-14', [])).toBe(true);
    expect(isSpecialDay('2027-06-10', ['2020-06-10'])).toBe(true);
    expect(isSpecialDay('2020-06-10', ['2020-06-10'])).toBe(false); // le jour même de l'événement, pas un anniversaire
    expect(isSpecialDay('2027-06-11', ['2020-06-10'])).toBe(false);
    const st = emptyGouts();
    setVote(st, 'carte:c-006', 'love', [], T);
    const pk = pickerFor<Card>(st, 'carte');
    expect(cardOfDay(cards, 2, '2027-02-14', 0, { ok: pk.ok, w: pk.w, fav: pk.lovedByMe, special: true })?.id).toBe('c-006');
    expect(cardOfDay(cards, 2, '2027-02-14', 0, { ok: pk.ok, w: pk.w, fav: pk.lovedByMe, special: false })).toBeTruthy();
  });
});

describe('goûts : défis', () => {
  const bank = Array.from({ length: 8 }, (_, i): Pair => ({ id: `dc-00${i}`, niveau: 1, theme: `thème ${i}`, mission_monsieur: 'm', mission_madame: 'f', revelation: 'r', moment: 'soiree', duree_prevue: '1 h', tags: i < 4 ? ['massage'] : ['cuisine'], indice_neutre_monsieur: 'a', indice_neutre_madame: 'b' }));
  it('un défi écarté (par thème) ou d’une étiquette mise de côté ne sort jamais', () => {
    const st = emptyGouts();
    setVote(st, defiKey('thème 5'), 'non', [], T);
    st.theirs[defiKey('thème 6')] = 'non';
    putAside(st, 'massage', T);
    const pk = pickerFor<Pair>(st, 'defi', (p) => defiKey(p.theme));
    const pool = bank.filter(pk.ok);
    expect(pool.map((p) => p.theme)).toEqual(['thème 4', 'thème 7']);
    for (let i = 0; i < 100; i++) expect(pickPairs(pool, [], 2, Math.random, pk.w).every((p) => pool.includes(p))).toBe(true);
  });
  it('le catalogue couvre cartes et défis et les thèmes sont des clés distinctes', () => {
    const c = catalog();
    expect([...c.keys()].filter((k) => k.startsWith('defi:')).length).toBe(299);
    expect([...c.keys()].filter((k) => k.startsWith('carte:')).length).toBeGreaterThan(1000);
  });
});

describe('goûts : état sur le téléphone, canal chiffré, effacement', () => {
  it('sanitize : valeurs abîmées écartées, clés piégées refusées', () => {
    const st = sanitizeGouts({ mine: { 'carte:ok': { v: 'love', tags: ['massage', 'BAD TAG'], at: 3 }, 'x:y': { v: 'love' }, '__proto__': { v: 'non' }, 'carte:z': { v: 'zzz' } }, theirs: { 'defi:a': 'non', 'carte:b': 5 }, aside: ['bain', 7], passes: { 1: -4, 2: 3.5, 3: 9 } });
    expect(Object.keys(st.mine)).toEqual(['carte:ok']);
    expect(st.mine['carte:ok'].tags).toEqual(['massage']);
    expect(st.theirs).toEqual({ 'defi:a': 'non' });
    expect(st.aside).toEqual(['bain']);
    expect(st.passes).toEqual({ 1: 0, 2: 0, 3: 9 });
    expect(sanitizeGouts(null)).toEqual(emptyGouts());
  });

  it('échange chiffré : seuls MES votes voyagent, le non de l’autre arrive et exclut, rejeu sans effet, fichier propre refusé', async () => {
    const key = await makeBaseKey('une phrase très secrète du couple');
    const mS = await MediaStore.open({ factory: new IDBFactory() });
    const nS = await MediaStore.open({ factory: new IDBFactory() });
    const a = emptyGouts();
    setVote(a, 'carte:c-001', 'non', ['massage'], T);
    setVote(a, 'carte:c-002', 'love', [], T);
    a.theirs['carte:c-009'] = 'non'; // vote reçu de l'autre : ne repart JAMAIS
    putAside(a, 'bain', T);
    await saveGouts(mS, a);
    const f = await buildGoutsFile(await loadGouts(mS), 'madame', key, T, small);
    const clear = await (await openShare(f, key, 'monsieur')).body.text();
    expect(JSON.parse(clear)).toEqual({ votes: { 'carte:c-001': 'non', 'carte:c-002': 'love' }, aside: ['bain'] });
    expect(clear).not.toContain('c-009');
    expect(Buffer.from(await f.arrayBuffer()).includes(Buffer.from('c-001'))).toBe(false);
    const deps = { store: nS, base: key, edition: 'monsieur' as const, estimate: roomy };
    expect(await (await receiveFile(f, deps)).commit()).toMatch(/Goûts de l’autre reçus/);
    const b = await loadGouts(nS);
    expect(isExcluded(b, 'carte:c-001', [])).toBe(true); // le non d'un seul exclut
    expect(isExcluded(b, 'carte:c-005', ['bain'])).toBe(true);
    expect(b.mine).toEqual({}); // rien n'est écrit dans MES votes
    expect(await (await receiveFile(f, deps)).commit()).toMatch(/déjà à jour/);
    await expect(receiveFile(f, { ...deps, store: mS, edition: 'madame' })).rejects.toThrow();
  });

  it('réception stricte : format invalide refusé, un fichier plus ancien ne remplace pas un plus récent', () => {
    expect(() => parseBody({ votes: { 'carte:x': 'oui' }, aside: [] })).toThrow();
    expect(() => parseBody({ votes: { '../x': 'non' }, aside: [] })).toThrow();
    expect(() => parseBody({ votes: {}, aside: ['A B'] })).toThrow();
    expect(() => parseBody({ votes: [], aside: [] })).toThrow();
    expect(() => parseBody(null)).toThrow();
    const st = emptyGouts();
    applyBody(st, parseBody({ votes: { 'carte:c-1': 'non' }, aside: [] }), 200);
    expect(applyBody(st, parseBody({ votes: {}, aside: [] }), 100)).toBe(0);
    expect(st.theirs['carte:c-1']).toBe('non');
    applyBody(st, parseBody({ votes: {}, aside: [] }), 300); // l'autre a changé d'avis : le non disparaît
    expect(isExcluded(st, 'carte:c-1', [])).toBe(false);
    expect(buildBody(emptyGouts())).toEqual({ votes: {}, aside: [] });
  });

  it('tout effacer : l’état revient à zéro et les cartes reviennent', async () => {
    const s = await MediaStore.open({ factory: new IDBFactory() });
    const st = emptyGouts();
    setVote(st, 'carte:c-001', 'non', ['bain'], T);
    st.theirs['carte:c-002'] = 'non';
    await saveGouts(s, st);
    expect(isExcluded(await loadGouts(s), 'carte:c-001', [])).toBe(true);
    await saveGouts(s, emptyGouts());
    const after = await loadGouts(s);
    expect(isExcluded(after, 'carte:c-001', [])).toBe(false);
    expect(isExcluded(after, 'carte:c-002', [])).toBe(false);
  });
});

describe('goûts : zéro réseau, aucune IA', () => {
  it('aucun appel réseau ni modèle dans les modules des goûts', () => {
    for (const f of ['src/gouts/engine.ts', 'src/gouts/store.ts', 'src/gouts/catalog.ts', 'src/ui/gouts.ts', 'src/support/report.ts', 'src/support/news.ts', 'src/ui/support.ts']) {
      const src = readFileSync(join(ROOT, f), 'utf8');
      expect(src, f).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|\bimport\(\s*['"]https?:/);
      expect(src, f).not.toMatch(/tensorflow|onnx|transformers|openai|anthropic|LanguageModel|ai\.languageModel/i);
    }
  });
});

describe('IndexedDB : une base v5 remplie reste intacte avec cette version', () => {
  it('base v5 remplie (médias, album, couple, défis, idées, goûts) : rouverte sans perte, version inchangée', async () => {
    expect(DB_VERSION).toBe(5); // aucun nouveau magasin : les goûts vivent dans « meta » ; pas de bascule de version nécessaire
    const factory = new IDBFactory();
    await new Promise<void>((res, rej) => {
      const q = factory.open('calendrier-boudoir', 5);
      q.onupgradeneeded = () => {
        const db = q.result;
        db.createObjectStore('media', { keyPath: 'id' }).createIndex('month', 'month');
        db.createObjectStore('meta');
        db.createObjectStore('blur', { keyPath: 'month' });
        for (const n of ['album', 'inbox', 'outbox', 'couple', 'defimedia']) db.createObjectStore(n, { keyPath: 'id' });
      };
      q.onsuccess = () => {
        const db = q.result;
        const t = db.transaction(['media', 'meta', 'album', 'couple', 'defimedia'], 'readwrite');
        t.objectStore('media').put({ id: 'm1', month: 3, order: 0, cover: true, origin: 'client', kind: 'photo', mime: 'image/png', size: 4, blob: new Blob(['abcd']), poster: null, caption: 'légende', crop: null, addedAt: 1 });
        t.objectStore('media').put({ id: 'm2', month: 3, order: 1, cover: false, origin: 'client', kind: 'photo', mime: 'image/png', size: 2, blob: new Blob(['ab']), poster: null, caption: '', crop: null, addedAt: 2 });
        t.objectStore('media').put({ id: 'm3', month: 11, order: 0, cover: true, origin: 'seance', kind: 'photo', mime: 'image/png', size: 1, blob: new Blob(['a']), poster: null, caption: '', crop: null, addedAt: 3 });
        t.objectStore('meta').put({ me: { level: 2, media: false }, other: null, entries: [], used: [] }, 'defis-state');
        t.objectStore('meta').put({ piment: { madame: 2, monsieur: 1 } }, 'jeux-state');
        t.objectStore('album').put({ id: 'a1', origin: 'album', from: 'madame', kind: 'photo', mime: 'image/png', size: 3, blob: new Blob(['xyz']), poster: null, modified: 1, receivedAt: 1 });
        t.objectStore('couple').put({ id: 'c1', kind: 'note' });
        t.objectStore('defimedia').put({ id: 'd1', entryId: 'e', kind: 'photo', size: 5, blob: new Blob(['12345']), createdAt: 1 });
        t.oncomplete = () => (db.close(), res());
        t.onerror = () => rej(t.error);
      };
    });
    const s = await MediaStore.open({ factory });
    expect((await s.listMonth(3)).map((r) => r.id)).toEqual(['m1', 'm2']);
    expect(await s.monthCounts()).toEqual([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 1, 0]);
    expect((await s.listAlbum())[0].id).toBe('a1');
    expect((await s.listCouple())[0].id).toBe('c1');
    expect(await s.listDefiMedia()).toHaveLength(1);
    expect(await s.usage()).toBe(4 + 2 + 1 + 3 + 5);
    expect(await loadGouts(s)).toEqual(emptyGouts()); // pas encore de goûts : valeurs par défaut, rien d'inventé
    const st = emptyGouts();
    setVote(st, 'carte:c-001', 'love', [], T);
    await saveGouts(s, st);
    s.close();
    const again = await MediaStore.open({ factory });
    expect((await loadGouts(again)).mine['carte:c-001'].v).toBe('love');
    expect(await again.getMeta('jeux-state')).toEqual({ piment: { madame: 2, monsieur: 1 } });
    expect(await again.usage()).toBe(15);
  });
});

describe('goûts : cas limites du dernier audit', () => {
  it('ambiance dont tout est écarté (par l’autre) : non proposée, sans rien révéler de qui', () => {
    const st = emptyGouts();
    const cards = [1, 2, 3].map((n) => ({ ...card(n), ambiance: 'love' }));
    expect(ambianceAvailable('love', 1, cards)).toBe(true);
    for (const c of cards) st.theirs[keyOf('carte', c.id)] = 'non';
    const live = cards.filter(pickerFor<Card>(st, 'carte').ok);
    expect(ambianceAvailable('love', 1, live)).toBe(false);
    expect(drawNext(live, [], Math.random)).toBeNull();
    // Le moteur ne produit aucun total mêlant mes non et ceux de l'autre.
    expect(readFileSync(join(ROOT, 'src/ui/gouts.ts'), 'utf8')).not.toMatch(/total|theirs/);
  });
  it('messages vides neutres (jeux et défis) : jamais « à ce niveau de piment » ni qui a écarté', () => {
    const j = readFileSync(join(ROOT, 'src/ui/jeux.ts'), 'utf8');
    const d = readFileSync(join(ROOT, 'src/ui/defis.ts'), 'utf8');
    expect(j).toContain('Plus rien à tirer ici pour vous deux.');
    expect(d).toContain('Plus rien à tirer ici pour vous deux.');
    expect(j).not.toMatch(/Aucune (carte|idée) à ce niveau/);
    expect(d).not.toContain('Aucun défi disponible');
  });
  it('missions réécrites (dc3-031, 032, 037, 046, 062, 066, 076) : lues seules, rien de l’action de l’autre', () => {
    const items = JSON.parse(readFileSync(join(ROOT, 'content/defis/complices-3.json'), 'utf8')).items as Array<Record<string, string>>;
    for (const id of ['dc3-031', 'dc3-032', 'dc3-037', 'dc3-046', 'dc3-062', 'dc3-066', 'dc3-076']) {
      const it = items.find((x) => x.id === id)!;
      const all = [it.mission_madame, it.indice_neutre_madame, it.indice_neutre_monsieur].join(' ');
      expect(all, id).not.toMatch(/si on te|on te répond|sans lui|laisse les autres|brosser les cheveux|à qui la mérite|outil de séduction|spa à domicile|masseur/i);
      expect(it.mission_madame, id).not.toMatch(/\b(lui|il)\b.*\b(propose|annonce|prépare|lance)/i);
    }
  });
});
