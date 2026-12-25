/**
 * Animations thématiques de Notre coin : ange, démon, Cupidon, emblèmes des dieux, cartes qui se retournent.
 * Tout est dessiné ici, en SVG inline et en CSS : aucune image externe, aucune requête.
 * Seules `transform` et `opacity` sont animées (jamais de filtre animé) ; chaque particule est un élément HTML
 * à part entière, donc composité sur son propre calque. Tout est coupé sous `prefers-reduced-motion`
 * (la feuille de style les masque et les animations ne s'exécutent pas).
 */
import type { Embleme } from '../dieux/schema.ts';
import type { Dieu } from '../dieux/schema.ts';

export type Scene = 'ange' | 'demon' | 'cupidon';

export const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Ambiance de jeu → scène (vanille/romantique : ange ; amour et séduction : Cupidon ; hot et sans limite : démon). */
export function sceneForAmbiance(a: string): Scene {
  if (a === 'romantique') return 'ange';
  if (a === 'hot' || a === 'sans-limite') return 'demon';
  return 'cupidon';
}

function span(cls: string, style = ''): HTMLSpanElement {
  const s = document.createElement('span');
  s.className = cls;
  if (style) s.setAttribute('style', style);
  return s;
}
/** Petit SVG constant (aucune donnée utilisateur ne passe ici). Posé par l'analyseur HTML : aucune adresse d'espace de noms dans le code. */
function svg(viewBox: string, inner: string, cls = ''): SVGSVGElement {
  const d = document.createElement('div');
  d.innerHTML = `<svg viewBox="${viewBox}" aria-hidden="true" focusable="false"${cls ? ` class="${cls}"` : ''}>${inner}</svg>`;
  return d.firstElementChild as SVGSVGElement;
}
function part(cls: string, viewBox: string, inner: string, style = ''): HTMLSpanElement {
  const s = span(`amb__p ${cls}`, style);
  s.append(svg(viewBox, inner));
  return s;
}

const HEART = 'M12 21C5 15.5 2 12 2 8.2 2 5.4 4.1 3.5 6.6 3.5c2 0 3.7 1.1 5.4 3.2 1.7-2.1 3.4-3.2 5.4-3.2 2.5 0 4.6 1.9 4.6 4.7C22 12 19 15.5 12 21z';
const FEATHER = 'M6 22C3 14 8 5 20 2c-2 8-5 15-14 20zM6 22L16 8';
const FLAME = 'M12 2c1 4 6 7 6 13a6 6 0 0 1-12 0c0-3 2-4.5 3-7 .5 1.5 1.5 2.5 2.5 3C11 8 11 5 12 2z';
const SPARK = 'M12 3l1.8 6.2L20 11l-6.2 1.8L12 19l-1.8-6.2L4 11l6.2-1.8z';

/** Positions déterministes (pas d'aléa : rendu identique d'une fois sur l'autre, donc testable). */
const spread = (i: number, n: number, from = 6, to = 94) => from + ((to - from) * (i + 0.5)) / n + ((i * 37) % 7) - 3;

