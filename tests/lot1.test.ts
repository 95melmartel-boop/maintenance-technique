import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EMBLEMES, GAME_IDS, validateDieux } from '../src/dieux/schema.ts';
import { validateDieuxFile } from '../scripts/lib/content.ts';
import { DEFAULT_OPTIONS, isFirstRun, markSeen, nextStep, phraseError, prevStep, STEPS, STEP_TITLES, WIZARD_KEY } from '../src/wizard/logic.ts';
import { EXPLAIN, LA_CONFIRM, MEDIA_CONFIRM, MEDIA_LEGAL, SL_CONFIRM, SL_RULES } from '../src/ui/consent.ts';
import { HELP } from '../src/ui/aide.ts';
import { sceneForAmbiance } from '../src/ui/anim.ts';
import { blend, contrast, type RGB } from '../src/ui/wcag.ts';
import { SCREENS } from '../src/support/report.ts';

const ROOT = join(import.meta.dirname, '..');
const real = JSON.parse(readFileSync(join(ROOT, 'content', 'dieux.json'), 'utf8')) as { items: Array<Record<string, unknown>> };
const clone = () => JSON.parse(JSON.stringify(real)) as typeof real;

describe('dieux guides (content/dieux.json)', () => {
  it('le fichier livré est valide', () => {
    expect(validateDieux(real)).toEqual([]);
    expect(validateDieuxFile(join(ROOT, 'content', 'dieux.json'))).toEqual([]);
  });
  it('chaque jeu a exactement un dieu, tous les emblèmes dessinés existent', () => {
    const owners = real.items.flatMap((d) => (d.jeux as string[]).map((g) => [g, d.id]));
    expect(owners.map(([g]) => g).sort()).toEqual([...GAME_IDS].sort());
    for (const d of real.items) expect(EMBLEMES).toContain(d.embleme);
    for (const n of ['Éros', 'Aphrodite', 'Vénus', 'Hathor', 'Freyja']) expect(real.items.map((d) => d.nom)).toContain(n);
  });
  it('refuse : jeu sans dieu, jeu en double, jeu inconnu, emblème inconnu, phrase trop courte ou crue, trop peu de phrases', () => {
    const noGame = clone();
    (noGame.items[0].jeux as string[]).pop();
    expect(validateDieux(noGame).join()).toMatch(/n’a aucun dieu guide/);
    const dup = clone();
    (dup.items[1].jeux as string[]).push((dup.items[0].jeux as string[])[0]);
    expect(validateDieux(dup).join()).toMatch(/a déjà un dieu/);
    const unknown = clone();
    (unknown.items[0].jeux as string[]).push('poker');
    expect(validateDieux(unknown).join()).toMatch(/jeu inconnu/);
    const emb = clone();
    emb.items[0].embleme = 'photo.png';
    expect(validateDieux(emb).join()).toMatch(/emblème inconnu/);
    const short = clone();
    (short.items[0].phrases as string[])[0] = 'Court';
    expect(validateDieux(short).join()).toMatch(/10 à 140/);
    const crude = clone();
    (crude.items[0].phrases as string[])[0] = 'Une phrase qui parle de sperme et de choses crues ici';
    expect(validateDieux(crude).join()).toMatch(/trop cru/);
    const few = clone();
    (few.items[0].phrases as string[]).length = 2;
    expect(validateDieux(few).join()).toMatch(/3 à 12 phrases/);
    expect(validateDieux({})).not.toEqual([]);
    expect(validateDieux({ items: [] }).join()).toMatch(/5 à 12 dieux/);
  });
  it('le build refuse un fichier manquant, illisible ou invalide', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dieux-'));
    expect(validateDieuxFile(join(dir, 'absent.json'))[0]).toMatch(/introuvable/);
    writeFileSync(join(dir, 'x.json'), '{ pas du json');
    expect(validateDieuxFile(join(dir, 'x.json'))[0]).toMatch(/JSON invalide/);
    const bad = clone();
    bad.items[0].embleme = 'zzz';
    writeFileSync(join(dir, 'y.json'), JSON.stringify(bad));
    expect(validateDieuxFile(join(dir, 'y.json')).length).toBeGreaterThan(0);
  });
  it('aucune image ni adresse dans le fichier', () => {
    expect(JSON.stringify(real)).not.toMatch(/https?:|\.png|\.jpe?g|\.svg|data:/i);
  });
});

describe('ambiances → scènes', () => {
  it('vanille/romantique : ange ; hot et sans limite : démon ; amour et séduction : Cupidon', () => {
    expect(sceneForAmbiance('romantique')).toBe('ange');
    expect(sceneForAmbiance('hot')).toBe('demon');
    expect(sceneForAmbiance('sans-limite')).toBe('demon');
    expect(sceneForAmbiance('love')).toBe('cupidon');
    expect(sceneForAmbiance('coquine')).toBe('cupidon');
  });
});

