/**
 * « Le dévoilement » (§2 bis) : changement de mois animé, uniquement en transform + opacity (compositeur).
 *
 * Écran = [.bg flou (couverture du mois suivant)] [.media photo] [.lower > .lower__page grille].
 * Sens suivant : l'écran sortant est AU-DESSUS de l'entrant (qui est déjà entièrement décodé et posé dessous) :
 *   1. la grille se soulève comme une page de calendrier mural (rotation 3D autour de son bord haut, ombre) ;
 *   2. la photo sortante s'estompe ; le fond flouté — déjà calculé — MONTE de la zone de la grille vers la zone
 *      média puis cède la place, en fondu croisé, à la photo nette de l'écran entrant (même cadrage, pixel sur pixel) ;
 *   3. la photo nette arrive avec un zoom arrière 1,04 → 1 ;
 *   4. la nouvelle grille se pose (fondu), avec son propre fond flouté.
 * Sens précédent : les MÊMES animations jouées à l'envers sur l'écran entrant, placé au-dessus.
 * Aucune propriété autre que transform et opacity n'est animée ; aucun filtre ; aucun pixel du média net n'est recalculé.
 */
import { EASE } from '../opening/opening.ts';

export const REVEAL_MS = 600;
export const FADE_MS = 200;

export type RevealKind = 'month' | 'cover' | 'fade';

export interface RevealArgs {
  kind: RevealKind;
  /** Écran dessiné au-dessus pendant l'animation. */
  top: HTMLElement;
  bottom: HTMLElement;
  /** Joue les animations à l'envers (mois précédent). */
  reverse: boolean;
}

export interface Reveal {
  /** Se résout quand l'animation est terminée (ou terminée de force). */
  finished: Promise<void>;
  /** Termine immédiatement l'animation (état final) ; idempotent. */
  finish(): void;
  /** Nettoie les animations (rend les éléments à leur état de repos). */
  cleanup(): void;
}

const part = (s: HTMLElement, sel: string) => s.querySelector<HTMLElement>(sel);

export function playReveal({ kind, top, bottom, reverse }: RevealArgs): Reveal {
  const anims: Animation[] = [];
  const timing = (ms: number): KeyframeAnimationOptions => ({ duration: ms, easing: EASE, fill: 'both', direction: reverse ? 'reverse' : 'normal' });
  const add = (el: Element | null, frames: Keyframe[], ms = REVEAL_MS) => {
    if (el) anims.push(el.animate(frames, timing(ms)));
  };

  if (kind === 'fade') {
    // prefers-reduced-motion ou saut de plusieurs mois : simple fondu de 200 ms de l'écran entrant.
    anims.push(top.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'linear', fill: 'both' }));
  } else if (kind === 'cover') {
    // La couverture est une page : elle se soulève (ou retombe) sur le mois.
    add(top, [
      { transform: 'rotateX(0deg)', opacity: 1, offset: 0 },
      { opacity: 1, offset: 0.55 },
      { transform: 'rotateX(70deg) translateY(-4%)', opacity: 0, offset: 1 },
    ]);
    add(bottom, [{ transform: 'scale(1.04)' }, { transform: 'scale(1)' }]);
  } else {
    // 1. la page (grille) se soulève, avec son ombre
    add(part(top, '.lower__page'), [
      { transform: 'rotateX(0deg)', opacity: 1, offset: 0 },
      { opacity: 1, offset: 0.55 },
      { transform: 'rotateX(86deg)', opacity: 0, offset: 1 },
    ]);
    add(part(top, '.lower__shadow'), [{ opacity: 0, offset: 0 }, { opacity: 0.9, offset: 0.3 }, { opacity: 0, offset: 0.85 }, { opacity: 0, offset: 1 }]);
    // 2. la photo sortante s'estompe ; le fond flouté monte, puis fondu croisé vers la photo nette
    add(part(top, '.media'), [
      { opacity: 1, transform: 'translateY(0)', offset: 0 },
      { opacity: 1, offset: 0.08 },
      { opacity: 0, transform: 'translateY(-3%)', offset: 0.7 },
      { opacity: 0, transform: 'translateY(-3%)', offset: 1 },
    ]);
    add(part(top, '.bg'), [
      { transform: 'translateY(0)', opacity: 1, offset: 0 },
      { transform: 'translateY(-32%)', opacity: 1, offset: 0.45 },
      { transform: 'translateY(-50%)', opacity: 0.55, offset: 0.75 },
      { transform: 'translateY(-50%)', opacity: 0, offset: 1 },
    ]);
    // 3. la photo nette arrive avec un zoom arrière 1,04 → 1
    add(part(bottom, '.media'), [{ transform: 'scale(1.04)' }, { transform: 'scale(1)' }]);
    // 4. la nouvelle grille se pose
    add(part(bottom, '.lower__page'), [
      { opacity: 0, transform: 'translateY(10px)', offset: 0 },
      { opacity: 0, transform: 'translateY(10px)', offset: 0.55 },
      { opacity: 1, transform: 'none', offset: 1 },
    ]);
  }

  const finished = Promise.all(anims.map((a) => a.finished.catch(() => undefined))).then(() => undefined);
  return {
    finished,
    finish: () => anims.forEach((a) => a.finish()),
    cleanup: () => anims.forEach((a) => a.cancel()),
  };
}
