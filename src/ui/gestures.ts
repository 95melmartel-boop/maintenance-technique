/**
 * Swipe vertical = changement de mois. Distinct du swipe horizontal de la roulette :
 * la direction est décidée au 1er mouvement (verticale seulement si nettement plus verticale qu'horizontale) ;
 * un geste horizontal est laissé au navigateur (scroll-snap de la roulette, `touch-action: pan-x`).
 */
export interface SwipeOptions {
  /** Distance minimale (px). */
  distance?: number;
  /** Vitesse suffisante (px/ms) pour valider un geste plus court. */
  velocity?: number;
}

export type SwipeDecision = 'pending' | 'vertical' | 'horizontal';

/** Décision pure, testable : direction du geste d'après le déplacement depuis le début. */
export function classify(dx: number, dy: number, slop = 10): SwipeDecision {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < slop && ay < slop) return 'pending';
  return ay > ax * 1.4 ? 'vertical' : 'horizontal';
}

/** +1 = mois suivant (on remonte la page), −1 = précédent ; 0 = geste insuffisant. */
export function swipeStep(dy: number, dt: number, { distance = 56, velocity = 0.5 }: SwipeOptions = {}): -1 | 0 | 1 {
  const fast = Math.abs(dy) >= 24 && Math.abs(dy) / Math.max(dt, 1) >= velocity;
  if (Math.abs(dy) < distance && !fast) return 0;
  return dy < 0 ? 1 : -1;
}

export function onVerticalSwipe(target: HTMLElement, cb: (step: 1 | -1) => void, opts: SwipeOptions = {}): () => void {
  let start: { x: number; y: number; t: number; id: number } | null = null;
  let decision: SwipeDecision = 'pending';
  const down = (e: PointerEvent) => {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    start = { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId };
    decision = 'pending';
  };
  const move = (e: PointerEvent) => {
    if (!start || e.pointerId !== start.id || decision !== 'pending') return;
    decision = classify(e.clientX - start.x, e.clientY - start.y);
  };
  const up = (e: PointerEvent) => {
    if (!start || e.pointerId !== start.id) return;
    const s = start;
    start = null;
    if (decision === 'horizontal') return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (classify(dx, dy) !== 'vertical') return;
    const step = swipeStep(dy, e.timeStamp - s.t, opts);
    if (step !== 0) cb(step);
  };
  const cancel = () => (start = null); // le navigateur a pris le geste (scroll horizontal de la roulette)
  target.addEventListener('pointerdown', down);
  target.addEventListener('pointermove', move);
  target.addEventListener('pointerup', up);
  target.addEventListener('pointercancel', cancel);
  return () => {
    target.removeEventListener('pointerdown', down);
    target.removeEventListener('pointermove', move);
    target.removeEventListener('pointerup', up);
    target.removeEventListener('pointercancel', cancel);
  };
}