/** Une scène décorative de ~96 px de haut, `aria-hidden`, sans interaction. */
export function scene(kind: Scene): HTMLElement {
  const root = span(`amb amb--${kind}`);
  root.setAttribute('aria-hidden', 'true');
  root.dataset.scene = kind;
  if (kind === 'ange') {
    root.append(
      part('amb__halo', '0 0 40 14', '<ellipse cx="20" cy="7" rx="16" ry="4.5" fill="none" stroke="#f3d98a" stroke-width="2.4"/>'),
      part('amb__wing amb__wing--l', '0 0 60 50', '<path d="M58 40C40 44 20 36 4 10c14 2 24 6 30 12-2-6-4-10-6-14 14 4 24 14 30 32z" fill="#fff8ef" stroke="#e8d4b8" stroke-width="1.5"/>'),
      part('amb__wing amb__wing--r', '0 0 60 50', '<path d="M2 40C20 44 40 36 56 10c-14 2-24 6-30 12 2-6 4-10 6-14C18 12 8 22 2 40z" fill="#fff8ef" stroke="#e8d4b8" stroke-width="1.5"/>'),
      part('amb__core', '0 0 24 24', `<path d="${HEART}" fill="#f4a5b4"/>`),
    );
    for (let i = 0; i < 6; i++) root.append(part('amb__fall', '0 0 24 24', `<path d="${FEATHER}" fill="#fffaf2" stroke="#e8d4b8" stroke-width="1.4" stroke-linejoin="round"/>`, `left:${spread(i, 6)}%;--d:${(i * 0.9).toFixed(1)}s;--t:${(5 + (i % 3)).toFixed(1)}s;--dx:${(i % 2 ? 1 : -1) * (10 + i * 3)}px;--rot:${40 + i * 25}deg`));
    for (let i = 0; i < 4; i++) root.append(part('amb__rise', '0 0 24 24', `<path d="${HEART}" fill="#f4a5b4"/>`, `left:${spread(i, 4, 14, 86)}%;--d:${(i * 1.1 + 0.4).toFixed(1)}s;--t:${(4 + (i % 2)).toFixed(1)}s`));
  } else if (kind === 'demon') {
    root.append(span('amb__glow'));
    root.append(
      part('amb__horn amb__horn--l', '0 0 20 28', '<path d="M16 26C4 22 2 10 6 2c2 8 8 12 14 14z" fill="#b30c25" stroke="#ff6b6b" stroke-width="1"/>'),
      part('amb__horn amb__horn--r', '0 0 20 28', '<path d="M4 26c12-4 14-16 10-24-2 8-8 12-14 14z" fill="#b30c25" stroke="#ff6b6b" stroke-width="1"/>'),
      part('amb__core amb__core--demon', '0 0 24 24', `<path d="${HEART}" fill="#c3162f"/><path d="M7 10l3 1.2M17 10l-3 1.2" stroke="#ffd2a8" stroke-width="1.4" stroke-linecap="round"/><path d="M9 14.5c1.6 1.4 4.4 1.4 6 0" fill="none" stroke="#ffd2a8" stroke-width="1.4" stroke-linecap="round"/>`),
      part('amb__tail', '0 0 40 30', '<path d="M2 26C14 26 18 8 30 8" fill="none" stroke="#c3162f" stroke-width="3" stroke-linecap="round"/><path d="M28 2l10 6-10 6z" fill="#c3162f"/>'),
    );
    for (let i = 0; i < 5; i++) root.append(part('amb__flame', '0 0 24 24', `<path d="${FLAME}" fill="${i % 2 ? '#ff7a2f' : '#ff4b3a'}"/>`, `left:${spread(i, 5, 8, 92)}%;--d:${(i * 0.37).toFixed(2)}s;--s:${(0.8 + (i % 3) * 0.2).toFixed(2)}`));
    for (let i = 0; i < 4; i++) root.append(part('amb__rise amb__spark', '0 0 24 24', `<path d="${SPARK}" fill="#ffb347"/>`, `left:${spread(i, 4, 16, 84)}%;--d:${(i * 0.8).toFixed(1)}s;--t:${(2.6 + (i % 2)).toFixed(1)}s`));
  } else {
    root.append(
      part('amb__bow', '0 0 40 56', '<path d="M10 4C34 14 34 42 10 52" fill="none" stroke="#d9a441" stroke-width="3" stroke-linecap="round"/><path d="M10 4L10 52" stroke="#f4ede4" stroke-width="1.2"/>'),
      part('amb__arrow', '0 0 70 16', '<path d="M2 8h56" stroke="#d9a441" stroke-width="2.4" stroke-linecap="round"/><path d="M56 3l12 5-12 5z" fill="#e63950"/><path d="M2 8l-2-5M6 8L3 3M2 8l-2 5M6 8l-3 5" stroke="#f4ede4" stroke-width="1.4" stroke-linecap="round"/>'),
    );
    for (let i = 0; i < 5; i++) root.append(part('amb__rise', '0 0 24 24', `<path d="${HEART}" fill="${i % 2 ? '#f4a5b4' : '#e63950'}"/>`, `left:${spread(i, 5, 30, 94)}%;--d:${(i * 0.7).toFixed(1)}s;--t:${(3.4 + (i % 3) * 0.5).toFixed(1)}s`));
  }
  return root;
}

// ---------------------------------------------------------------- emblèmes des dieux (originaux, stylisés)

