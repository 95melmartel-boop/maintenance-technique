import { IDBFactory } from 'fake-indexeddb';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptyState as emptyDefis } from '../src/defis/engine.ts';
import { buildStateBody, parseStateBody } from '../src/defis/engine.ts';
import { buildStateFile, loadDefis, saveDefis } from '../src/defis/store.ts';
import { emptyState, loadState, sanitize, saveState } from '../src/jeux/state.ts';
import { TOY_CARDS, TOYS, toyById } from '../src/jouets/content.ts';
import { commonToys, diceToys, lubricantReminder, safetyLines, sanitizeToyIds, sharedToys, toyCards } from '../src/jouets/engine.ts';
import { validateToyCards, validateToys, type Toy } from '../src/jouets/schema.ts';
import { catalog } from '../src/gouts/catalog.ts';
import { slLabels } from '../src/gouts/catalog-sl.ts';
import { validateJouetsDir } from '../scripts/lib/content.ts';
import { MediaStore } from '../src/media/db.ts';
import { receiveFile } from '../src/share/channel.ts';
import { makeBaseKey } from '../src/share/crypto.ts';
import { JOUETS_CONFIRM, JOUETS_RULES } from '../src/ui/consent.ts';

const ROOT = join(import.meta.dirname, '..');
const DIR = join(ROOT, 'content', 'jouets');
const cat = JSON.parse(readFileSync(join(DIR, 'catalogue.json'), 'utf8')) as { meta: object; items: Toy[] };
const crt = JSON.parse(readFileSync(join(DIR, 'cartes.json'), 'utf8')) as { meta: object; items: Array<Record<string, unknown>> };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const T0 = new Date(2027, 2, 4, 12, 0).getTime();
const small = { blockLog2: 12 } as const;
const roomy = async () => ({ usage: 0, quota: 100e9 });
const open = () => MediaStore.open({ factory: new IDBFactory() });
const ids = (...n: string[]) => n;

