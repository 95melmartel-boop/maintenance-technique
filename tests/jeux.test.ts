import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateContentDir } from '../scripts/lib/content.ts';
import {
  addDays, ambianceAvailable, capLevel, ownLevel, slClamp, slNext, slPrev, caseState, cardOfDay, cashBon, dayOf, drawNext, effectiveLevel, eligible, isExpired, offerBon, qoaDone, qoaGageDone, qoaPass, remaining, soirAnswer,
  soirRevealed, soirVisible, startQoa, validYmd,
} from '../src/jeux/engine.ts';
import { AMBIANCES, DECK_FILES, TAGS, validateAll, validateDeck, type Card, type Deck } from '../src/jeux/schema.ts';
import { buildStateBody, emptyState as emptyDefisState, parseStateBody } from '../src/defis/engine.ts';
import { emptyState, loadState, sanitize, saveState } from '../src/jeux/state.ts';

const DIR = join(import.meta.dirname, '..', 'content', 'jeux');
const load = (): Record<string, Deck> => Object.fromEntries(readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => [f.slice(0, -5), JSON.parse(readFileSync(join(DIR, f), 'utf8')) as Deck]));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

describe('contenus des jeux', () => {
  const files = load();
  it('les 22 fichiers sont présents et valides', () => {
    expect(Object.keys(files).sort()).toEqual([...DECK_FILES].sort());
    expect(validateAll(files)).toEqual([]);
  });
  it('volumes : question ou action ≥ 50/50 par ambiance, ≥ 40 par jeu de la famille, ≥ 15 rôles, ≥ 40 lit et extérieur, ≥ 60 cartes du jour par niveau', () => {
    const qoa = [...files['qoa-romantique-love'].items, ...files['qoa-coquine-hot'].items];
    for (const a of AMBIANCES) for (const t of ['question', 'action']) expect(qoa.filter((c) => c.ambiance === a && c.type === t).length).toBeGreaterThanOrEqual(50);
    for (const f of ['jamais', 'preferes', 'qui-de-nous', 'quiz', 'sellette', 'cinq-secondes', 'vingt-questions', 'jeux-lit', 'jeux-exterieur']) expect(files[f].items.length).toBeGreaterThanOrEqual(40);
    expect(files.roles.items.length).toBeGreaterThanOrEqual(15);
    for (const n of [1, 2, 3]) expect(files['cartes-du-jour'].items.filter((c) => c.niveau === n).length).toBeGreaterThanOrEqual(60);
    expect(files['roue-sorties'].items.length).toBeGreaterThanOrEqual(50);
    expect(files['questions-du-soir'].items.length).toBeGreaterThanOrEqual(40);
    expect(files['bons-amour'].items.length).toBeGreaterThanOrEqual(20);
  });
  it('aucun champ de consentement par carte, tags du vocabulaire, quiz sans doublon texte/question, des sans listes dupliquées', () => {
    for (const [name, d] of Object.entries(files)) {
      expect(Object.keys(d).sort(), name).toEqual(['items', 'meta']);
      for (const c of d.items) {
        expect(Object.keys(c).some((k) => /consent/i.test(k)), `${name} ${c.id}`).toBe(false);
        expect(c.tags.every((t) => (TAGS as readonly string[]).includes(t))).toBe(true);
      }
    }
    expect(files.quiz.items.every((c) => !('question' in c))).toBe(true);
    expect(files.sellette.items.every((c) => c.tags.length >= 1)).toBe(true);
  });
  it('« hot » seulement au niveau 3 ; extérieur sans niveau 3', () => {
    for (const d of Object.values(files)) for (const c of d.items) if (c.ambiance === 'hot') expect(c.niveau).toBe(3);
    expect(files['jeux-exterieur'].items.every((c) => c.niveau < 3)).toBe(true);
  });
  it('ids uniques sur l’ensemble ; cases de l’avent 1..31 et du défi 1..30', () => {
    const ids = Object.values(files).flatMap((d) => d.items.map((c) => c.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(files['avent-coquin'].items.map((c) => c.jour).sort((a, b) => (a as number) - (b as number))).toEqual(Array.from({ length: 31 }, (_, i) => i + 1));
    expect(files['defi-30-jours'].items.length).toBe(30);
  });
});

describe('validation (échec du build)', () => {
  const base = load();
  const bad = (mut: (f: Record<string, Deck>) => void): string[] => {
    const f = clone(base);
    mut(f);
    return validateAll(f);
  };
  it('texte en double', () => expect(bad((f) => { f.jamais.items[1].texte = f.jamais.items[0].texte; }).join()).toMatch(/en double/));
  it('id en double, même entre fichiers', () => {
    expect(bad((f) => { f.jamais.items[1].id = f.jamais.items[0].id; }).join()).toMatch(/id en double/);
    expect(bad((f) => { f.signaux.items[0].id = f.jamais.items[0].id; }).join()).toMatch(/déjà utilisé/);
  });
  it('tag hors vocabulaire, plus de 3 tags, niveau invalide', () => {
    expect(bad((f) => { f.sellette.items[0].tags = ['inconnu']; }).join()).toMatch(/tags invalides/);
    expect(bad((f) => { f.sellette.items[0].tags = ['lit', 'bain', 'danse', 'photo']; }).join()).toMatch(/tags invalides/);
    expect(bad((f) => { f.sellette.items[0].niveau = 4 as never; }).join()).toMatch(/niveau/);
  });
  it('champ de consentement interdit, doublon texte/question du quiz', () => {
    expect(bad((f) => { f.jamais.items[0].consentement = true; }).join()).toMatch(/consent/);
    expect(bad((f) => { f.quiz.items[0].question = f.quiz.items[0].texte; }).join()).toMatch(/question/);
  });
  it('« hot » hors niveau 3 refusée', () => expect(bad((f) => { f['qoa-coquine-hot'].items.find((c) => c.ambiance === 'hot')!.niveau = 2; }).join()).toMatch(/hot/));
  it('extérieur : rien de sexuel ni de dénudé', () => {
    expect(bad((f) => { f['jeux-exterieur'].items[0].texte = 'Un strip-tease discret au restaurant.'; }).join()).toMatch(/public/);
    expect(bad((f) => { f['jeux-exterieur'].items[0].niveau = 3; }).join()).toMatch(/niveau 1 ou 2/);
  });
  it('fichier manquant, inconnu, volume insuffisant', () => {
    expect(bad((f) => { delete f.roles; }).join()).toMatch(/roles.json : fichier manquant/);
    expect(validateDeck('defis-media', base.jamais)).toEqual([expect.stringMatching(/inconnu/)]);
    expect(bad((f) => { f.jamais.items.length = 10; }).join()).toMatch(/au moins 40/);
    expect(bad((f) => { f['qoa-romantique-love'].items = f['qoa-romantique-love'].items.filter((c) => !(c.ambiance === 'love' && c.type === 'action')).slice(); }).join()).toMatch(/action\(s\) pour « love »/);
  });
  it('le build échoue sur un dossier invalide, passe sur le vrai', () => {
    expect(validateContentDir(DIR)).toEqual([]);
    const tmp = mkdtempSync(join(tmpdir(), 'cb-content-'));
    try {
      cpSync(DIR, tmp, { recursive: true });
      expect(validateContentDir(tmp)).toEqual([]);
      writeFileSync(join(tmp, 'jamais.json'), '{ pas du json');
      expect(validateContentDir(tmp).join()).toMatch(/JSON invalide/);
      writeFileSync(join(tmp, 'jamais.json'), readFileSync(join(DIR, 'jamais.json')));
      writeFileSync(join(tmp, 'defis-media.json'), readFileSync(join(DIR, 'jamais.json')));
      expect(validateContentDir(tmp).join()).toMatch(/inconnu/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('moteur', () => {
  const pool = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}` }));
  const seeded = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  it('niveau de piment = le plus bas des deux ; hot réservée au niveau 3', () => {
    expect(effectiveLevel(3, 1)).toBe(1);
    expect(effectiveLevel(2, 3)).toBe(2);
    const cards = [{ id: 'a', niveau: 3, ambiance: 'hot' }, { id: 'b', niveau: 1, ambiance: 'love' }, { id: 'c', niveau: 2, ambiance: 'coquine' }] as unknown as Card[];
    expect(ambianceAvailable('hot', 2, cards)).toBe(false);
    expect(ambianceAvailable('hot', 3, cards)).toBe(true);
    expect(ambianceAvailable('coquine', 1, cards)).toBe(false);
    expect(eligible(cards, 2).map((c) => c.id)).toEqual(['b', 'c']);
  });
  it('aucune répétition tant que le paquet n’est pas épuisé, puis nouveau tour', () => {
    for (const seed of [1, 7, 42, 99]) {
      const rng = seeded(seed);
      let used: string[] = [];
      const seen: string[] = [];
      for (let i = 0; i < pool.length; i++) {
        const d = drawNext(pool, used, rng)!;
        expect(d.cycled).toBe(false);
        expect(seen).not.toContain(d.card.id);
        seen.push(d.card.id);
        used = d.used;
      }
      expect(remaining(pool, used)).toBe(0);
      const d = drawNext(pool, used, rng)!;
      expect(d.cycled).toBe(true);
      expect(d.card.id).not.toBe(seen[seen.length - 1]);
      expect(d.used).toEqual([d.card.id]);
    }
  });
  it('paquet vide : null ; paquet d’une carte : répète sans boucler', () => {
    expect(drawNext([], [])).toBeNull();
    expect(drawNext([{ id: 'x' }], ['x'])!.card.id).toBe('x');
  });
  it('question ou action : tirage au sort, points, joker puis gage doux', () => {
    expect(startQoa('love', () => 0.1).turn).toBe('madame');
    expect(startQoa('love', () => 0.9).turn).toBe('monsieur');
    let g = startQoa('love', () => 0.1);
    g = qoaDone(g);
    expect(g.points).toEqual({ madame: 1, monsieur: 0 });
    expect(g.turn).toBe('monsieur');
    let r = qoaPass(g);
    expect(r.gage).toBe(false);
    expect(r.game.turn).toBe('madame');
    expect(r.game.joker.monsieur).toBe(false);
    g = qoaDone(r.game); // madame réussit, au tour de monsieur qui n'a plus de joker
    expect(g.turn).toBe('monsieur');
    r = qoaPass(g);
    expect(r.gage).toBe(true); // plus de joker : gage doux
    expect(r.game.turn).toBe('monsieur');
    expect(qoaGageDone(r.game).turn).toBe('madame');
    expect(qoaPass(qoaGageDone(r.game)).gage).toBe(false); // le joker de madame est encore là
  });
  it('dates : jour d’un parcours, cases futures, trop brûlantes', () => {
    expect(dayOf('2026-12-01', '2026-12-01')).toBe(1);
    expect(dayOf('2026-12-01', '2026-12-18')).toBe(18);
    expect(dayOf('2026-12-10', '2026-12-09')).toBe(0);
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(validYmd('2026-02-30')).toBe(false);
    expect(caseState({ jour: 5, niveau: 1 }, 4, 3)).toBe('futur');
    expect(caseState({ jour: 5, niveau: 3 }, 5, 2)).toBe('trop-brulante');
    expect(caseState({ jour: 5, niveau: 2 }, 9, 2)).toBe('ouverte');
  });
  it('carte du jour : stable dans la journée, change le lendemain, passer donne une autre', () => {
    const cards = Array.from({ length: 60 }, (_, i) => ({ id: `d${String(i).padStart(3, '0')}`, niveau: 2, texte: String(i), tags: [] })) as Card[];
    const a = cardOfDay(cards, 2, '2026-12-18')!;
    expect(cardOfDay(cards, 2, '2026-12-18')!.id).toBe(a.id);
    expect(cardOfDay(cards, 2, '2026-12-19')!.id).not.toBe(a.id);
    expect(cardOfDay(cards, 2, '2026-12-18', 1)!.id).not.toBe(a.id);
    expect(cardOfDay(cards, 3, '2026-12-18')).toBeNull();
    expect(new Set(Array.from({ length: 60 }, (_, i) => cardOfDay(cards, 2, addDays('2026-01-01', i))!.id)).size).toBe(60);
  });
  it('bons d’amour : offrir, encaisser une seule fois, expiration', () => {
    let n = 0;
    let l = offerBon([], { id: 'bon-001', validite_jours: 10 }, 'madame', '2026-12-01', () => `b${++n}`);
    expect(l[0].expires).toBe('2026-12-11');
    l = cashBon(l, 'b1', '2026-12-05');
    expect(l[0].cashedOn).toBe('2026-12-05');
    l = cashBon(l, 'b1', '2026-12-06');
    expect(l[0].cashedOn).toBe('2026-12-05');
    const e = offerBon([], { id: 'bon-002', validite_jours: 1 }, 'monsieur', '2026-12-01', () => 'x');
    expect(isExpired(e[0], '2026-12-03')).toBe(true);
    expect(cashBon(e, 'x', '2026-12-03')[0].cashedOn).toBeNull();
  });
  it('question du soir : réponses cachées tant que les deux n’ont pas répondu', () => {
    let s = { qid: 'qs-001', date: '2026-12-18', answers: {} };
    s = soirAnswer(s, 'madame', '  Un secret  ');
    expect(soirRevealed(s)).toBe(false);
    expect(soirVisible(s)).toEqual({});
    expect(JSON.stringify(soirVisible(s))).not.toContain('secret');
    s = soirAnswer(s, 'monsieur', '   ');
    expect(soirRevealed(s)).toBe(false);
    s = soirAnswer(s, 'monsieur', 'Moi aussi');
    expect(soirRevealed(s)).toBe(true);
    expect(soirVisible(s)).toEqual({ madame: 'Un secret', monsieur: 'Moi aussi' });
  });
});

describe('état persistant', () => {
  it('valeurs par défaut et assainissement d’un état abîmé', () => {
    expect(sanitize(undefined)).toEqual(emptyState());
    const s = sanitize({ piment: { madame: 9, monsieur: 3 }, used: { a: ['x', 4], b: 'nope' }, bons: [{ id: 1 }], defi: { start: 'pas une date', faits: [1, 99, 'x'] }, skips: { '2026-12-18': 2, bad: 3 } });
    expect(s.piment).toEqual({ madame: 1, monsieur: 3 });
    expect(s.used).toEqual({ a: ['x'] });
    expect(s.bons).toEqual([]);
    expect(s.defi).toEqual({ start: null, faits: [1] });
    expect(s.skips).toEqual({ '2026-12-18': 2 });
  });
  it('aller-retour en base', async () => {
    const m = new Map<string, unknown>();
    const store = { getMeta: async (k: string) => m.get(k) as never, setMeta: async (k: string, v: unknown) => void m.set(k, JSON.parse(JSON.stringify(v))) };
    const s = emptyState();
    s.piment.madame = 3;
    s.used['qoa|love|action'] = ['qoa-rl-001'];
    await saveState(store, s);
    expect(await loadState(store)).toEqual(s);
  });
});

describe('niveau 4 « Sans limite »', () => {
  const files = load();
  const sl = files['qoa-sans-limite'].items as Array<Card & { type: string; etape?: number; ambiance: string; lieu_prive?: boolean; audacieux?: boolean }>;
  const la = files['qoa-lieux-audacieux'].items as typeof sl;
  const actions = sl.filter((c) => c.type === 'action');
  const questions = sl.filter((c) => c.type === 'question');

  it('au moins 200 questions de niveau 4 (fichier principal + lieux audacieux) et 100 actions, étapes 1 à 100 dans l’ordre', () => {
    expect(questions.length + la.filter((c) => c.type === 'question').length).toBeGreaterThanOrEqual(200);
    expect(questions).toHaveLength(170);
    expect(actions).toHaveLength(100);
    expect(actions.map((c) => c.etape)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
    expect(sl.every((c) => c.niveau === 4 && c.ambiance === 'sans-limite' && c.lieu_prive === true)).toBe(true);
    expect(la.every((c) => c.niveau === 4 && c.audacieux === true && c.lieu_prive === true)).toBe(true);
    expect(la.filter((c) => c.type === 'action')).toHaveLength(20);
    expect(questions.every((c) => c.etape === undefined)).toBe(true);
    expect(actions[99].texte).toMatch(/On continue à jouer, ou on recommence/);
  });
  it('le niveau 4 n’existe que dans ses deux fichiers ; extérieur, cartes du jour et défis sans niveau 4', () => {
    for (const [name, d] of Object.entries(files)) if (!['qoa-sans-limite', 'qoa-lieux-audacieux'].includes(name)) expect(d.items.every((c) => c.niveau >= 1 && c.niveau <= 3), name).toBe(true);
    const bad = clone(files);
    (bad['jeux-exterieur'].items[0] as Card).niveau = 4;
    expect(validateAll(bad).join('\n')).toMatch(/jeux-exterieur\.json.*niveau/);
    const bad2 = clone(files);
    (bad2['cartes-du-jour'].items[0] as Card).niveau = 4;
    expect(validateAll(bad2).join('\n')).toMatch(/cartes-du-jour\.json/);
  });
  it('mots-clés dangereux, attache sans mot d’arrêt, niveau ou étape invalides : build refusé', () => {
    const mutate = (fn: (items: Card[]) => void) => { const f = clone(files); fn(f['qoa-sans-limite'].items); return validateAll(f).join('\n'); };
    for (const w of ['pendant son sommeil', 'dans la voiture', 'sur la plage', 'dans un parking', 'dans l’ascenseur', 'au restaurant', 'sur le balcon', 'jusqu’à l’étranglement', 'avec un tiers', 'en public', 'tu la filmes en vidéo', 'tu m’enregistres']) {
      expect(mutate((it) => { it[5].texte = `Une carte ${w} ici.`; }), w).toMatch(/mot interdit/);
    }
    expect(mutate((it) => { it[120].texte = 'Attache les poignets de l’autre avec une écharpe.'; })).toMatch(/mot d’arrêt/);
    expect(mutate((it) => { it[0].niveau = 3; })).toMatch(/niveau 4/);
    expect(mutate((it) => { (it[200] as Card & { etape: number }).etape = 7; })).toMatch(/etape/);
    expect(mutate((it) => { it.pop(); })).toMatch(/270|100/);
    expect(mutate((it) => { delete (it[3] as Record<string, unknown>).lieu_prive; })).toMatch(/lieu_prive/);
    expect(mutate((it) => { (it[3] as Record<string, unknown>).a_la_maison = true; })).toMatch(/a_la_maison/);
  });
  it('lieux audacieux : questions en paroles seulement ; actions en lieu privé, jamais public ; voiture à l’arrêt seulement', () => {
    const mut = (fn: (it: Array<Record<string, unknown>>) => void) => { const f = clone(files); fn(f['qoa-lieux-audacieux'].items as unknown as Array<Record<string, unknown>>); return validateAll(f).join('\n'); };
    const iq = la.findIndex((c) => c.type === 'question');
    const ia = la.findIndex((c) => c.type === 'action');
    expect(mut((it) => { it[iq].texte = 'Embrasse-moi maintenant dans le salon, tout de suite.'; })).toMatch(/fantasme ou récit/);
    expect(mut((it) => { it[iq].texte = 'Imagine une scène avec un tiers qui nous regarde.'; })).toMatch(/mot interdit/);
    for (const w of ['sur la plage', 'dans l’ascenseur', 'au restaurant', 'dans un parking', 'dans les toilettes', 'au cinéma']) expect(mut((it) => { it[ia].texte = `Dans un jardin clos, à l’abri des regards, mais ${w}.`; }), w).toMatch(/public|interdit/);
    expect(mut((it) => { it[ia].texte = 'Faites l’amour sur le canapé.'; })).toMatch(/lieu privé/);
    expect(mut((it) => { it[ia].texte = 'Dans une voiture garée dans le garage fermé, embrassez-vous.'; })).toMatch(/à l’arrêt/);
    expect(mut((it) => { it[ia].texte = 'Dans une voiture à l’arrêt dans le garage fermé, moteur éteint, embrassez-vous.'; })).toBe('');
    expect(mut((it) => { it[ia].texte = 'Dans une voiture en roulant, dans le garage fermé.'; })).toMatch(/mot interdit/);
    expect(mut((it) => { delete it[ia].audacieux; })).toMatch(/audacieux/);
    const voit = la.filter((c) => c.type === 'action' && /voiture/i.test(c.texte));
    expect(voit.length).toBeGreaterThan(0);
    for (const c of voit) expect(c.texte).toMatch(/à l['’]arrêt/);
  });
  it('les cartes d’attache ou de bandeau rappellent le mot d’arrêt', () => {
    const att = sl.filter((c) => /attach|noue|nouer|bande les yeux|bandeau|foulard|écharpe/i.test(c.texte));
    expect(att.length).toBeGreaterThan(0);
    for (const c of att) expect(c.texte, c.id).toMatch(/mot d['’]arrêt/i);
  });
  it('niveau personnel : 4 seulement si activé ET piment 3 ; niveau effectif = le plus bas des deux ; plafonné à 3 hors « Sans limite »', () => {
    expect(ownLevel(3, false)).toBe(3);
    expect(ownLevel(3, true)).toBe(4);
    expect(ownLevel(2, true)).toBe(2);
    expect(effectiveLevel(ownLevel(3, true), ownLevel(3, false))).toBe(3);
    expect(effectiveLevel(ownLevel(3, true), ownLevel(3, true))).toBe(4);
    expect(effectiveLevel(ownLevel(3, true), ownLevel(1, true))).toBe(1);
    expect(capLevel(4)).toBe(3);
    expect(capLevel(2)).toBe(2);
    // aucune carte hors du fichier n’est de niveau 4 : le plafond suffit pour tout le reste
    expect(eligible(files['cartes-du-jour'].items, capLevel(4)).every((c) => c.niveau <= 3)).toBe(true);
  });
  it('parcours : bornes 1 à 100, avancer, reculer, passer sans pénalité', () => {
    expect(slNext(1)).toBe(2);
    expect(slPrev(2)).toBe(1);
    expect(slPrev(1)).toBe(1);
    expect(slNext(100)).toBe(100);
    expect(slClamp(0)).toBe(1);
    expect(slClamp(250)).toBe(100);
    expect(slClamp(Number.NaN)).toBe(1);
  });
  it('tirage libre : les questions ne se répètent pas avant d’avoir fait le tour', () => {
    let used: string[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < questions.length; i++) {
      const d = drawNext(questions, used)!;
      expect(seen.has(d.card.id)).toBe(false);
      seen.add(d.card.id);
      used = d.used;
    }
    expect(seen.size).toBe(questions.length);
    expect(drawNext(questions, used)!.cycled).toBe(true);
  });
  it('état : « Sans limite » désactivé par défaut, jamais déduit d’un état abîmé', () => {
    expect(emptyState().sansLimite).toEqual({ madame: false, monsieur: false });
    expect(emptyState().slStep).toBe(1);
    expect(emptyState().lieuxAudacieux).toEqual({ madame: false, monsieur: false });
    expect(sanitize({ lieuxAudacieux: { madame: 'oui', monsieur: true } }).lieuxAudacieux).toEqual({ madame: false, monsieur: true });
    expect(sanitize({ sansLimite: { madame: 'oui', monsieur: 1 } }).sansLimite).toEqual({ madame: false, monsieur: false });
    expect(sanitize({ sansLimite: { madame: true }, slStep: 500 })).toMatchObject({ sansLimite: { madame: true, monsieur: false }, slStep: 100 });
    expect(sanitize({ slStep: 'x' }).slStep).toBe(1);
  });
  it('synchronisation chiffrée : le réglage de l’expéditeur voyage avec son niveau, absent = désactivé', () => {
    const st = emptyDefisState();
    expect(buildStateBody(st, 0, 3, true).jeuxSL).toBe(true);
    expect(buildStateBody(st, 0, 3, false).jeuxSL).toBe(false);
    expect(buildStateBody(st, 0, 3).jeuxSL).toBe(false);
    expect('jeuxSL' in buildStateBody(st, 0)).toBe(false);
    expect(parseStateBody(JSON.parse(JSON.stringify(buildStateBody(st, 0, 3, true)))).jeuxSL).toBe(true);
    const old = JSON.parse(JSON.stringify(buildStateBody(st, 0, 3, true)));
    delete old.jeuxSL;
    expect(parseStateBody(old).jeuxSL).toBe(false);
    old.jeuxSL = 'true';
    expect(parseStateBody(old).jeuxSL).toBe(false);
    expect(buildStateBody(st, 0, 3, true, true).jeuxLA).toBe(true);
    expect(buildStateBody(st, 0, 3, true).jeuxLA).toBe(false);
    expect(parseStateBody(JSON.parse(JSON.stringify(buildStateBody(st, 0, 3, true, true)))).jeuxLA).toBe(true);
    delete old.jeuxLA;
    expect(parseStateBody(old).jeuxLA).toBe(false);
  });
});
