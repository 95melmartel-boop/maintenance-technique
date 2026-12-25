import { IDBFactory } from 'fake-indexeddb';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DECORS, MODELES, QUESTIONS_36 } from '../src/idees/content.ts';
import {
  accordMatch, capsuleOpen, drop, emptyIdees, envieState, isAnniversary, list, makeEscape, mergeItems, openCases, put, safeLink, sanitizeIdees, setVote, toPattern, togetherInfo, tryEscape, validateItem, windowKey,
} from '../src/idees/model.ts';
import { validateIdeesAll } from '../src/idees/schema.ts';
import { buildIdeesFile, loadIdees, saveIdees } from '../src/idees/store.ts';
import { validateIdeesDir } from '../scripts/lib/content.ts';
import { MediaStore } from '../src/media/db.ts';
import { receiveFile, openShare } from '../src/share/channel.ts';
import { makeBaseKey } from '../src/share/crypto.ts';

const DIR = join(import.meta.dirname, '..', 'content', 'idees');
const T0 = new Date(2027, 2, 4, 12).getTime();
const small = { blockLog2: 12 } as const;
const roomy = async () => ({ usage: 0, quota: 100e9 });
const open = () => MediaStore.open({ factory: new IDBFactory() });

describe('contenus des idées', () => {
  it('valides : 36 questions (3 séries de 12), décors, modèles ; le build refuse les dérives', () => {
    expect(validateIdeesDir(DIR)).toEqual([]);
    expect(QUESTIONS_36).toHaveLength(36);
    expect(DECORS.length).toBeGreaterThanOrEqual(6);
    expect(MODELES.length).toBeGreaterThanOrEqual(2);
    const f = Object.fromEntries(readdirSync(DIR).map((n) => [n.slice(0, -5), JSON.parse(readFileSync(join(DIR, n), 'utf8'))]));
    const bad = JSON.parse(JSON.stringify(f));
    bad['questions-36'].items.pop();
    expect(validateIdeesAll(bad).join()).toMatch(/36 questions/);
    const bad2 = JSON.parse(JSON.stringify(f));
    bad2['decors-histoire'].items[0].texte = 'une salope';
    expect(validateIdeesAll(bad2).join()).toMatch(/trop cru/);
    const bad3 = JSON.parse(JSON.stringify(f));
    delete bad3['modeles-compte-a-rebours'];
    expect(validateIdeesAll(bad3).join()).toMatch(/manquant/);
  });
});