describe('assistant de démarrage : logique', () => {
  it('quatre étapes dans l’ordre demandé', () => {
    expect([...STEPS]).toEqual(['code', 'phrase', 'niveau', 'envoi']);
    for (const s of STEPS) expect(STEP_TITLES[s].length).toBeGreaterThan(3);
    expect(nextStep(0)).toBe(1);
    expect(nextStep(3)).toBe(3);
    expect(prevStep(0)).toBe(0);
    expect(prevStep(2)).toBe(1);
  });
  it('phrase secrète : au moins 20 caractères et deux saisies identiques (mêmes règles que l’album)', () => {
    expect(phraseError('trop courte', 'trop courte')).toMatch(/au moins 20 caractères/);
    expect(phraseError('   a  b  c  d  e  f  g  h  ', '   a  b  c  d  e  f  g  h  ')).toMatch(/au moins 20/); // les blancs multiples ne comptent pas
    const ok = 'Notre premier café à Lisbonne';
    expect(phraseError(ok, ok)).toBeNull();
    expect(phraseError(ok, `${ok} `)).toBeNull(); // espaces en bordure normalisés comme dans l'album
    expect(phraseError(ok, 'Notre premier café à Porto !!')).toMatch(/pas identiques/);
  });
  it('toutes les options sensibles sont désactivées par défaut (et l’objet est figé)', () => {
    expect(DEFAULT_OPTIONS).toEqual({ sansLimite: false, lieuxAudacieux: false, defisMedia: false });
    expect(Object.isFrozen(DEFAULT_OPTIONS)).toBe(true);
  });
  it('premier lancement : s’ouvre tant qu’il n’a pas été fermé une fois', async () => {
    const m = new Map<string, unknown>();
    const store = { getMeta: async <T>(k: string) => m.get(k) as T | undefined, setMeta: async (k: string, v: unknown) => void m.set(k, v) };
    expect(await isFirstRun(store)).toBe(true);
    await markSeen(store);
    expect(m.get(WIZARD_KEY)).toBe(true);
    expect(await isFirstRun(store)).toBe(false);
  });
  it('une phrase d’explication par option sensible, et les textes de confirmation sont ceux des réglages', () => {
    for (const t of Object.values(EXPLAIN)) {
      expect(t.length).toBeGreaterThan(40);
      expect(t.length).toBeLessThan(200);
      expect(t.split(/[.!?] /).length).toBe(1); // une seule phrase
    }
    expect(SL_CONFIRM).toMatch(/adultes/);
    expect(SL_CONFIRM).toMatch(/consentants/);
    expect(SL_RULES).toMatch(/mot d’arrêt/);
    expect(LA_CONFIRM).toMatch(/privés/);
    expect(MEDIA_CONFIRM).toMatch(/galerie/);
    expect(MEDIA_LEGAL).toMatch(/226-1/);
  });
});

describe('aide « Comment ça marche ? »', () => {
  it('un court texte pour chaque écran', () => {
    for (const k of ['couverture', 'mois', 'album', 'rdv', 'notes', 'jeux', 'defis', 'idees', 'reglages'] as const) {
      expect(HELP[k].length).toBeGreaterThan(60);
      expect(HELP[k].length).toBeLessThan(420);
    }
  });
  it('le rapport de problème connaît les nouveaux écrans (liste fixe)', () => {
    expect(SCREENS).toContain('reglages');
    expect(SCREENS).toContain('assistant');
  });
});

describe('contraste WCAG ≥ 4,5:1 des couleurs de la nouvelle interface', () => {
  const rgb = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as unknown as RGB;
  const cfg = JSON.parse(readFileSync(join(ROOT, 'client.config.json'), 'utf8')).theme as Record<string, string>;
  const bg = rgb(cfg.background);
  const surface = rgb(cfg.surface);
  const text = rgb(cfg.text);
  const accent = rgb(cfg.accent);
  const muted = blend(text, 0.8, bg); // --muted : color-mix(text 80 %, fond)
  it('texte atténué sur le fond et sur les cartes', () => {
    expect(contrast(muted, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(muted, surface)).toBeGreaterThanOrEqual(4.5);
  });
  it('accent (rubriques, onglet actif) sur le fond, les cartes et leur teinte', () => {
    expect(contrast(accent, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(accent, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(accent, blend(accent, 0.16, bg))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(accent, blend(accent, 0.12, surface))).toBeGreaterThanOrEqual(4.5);
  });
  it('texte du bouton principal : fond sur accent ; texte sur la bulle d’aide', () => {
    expect(contrast(bg, accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(text, blend(accent, 0.1, surface))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(rgb('#a9dcae'), bg)).toBeGreaterThanOrEqual(4.5); // « ✓ enregistré »
  });
});
