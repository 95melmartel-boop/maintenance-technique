import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sourcePersonFor } from '../src/manifest/schema.ts';
import { validateManifest } from '../src/manifest/validate.ts';

const demo = () => JSON.parse(readFileSync(resolve(import.meta.dirname, '../assets/demo/manifest.json'), 'utf8'));

describe('validateManifest', () => {
  it('le manifeste démo est valide', () => {
    const r = validateManifest(demo());
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
  });
  it('release.signed=false → erreur', () => {
    const m = demo();
    m.madame.months[0].media[0].release.signed = false;
    const r = validateManifest(m);
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toMatch(/release\.signed/);
  });
  it('release.signed="true" (chaîne) → erreur', () => {
    const m = demo();
    m.monsieur.months[3].media[0].release.signed = 'true';
    expect(validateManifest(m).ok).toBe(false);
  });
  it('release absent → erreur', () => {
    const m = demo();
    delete m.monsieur.months[3].media[0].release;
    expect(validateManifest(m).ok).toBe(false);
  });
  it('plus de 3 médias → erreur', () => {
    const m = demo();
    const e = m.madame.months[3]; // 3 médias
    e.media.push({ ...e.media[0], file: 'autre.png' });
    expect(validateManifest(m).errors.join()).toMatch(/4 médias : maximum 3/);
  });
  it('0 média → erreur', () => {
    const m = demo();
    m.madame.months[1].media = [];
    m.madame.months[1].cover = 0;
    expect(validateManifest(m).errors.join()).toMatch(/0 média/);
  });
  it('mois manquant → erreur', () => {
    const m = demo();
    m.monsieur.months.splice(6, 1);
    expect(validateManifest(m).errors.join()).toMatch(/mois 7 manquant/);
  });
  it('couverture hors bornes → erreur', () => {
    const m = demo();
    m.madame.months[0].cover = 2; // 2 médias
    expect(validateManifest(m).errors.join()).toMatch(/couverture invalide/);
  });
  it('couverture négative / non entière → erreur', () => {
    const m = demo();
    m.madame.months[0].cover = -1;
    m.madame.months[2].cover = 0.5;
    expect(validateManifest(m).errors.filter((e) => e.includes('cover'))).toHaveLength(2);
  });
  it('type inconnu / extension incompatible → erreur', () => {
    const m = demo();
    m.madame.months[0].media[0].type = 'gif';
    m.madame.months[1].media[0].type = 'video'; // fichier .png
    expect(validateManifest(m).errors.length).toBeGreaterThanOrEqual(2);
  });
  it('chemin dangereux → erreur', () => {
    const m = demo();
    m.madame.months[0].media[0].file = '../monsieur/seance-01.png';
    expect(validateManifest(m).ok).toBe(false);
  });
  it('fichier introuvable → erreur si fileExists fourni', () => {
    const r = validateManifest(demo(), { fileExists: () => false });
    expect(r.ok).toBe(false);
  });
  it('recadrage hors [0,1] → erreur ; null accepté', () => {
    const m = demo();
    m.madame.months[0].media[0].crop = { x: 0.5, y: 0, width: 0.8, height: 1 };
    expect(validateManifest(m).errors.join()).toMatch(/crop/);
    m.madame.months[0].media[0].crop = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 };
    expect(validateManifest(m).ok).toBe(true);
  });
  it('couple attendu', () => {
    expect(validateManifest(demo(), { expectedCouple: 'autre' }).ok).toBe(false);
  });
});

describe('édition croisée', () => {
  it('madame embarque monsieur et inversement', () => {
    expect(sourcePersonFor('madame')).toBe('monsieur');
    expect(sourcePersonFor('monsieur')).toBe('madame');
  });
});

describe('poster vidéo', () => {
  const asVideo = (m: any, poster?: unknown) => {
    const md = m.madame.months[0].media[0];
    md.type = 'video';
    md.file = 'clip.mp4';
    if (poster !== undefined) md.poster = poster;
    return m;
  };
  it('vidéo avec poster image valide → ok', () => {
    expect(validateManifest(asVideo(demo(), 'clip-poster.jpg')).errors).toEqual([]);
  });
  it('vidéo sans poster → erreur', () => {
    expect(validateManifest(asVideo(demo())).errors.join()).toMatch(/poster obligatoire/);
  });
  it('poster non image → erreur', () => {
    expect(validateManifest(asVideo(demo(), 'clip2.mp4')).errors.join()).toMatch(/poster doit être une image/);
  });
  it('poster chemin dangereux → erreur', () => {
    expect(validateManifest(asVideo(demo(), '../x.jpg')).ok).toBe(false);
  });
  it('poster introuvable → erreur', () => {
    const r = validateManifest(asVideo(demo(), 'absent.jpg'), { fileExists: (_p, f) => f !== 'absent.jpg' });
    expect(r.errors.join()).toMatch(/introuvable : madame\/absent\.jpg/);
  });
  it('poster sur une photo → erreur', () => {
    const m = demo();
    m.madame.months[0].media[0].poster = 'p.jpg';
    expect(validateManifest(m).errors.join()).toMatch(/réservé aux vidéos/);
  });
});