describe('modèle', () => {
  it('jalons, anniversaires, capsule, comptes à rebours', () => {
    expect(togetherInfo('2024-01-01', '2024-04-10')).toMatchObject({ days: 100, today: 100 });
    expect(togetherInfo('2024-01-01', '2024-04-11').next).toEqual({ days: 200, in: 99 });
    expect(isAnniversary('2020-03-04', '2027-03-04')).toBe(true);
    expect(isAnniversary('2027-03-04', '2027-03-04')).toBe(false);
    const st = emptyIdees();
    const c = put(st, 'capsule', { to: 'monsieur', openOn: '2027-03-10', text: 'secret' }, 'madame', T0);
    expect(capsuleOpen(c, 'monsieur', '2027-03-09')).toBe(false);
    expect(capsuleOpen(c, 'monsieur', '2027-03-10')).toBe(true);
    expect(capsuleOpen(c, 'madame', '2027-03-01')).toBe(true);
    const cd = { to: 'monsieur' as const, title: 't', end: '2027-03-10', cases: ['a', 'b', 'c', 'd'] };
    expect([openCases(cd, '2027-03-06'), openCases(cd, '2027-03-07'), openCases(cd, '2027-03-10'), openCases(cd, '2027-03-20')]).toEqual([0, 1, 4, 4]);
  });
  it('envies : seulement « à deux » si les deux disent oui ; le non ou le peut-être de l’autre n’est jamais exposé', () => {
    const st = emptyIdees();
    const e = put(st, 'envie', { text: 'Un week-end au vert' }, 'madame', T0);
    setVote(st, e.id, 'oui', 'madame', T0);
    expect(envieState(st, e.id, 'madame')).toEqual({ mine: 'oui', both: false });
    setVote(st, e.id, 'non', 'monsieur', T0);
    expect(envieState(st, e.id, 'madame').both).toBe(false);
    expect(Object.keys(envieState(st, e.id, 'madame'))).toEqual(['mine', 'both']);
    setVote(st, e.id, 'oui', 'monsieur', T0 + 5);
    expect(envieState(st, e.id, 'madame').both).toBe(true);
    drop(st, e.id, 'madame', T0 + 9);
    expect(list(st, 'vote')).toHaveLength(0);
  });
  it('accord secret : seulement si la même fenêtre', () => {
    const st = emptyIdees();
    put(st, 'accord', { window: windowKey('2027-03-04', 'soir') }, 'madame', T0, 'accord-madame');
    expect(accordMatch(st, 'madame')).toBeNull();
    put(st, 'accord', { window: windowKey('2027-03-04', 'we') }, 'monsieur', T0, 'accord-monsieur');
    expect(accordMatch(st, 'monsieur')).toBeNull();
    put(st, 'accord', { window: windowKey('2027-03-04', 'soir') }, 'monsieur', T0 + 1, 'accord-monsieur');
    expect(accordMatch(st, 'monsieur')).toBe('2027-03-04|soir');
    expect(windowKey('2027-03-04', 'we')).toBe('2027-03-06|we');
  });
  it('énigme : la récompense n’est lisible qu’avec la bonne réponse', async () => {
    const d = await makeEscape('Je suis blanc et je fond', 'Neige', 'Rendez-vous au Lac des Cygnes', 'monsieur');
    expect(JSON.stringify(d)).not.toContain('Lac des Cygnes');
    expect(await tryEscape(d, 'la mer')).toBeNull();
    expect(await tryEscape(d, '  NEIGE ')).toBe('Rendez-vous au Lac des Cygnes');
  });
  it('tapotements et liens', () => {
    expect(toPattern('clp')).toEqual([120, 120, 450, 250]);
    expect(toPattern('cplc')).toEqual([120, 250, 450, 120, 120]);
    expect(toPattern('cc')).toEqual([120, 120, 120]);
    expect(toPattern('l').every((n) => n >= 20 && n <= 1500)).toBe(true);
    expect(safeLink('https://exemple.org/x')).toBe('https://exemple.org/x');
    for (const l of ['http://x.org', 'javascript:alert(1)', 'ftp://a.b']) expect(() => safeLink(l)).toThrow();
  });
  it('fusion : le plus récent gagne, suppression propagée, rejeu sans effet ; réception stricte', () => {
    const a = emptyIdees();
    const e = put(a, 'event', { title: 'Rencontre', date: '2020-05-05', note: '' }, 'madame', T0);
    const b = emptyIdees();
    expect(mergeItems(b, [e])).toBe(1);
    expect(mergeItems(b, [e])).toBe(0);
    drop(b, e.id, 'monsieur', T0 + 10);
    expect(mergeItems(a, [b.items[e.id]])).toBe(1);
    expect(list(a, 'event')).toHaveLength(0);
    expect(mergeItems(a, [e])).toBe(0); // ancienne version : pas de résurrection
    for (const bad of [{ ...e, id: '__proto__' }, { ...e, d: { ...e.d, date: '2027-13-45' } }, { ...e, modified: 1e300 }, { ...e, kind: 'inconnu' }, { id: 's', kind: 'song', by: 'madame', modified: 1, deleted: false, d: { month: 1, title: 'x', artist: '', link: 'http://x.org' } }]) {
      expect(() => validateItem(bad)).toThrow();
    }
    expect(sanitizeIdees({ items: { x: { id: 1 } } }).items).toEqual({});
  });
});

describe('canal chiffré : idées d’un téléphone à l’autre', () => {
  it('envoi chiffré, réception, rejeu, état local jamais envoyé', async () => {
    const key = await makeBaseKey('une phrase très secrète du couple');
    const mS = await open();
    const nS = await open();
    const st = emptyIdees();
    put(st, 'capsule', { to: 'monsieur', openOn: '2027-04-01', text: 'MESSAGE-SCELLE-QZX' }, 'madame', T0);
    st.played.push('LOCAL-ONLY');
    await saveIdees(mS, st);
    const f = await buildIdeesFile(await loadIdees(mS), 'madame', key, T0, small);
    expect(Buffer.from(await f.arrayBuffer()).includes(Buffer.from('MESSAGE-SCELLE'))).toBe(false);
    const clear = await (await openShare(f, key, 'monsieur')).body.text();
    expect(clear).toContain('MESSAGE-SCELLE-QZX');
    expect(clear).not.toContain('LOCAL-ONLY');
    const deps = { store: nS, base: key, edition: 'monsieur' as const, estimate: roomy };
    expect(await (await receiveFile(f, deps)).commit()).toMatch(/1 élément/);
    expect(await (await receiveFile(f, deps)).commit()).toMatch(/Déjà à jour/);
    expect(list(await loadIdees(nS), 'capsule')).toHaveLength(1);
    await expect(receiveFile(f, { ...deps, store: mS, edition: 'madame' })).rejects.toThrow();
  });
});