const EMBLEME_SVG: Record<Embleme, string> = {
  fleche: '<path d="M8 40L36 12" /><path d="M36 12l-10 1.5M36 12l-1.5 10"/><path d="M8 40l-1-6M8 40l6 1M12 36l-1-6M12 36l6 1"/><path d="M34 34c-3-3 0-6 2-4 2-2 5 1 2 4l-2 2z" fill="currentColor" stroke="none"/>',
  coquille: '<path d="M24 40L8 22a17 17 0 0 1 32 0z"/><path d="M24 40L14 15M24 40V10M24 40l10-25"/><path d="M16 44h16"/>',
  rose: '<circle cx="24" cy="18" r="10"/><path d="M24 18m-5 0a5 5 0 1 1 5 5M24 28v16"/><path d="M24 36c-6-1-9-4-10-8 5 0 9 3 10 8zM24 38c5-1 8-3 9-7-4 0-8 2-9 7z"/>',
  disque: '<circle cx="24" cy="18" r="7"/><path d="M12 34C3 26 5 10 17 9M36 34c9-8 7-24-5-25"/><path d="M12 34h24M16 40h16"/>',
  collier: '<path d="M6 12C10 36 38 36 42 12" fill="none"/><circle cx="9" cy="22" r="2.4"/><circle cx="14" cy="29" r="2.4"/><circle cx="21" cy="33" r="2.4"/><circle cx="29" cy="33" r="2.4"/><circle cx="36" cy="29" r="2.4"/><circle cx="41" cy="22" r="2.4"/><path d="M24 36l-3 5 3 4 3-4z" fill="currentColor"/>',
  papillon: '<path d="M24 22C14 6 4 10 8 22c2 7 12 6 16 0zM24 22c10-16 20-12 16 0-2 7-12 6-16 0z"/><path d="M24 22c-8 6-12 18-6 20 4 1 6-8 6-20zM24 22c8 6 12 18 6 20-4 1-6-8-6-20z"/><path d="M24 14v14M20 8c2 2 3 4 4 6M28 8c-2 2-3 4-4 6"/>',
};

/** Emblème d'un dieu : tracé fin, couleur de l'accent. */
export function emblem(e: Embleme, size = 36): SVGSVGElement {
  const t = svg('0 0 48 48', EMBLEME_SVG[e], 'emblem');
  t.setAttribute('width', String(size));
  t.setAttribute('height', String(size));
  return t;
}

/** Bandeau du dieu guide : emblème, nom, une phrase d'ambiance. Lisible sans animation. */
export function godBanner(d: Dieu, phrase: string): HTMLElement {
  const box = document.createElement('div');
  box.className = 'god';
  box.dataset.testid = 'god';
  box.setAttribute('data-god', d.id);
  const p = document.createElement('p');
  p.className = 'god__text';
  const name = document.createElement('strong');
  name.textContent = d.nom;
  const em = document.createElement('em');
  em.textContent = ` · ${d.domaine}`;
  p.append(name, em);
  const line = document.createElement('span');
  line.className = 'god__line';
  line.setAttribute('data-testid', 'god-phrase');
  line.textContent = phrase;
  p.append(line);
  box.append(emblem(d.embleme, 40), p);
  box.setAttribute('data-testid', 'god');
  return box;
}

// ---------------------------------------------------------------- cartes retournées

/** Le dos d'une carte : motif discret, sans texte. */
function cardBack(kind: Scene): HTMLElement {
  const b = span('flip__back');
  b.setAttribute('aria-hidden', 'true');
  b.append(svg('0 0 24 24', kind === 'demon' ? `<path d="${FLAME}" fill="currentColor"/>` : `<path d="${HEART}" fill="currentColor"/>`, 'flip__logo'));
  return b;
}

/**
 * Enveloppe une carte (le blockquote existant, avec ses identifiants de test) dans un retournement :
 * le dos apparaît, puis la carte se retourne. Le texte est dans le DOM dès le départ (lecteurs d'écran, tests) ;
 * sous `prefers-reduced-motion` il n'y a aucun mouvement, la carte est simplement posée.
 */
export function flipIn(card: HTMLElement, kind: Scene = 'cupidon'): HTMLElement {
  const wrap = span('flip');
  wrap.dataset.flip = kind;
  const inner = span('flip__inner');
  card.classList.add('flip__front');
  inner.append(cardBack(kind), card);
  wrap.append(inner);
  return wrap;
}