describe('contenus de la boîte à jouets', () => {
  it('catalogue et cartes valides ; chaque jouet a au moins 4 cartes ; niveaux 3 ou 4 seulement', () => {
    expect(validateToys(cat)).toEqual([]);
    expect(validateToyCards(crt, cat.items)).toEqual([]);
    expect(TOYS.length).toBeGreaterThanOrEqual(10);
    expect(TOY_CARDS.length).toBeGreaterThanOrEqual(60);
    for (const t of TOYS) expect(TOY_CARDS.filter((c) => c.jouet === t.id).length).toBeGreaterThanOrEqual(4);
    expect(new Set(TOY_CARDS.map((c) => c.niveau))).toEqual(new Set([3, 4]));
    for (const c of TOY_CARDS) expect(c.niveau).toBeGreaterThanOrEqual(toyById(c.jouet)!.niveau_min);
  });
  it('catégories génériques : aucune marque, aucune adresse, aucun consentement par carte', () => {
    expect(JSON.stringify([cat, crt])).not.toMatch(/https?:|www\.|consent/i);
    expect(TOYS.map((t) => t.id)).toEqual(expect.arrayContaining(['bandeau', 'plume', 'huile-massage', 'glacon', 'menottes-liberation-rapide', 'vibromasseur', 'anneau']));
  });
  it('aucune carte sur l’étranglement, les attaches sans libération rapide, les jouets connectés, un tiers, le sommeil ou l’enregistrement', () => {
    const all = TOY_CARDS.map((c) => c.texte).join('\n');
    expect(all).not.toMatch(/étrangl|asphyx|étouff|souffle coupé|connect|application|appli\b|télécommande|à distance|tiers|sommeil|endormi|enregistr|film|photo|vidéo|corde|foulard|cravate|ceinture|nœud/i);
    // la seule contrainte admise : menottes à libération rapide, avec mot d'arrêt
    const bind = TOY_CARDS.filter((c) => /menott|attach|ligot/i.test(c.texte));
    expect(bind.length).toBeGreaterThan(0);
    for (const c of bind) {
      expect(c.jouet).toBe('menottes-liberation-rapide');
      expect(c.texte).toMatch(/libération rapide/);
      expect(c.texte).toMatch(/mot d’arrêt/i);
    }
    for (const c of TOY_CARDS.filter((x) => toyById(x.jouet)!.mot_arret)) expect(c.texte).toMatch(/mot d’arrêt/i);
  });
  it('le build refuse : carte d’un jouet inconnu, niveau 2, niveau sous le minimum, mot interdit, attache sans libération rapide, jouet connecté, mot d’arrêt oublié, doublon', () => {
    const bad = (mut: (c: Array<Record<string, unknown>>) => void) => { const k = clone(crt); mut(k.items); return validateToyCards(k, cat.items).join(' | '); };
    const first = (toy: string) => (c: Array<Record<string, unknown>>) => c.find((x) => x.jouet === toy)!;
    expect(bad((c) => { c[0].jouet = 'inconnu'; })).toMatch(/jouet inconnu/);
    expect(bad((c) => { c[0].niveau = 2; })).toMatch(/niveau 3 ou 4/);
    expect(bad((c) => { first('gode')(c).niveau = 3; })).toMatch(/sous le niveau minimum/);
    expect(bad((c) => { c[0].texte = 'Serre doucement le cou de l’autre. Mot d’arrêt.'; })).toMatch(/étranglement/);
    for (const t of ['Pose une main sur la gorge de l’autre.', 'Presse légèrement le cou de l’autre.', 'Étouffe les cris de l’autre.', 'Coupe le souffle de l’autre un instant.', 'Empêche l’autre de respirer une seconde.']) expect(bad((c) => { first('plume')(c).texte = t; })).toMatch(/étranglement/);
    for (const t of ['Embrasse l’autre sur le cou, doucement.', 'Passe la plume le long du cou de l’autre.']) expect(bad((c) => { first('plume')(c).texte = t; })).toBe('');
    expect(bad((c) => { first('plume')(c).texte = 'Étrangle l’autre avec la plume.'; })).toMatch(/étranglement/);
    expect(bad((c) => { first('plume')(c).texte = 'Attache l’autre avec la plume et un foulard.'; })).toMatch(/attache interdite/);
    expect(bad((c) => { first('menottes-liberation-rapide')(c).texte = 'Mets des menottes à l’autre, mot d’arrêt compris.'; })).toMatch(/attache interdite sauf menottes à libération rapide/);
    expect(bad((c) => { first('vibromasseur')(c).texte = 'Pilote le vibromasseur avec l’application sur ton téléphone.'; })).toMatch(/connecté/);
    expect(bad((c) => { first('bandeau')(c).texte = 'Bande les yeux de l’autre avec le bandeau, puis embrasse-le.'; })).toMatch(/mot d’arrêt/);
    expect(bad((c) => { first('plume')(c).texte = 'Fais-le pendant que l’autre dort à poings fermés, plume en main, au sommeil profond.'; })).toMatch(/mot interdit/);
    expect(bad((c) => { first('plume')(c).texte = 'Filme la scène avec la plume.'; })).toMatch(/mot interdit/);
    expect(bad((c) => { first('plume')(c).texte = 'Invite un tiers à passer la plume.'; })).toMatch(/mot interdit/);
    expect(bad((c) => { first('plume')(c).texte = 'Passe la plume sur la plage, au soleil.'; })).toMatch(/lieu public/);
    expect(bad((c) => { first('plume')(c).texte = 'Utilise une cuillère en bois comme si c’était un jouet.'; })).toMatch(/objet détourné/);
    expect(bad((c) => { c[1].texte = c[0].texte; })).toMatch(/en double/);
    expect(bad((c) => { c[0].consentement = true; })).toMatch(/consent/);
    expect(bad((c) => { c.splice(0, 40); })).toMatch(/au moins 60|carte\(s\), 4 attendues/);
  });
  it('catalogue : refuse jouet connecté, étranglement, attache hors menottes, silicone sans lubrifiant à l’eau, niveau 2, rappel trop court', () => {
    const bad = (mut: (t: Array<Record<string, unknown>>) => void) => { const k = clone(cat); mut(k.items as unknown as Array<Record<string, unknown>>); return validateToys(k).join(' | '); };
    expect(bad((t) => { t[8].nom = 'Vibromasseur connecté'; })).toMatch(/connecté/);
    expect(bad((t) => { t[1].rappel = 'Peut servir à étrangler doucement l’autre, sans trop serrer.'; })).toMatch(/étranglement/);
    expect(bad((t) => { t[1].nom = 'Corde de chanvre'; t[1].id = 'corde'; })).toMatch(/attache interdite/);
    expect(bad((t) => { t[8].lubrifiant = 'compatible'; })).toMatch(/silicone/);
    expect(bad((t) => { t[0].niveau_min = 2; })).toMatch(/niveau_min/);
    expect(bad((t) => { t[0].rappel = 'court'; })).toMatch(/rappel/);
    expect(bad((t) => { t[1].id = t[0].id; })).toMatch(/en double/);
    expect(bad((t) => { t[0].nom = 'Cuillère en bois'; })).toMatch(/conçus pour cet usage/);
    expect(bad((t) => { t[1].famille = 'contrainte'; })).toMatch(/contrainte/);
    expect(validateToys({})).not.toEqual([]);
  });
  it('le dossier est validé au build : manquant, JSON cassé, fichier inconnu, carte invalide', () => {
    expect(validateJouetsDir(DIR)).toEqual([]);
    expect(validateJouetsDir(join(DIR, 'absent'))[0]).toMatch(/introuvable/);
    const tmp = mkdtempSync(join(tmpdir(), 'jouets-'));
    try {
      cpSync(DIR, tmp, { recursive: true });
      writeFileSync(join(tmp, 'cartes.json'), '{ pas du json');
      expect(validateJouetsDir(tmp).join()).toMatch(/cartes\.json : JSON invalide/);
      rmSync(join(tmp, 'cartes.json'));
      expect(validateJouetsDir(tmp).join()).toMatch(/cartes\.json : fichier manquant/);
      cpSync(DIR, tmp, { recursive: true });
      writeFileSync(join(tmp, 'autre.json'), '{}');
      expect(validateJouetsDir(tmp).join()).toMatch(/autre\.json : fichier inconnu/);
      rmSync(join(tmp, 'autre.json'));
      const k = clone(crt);
      k.items[0].jouet = 'zzz';
      writeFileSync(join(tmp, 'cartes.json'), JSON.stringify(k));
      expect(validateJouetsDir(tmp).join()).toMatch(/jouet inconnu/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('jouets communs', () => {
  const me = (on: boolean, i: string[]) => ({ on, ids: i });
  it('seulement l’intersection, et seulement si l’inventaire est activé des DEUX côtés', () => {
    const a = ids('bandeau', 'plume', 'glacon', 'vibromasseur');
    const b = ids('plume', 'glacon', 'gode', 'huile-massage');
    expect(commonToys(TOYS, me(true, a), me(true, b)).map((t) => t.id)).toEqual(['plume', 'glacon']);
    expect(commonToys(TOYS, me(false, a), me(true, b))).toEqual([]);
    expect(commonToys(TOYS, me(true, a), me(false, b))).toEqual([]);
    expect(commonToys(TOYS, me(true, a), me(true, []))).toEqual([]);
    expect(commonToys(TOYS, me(true, a), me(true, ['inconnu', 'x']))).toEqual([]);
    expect(commonToys(TOYS, { on: 'true' as unknown as boolean, ids: a }, me(true, b))).toEqual([]); // seul « true » active
  });
  it('un jouet coché par un seul n’apparaît jamais, ni dans les cartes ni dans le dé ; le refus de l’autre ne se déduit pas du résultat', () => {
    const common = commonToys(TOYS, me(true, ids('plume', 'bandeau')), me(true, ids('plume')));
    const cards = toyCards(TOY_CARDS, common, 4);
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.every((c) => c.jouet === 'plume')).toBe(true);
    expect(diceToys(common, 3).map((t) => t.id)).toEqual(['plume']);
    // le résultat est identique que l'autre ait refusé le bandeau ou qu'il ne l'ait jamais vu : rien de plus ne sort
    const common2 = commonToys(TOYS, me(true, ids('plume', 'bandeau')), me(true, ids('plume', 'gode', 'anneau')));
    expect(common2.map((t) => t.id)).toEqual(common.map((t) => t.id));
  });
  it('niveaux : niveau 3 dès le piment 3, niveau 4 seulement en « sans limite », rien en dessous de 3', () => {
    const common = commonToys(TOYS, me(true, ids('plume', 'gode')), me(true, ids('plume', 'gode')));
    expect(toyCards(TOY_CARDS, common, 2)).toEqual([]);
    const l3 = toyCards(TOY_CARDS, common, 3);
    expect(l3.length).toBeGreaterThan(0);
    expect(l3.every((c) => c.niveau === 3 && c.jouet === 'plume')).toBe(true); // le gode n'a que des cartes de niveau 4
    const l4 = toyCards(TOY_CARDS, common, 4);
    expect(l4.some((c) => c.niveau === 4)).toBe(true);
    expect(l4.some((c) => c.jouet === 'gode')).toBe(true);
  });
  it('dé accessoire : jamais sous le piment 3, jamais un jouet de niveau 4 hors « sans limite »', () => {
    const common = commonToys(TOYS, me(true, ids('plume', 'gode')), me(true, ids('plume', 'gode')));
    expect(diceToys(common, 2)).toEqual([]);
    expect(diceToys(common, 3).map((t) => t.id)).toEqual(['plume']);
    expect(diceToys(common, 4).map((t) => t.id).sort()).toEqual(['gode', 'plume']);
  });
  it('identifiants reçus : dédoublonnés, bornés, formes douteuses écartées', () => {
    expect(sanitizeToyIds(['plume', 'plume', '__proto__', 'Constructor', 42, null, 'a b', 'bandeau'])).toEqual(['plume', 'bandeau']);
    expect(sanitizeToyIds('plume')).toEqual([]);
    expect(sanitizeToyIds(Array.from({ length: 200 }, (_, i) => `toy-${i + 10}`))).toHaveLength(64);
    expect(sharedToys(false, ['plume'])).toEqual({ jeuxJouetsOn: false, jeuxJouets: [] });
    expect(sharedToys(true, ['plume', 'plume'])).toEqual({ jeuxJouetsOn: true, jeuxJouets: ['plume'] });
  });
});

describe('rappels de sécurité', () => {
  it('chaque carte affiche : mot d’arrêt, nettoyage, jamais d’objet non conçu pour, rappel du jouet ; lubrifiant compatible avec la matière', () => {
    for (const t of TOYS) {
      const l = safetyLines(t).join('\n');
      expect(l).toMatch(/mot d’arrêt/);
      expect(l).toMatch(/Nettoyez/);
      expect(l).toMatch(/Jamais d’objet qui n’est pas conçu/);
      expect(l).toContain(t.rappel);
    }
    expect(safetyLines(toyById('vibromasseur')!).join('\n')).toMatch(/à base d’eau seulement/);
    expect(lubricantReminder({ lubrifiant: 'compatible' })).toMatch(/silicone sur le métal/);
    expect(lubricantReminder({ lubrifiant: 'sans' })).toBeNull();
    for (const t of TOYS.filter((x) => x.materiau === 'silicone')) expect(t.lubrifiant).toBe('eau');
    expect(toyById('menottes-liberation-rapide')!.rappel).toMatch(/libération rapide/);
    expect(JOUETS_RULES).toMatch(/mot d’arrêt/);
    expect(JOUETS_RULES).toMatch(/libération rapide/);
    expect(JOUETS_RULES).toMatch(/Passer/);
    expect(JOUETS_CONFIRM).toMatch(/adultes/);
    expect(JOUETS_CONFIRM).toMatch(/tous les deux/);
  });
});

describe('réglage : désactivé par défaut, strict', () => {
  it('état neuf, vide ou abîmé : désactivé, aucune coche ; seul « true » active', () => {
    const e = emptyState();
    expect(e.jouetsOn).toEqual({ madame: false, monsieur: false });
    expect(e.jouets).toEqual({ madame: [], monsieur: [] });
    expect(sanitize(undefined).jouetsOn.madame).toBe(false);
    expect(sanitize({ jouetsOn: { madame: 'oui', monsieur: 1 }, jouets: 'x' })).toMatchObject({ jouetsOn: { madame: false, monsieur: false }, jouets: { madame: [], monsieur: [] } });
    expect(sanitize({ jouetsOn: { madame: true }, jouets: { madame: ['plume', '__proto__', 'plume'], monsieur: 12 } })).toMatchObject({ jouetsOn: { madame: true, monsieur: false }, jouets: { madame: ['plume'], monsieur: [] } });
  });
  it('un état antérieur à la boîte à jouets (sans le champ) reste désactivé', () => {
    const old = JSON.parse(JSON.stringify(emptyState())) as Record<string, unknown>;
    delete old.jouetsOn;
    delete old.jouets;
    expect(sanitize(old).jouetsOn).toEqual({ madame: false, monsieur: false });
  });
});

describe('synchronisation par le canal chiffré (fichier d’état)', () => {
  it('mon inventaire n’est envoyé que s’il est activé ; ancien fichier ou valeur douteuse = désactivé', () => {
    const st = emptyDefis();
    const on = buildStateBody(st, T0, 3, false, false, { on: true, ids: ['plume', 'bandeau', 'plume'] });
    expect(on.jeuxJouetsOn).toBe(true);
    expect(on.jeuxJouets).toEqual(['plume', 'bandeau']);
    const off = buildStateBody(st, T0, 3, false, false, { on: false, ids: ['plume'] });
    expect(off.jeuxJouetsOn).toBe(false);
    expect(off.jeuxJouets).toEqual([]);
    expect(buildStateBody(st, T0, 3).jeuxJouetsOn).toBe(false);
    expect(JSON.stringify(off)).not.toContain('plume');
    const rt = (o: unknown) => parseStateBody(JSON.parse(JSON.stringify(o)));
    expect(rt(on)).toMatchObject({ jeuxJouetsOn: true, jeuxJouets: ['plume', 'bandeau'] });
    const old = JSON.parse(JSON.stringify(on)) as Record<string, unknown>;
    delete old.jeuxJouetsOn;
    delete old.jeuxJouets;
    expect(rt(old)).toMatchObject({ jeuxJouetsOn: false, jeuxJouets: [] });
    expect(rt({ ...JSON.parse(JSON.stringify(on)), jeuxJouetsOn: 'true' })).toMatchObject({ jeuxJouetsOn: false, jeuxJouets: [] });
    expect(rt({ ...JSON.parse(JSON.stringify(on)), jeuxJouets: ['plume', '__proto__', 7] })).toMatchObject({ jeuxJouets: ['plume'] });
    expect(rt({ ...JSON.parse(JSON.stringify(off)), jeuxJouets: ['plume'] }).jeuxJouets).toEqual([]); // désactivé : la liste est ignorée
  });
  it('de bout en bout : le fichier chiffré de l’un règle ce que l’autre voit, seule l’intersection sert, la désactivation se propage', async () => {
    const key = await makeBaseKey('une phrase très secrète du couple');
    const mS = await open();
    const nS = await open();
    const deps = (store: MediaStore, edition: 'madame' | 'monsieur') => ({ store, base: key, edition, estimate: roomy, now: () => T0 });
    await saveDefis(mS, await loadDefis(mS));
    await saveDefis(nS, await loadDefis(nS));
    // Madame active et coche ; Monsieur active et coche autre chose
    const sm = emptyState(); sm.jouetsOn.madame = true; sm.jouets.madame = ['plume', 'bandeau', 'glacon']; await saveState(mS, sm);
    const sn = emptyState(); sn.jouetsOn.monsieur = true; sn.jouets.monsieur = ['plume', 'gode', 'glacon']; await saveState(nS, sn);
    const send = async (from: MediaStore, ed: 'madame' | 'monsieur', to: MediaStore, toEd: 'madame' | 'monsieur') => {
      const s = await loadState(from);
      const f = await buildStateFile(await loadDefis(from), ed, key, T0, small, 3, false, false, { on: s.jouetsOn[ed], ids: s.jouets[ed] });
      await (await receiveFile(f, deps(to, toEd))).commit();
    };
    await send(mS, 'madame', nS, 'monsieur');
    await send(nS, 'monsieur', mS, 'madame');
    const atM = await loadState(mS);
    const atN = await loadState(nS);
    const common = (s: typeof atM, ed: 'madame' | 'monsieur') => commonToys(TOYS, { on: s.jouetsOn[ed], ids: s.jouets[ed] }, { on: s.jouetsOn[ed === 'madame' ? 'monsieur' : 'madame'], ids: s.jouets[ed === 'madame' ? 'monsieur' : 'madame'] }).map((t) => t.id);
    expect(common(atM, 'madame')).toEqual(['plume', 'glacon']);
    expect(common(atN, 'monsieur')).toEqual(['plume', 'glacon']);
    // l'état reçu est mis en forme : la liste de l'autre n'est qu'une liste d'identifiants du catalogue
    expect(atM.jouets.monsieur).toEqual(['plume', 'gode', 'glacon']);
    // Monsieur désactive puis renvoie ses réglages : plus rien de commun chez Madame, et sa liste n'est plus conservée
    sn.jouetsOn.monsieur = false; await saveState(nS, sn);
    await send(nS, 'monsieur', mS, 'madame');
    const after = await loadState(mS);
    expect(after.jouetsOn.monsieur).toBe(false);
    expect(after.jouets.monsieur).toEqual([]);
    expect(common(after, 'madame')).toEqual([]);
    // le fichier envoyé par un téléphone désactivé ne contient aucun identifiant de jouet
    const f = await buildStateFile(await loadDefis(nS), 'monsieur', key, T0, small, 3, false, false, { on: false, ids: sn.jouets.monsieur });
    const raw = Buffer.from(await f.arrayBuffer());
    expect(raw.includes(Buffer.from('gode'))).toBe(false); // (chiffré de toute façon)
  });
});

describe('votes (♥ / bof / pas pour nous)', () => {
  it('les cartes de jouets de niveau 3 se votent comme les autres ; celles de niveau 4 restent hors catalogue général mais ont un libellé dédié', () => {
    const c = catalog();
    for (const k of TOY_CARDS) {
      const key = `carte:${k.id}`;
      if (k.niveau < 4) expect(c.has(key)).toBe(true);
      else { expect(c.has(key)).toBe(false); expect(slLabels().get(key)).toBe(k.texte); }
    }
    // niveau 4 des autres fichiers : un libellé pour pouvoir corriger un vote, jamais dans le catalogue général
    expect(slLabels().has('carte:qoa-sl-001')).toBe(true);
    expect(c.has('carte:qoa-sl-001')).toBe(false);
  });
});
