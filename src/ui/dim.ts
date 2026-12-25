/**
 * Luminosité à l'ouverture : l'app démarre au plus bas (un voile noir sur tout l'écran) et c'est la cliente qui la remonte.
 * Le web ne peut pas régler la luminosité réelle du téléphone : on assombrit l'affichage de l'app, rien de plus.
 * Le niveau n'est jamais mémorisé : à chaque ouverture (ou retour dans l'app), on repart du plus bas.
 */
export const DIM_MIN = 0.2;

/** Opacité du voile noir pour un niveau de luminosité (DIM_MIN … 1). */
export const veilOpacity = (level: number): number => Math.round((1 - Math.min(1, Math.max(DIM_MIN, level))) * 100) / 100;

export function mountDim(): { el: HTMLElement; reset: () => void } {
  const veil = document.createElement('div');
  veil.className = 'dim__veil';
  veil.setAttribute('data-testid', 'dim-veil');
  veil.setAttribute('aria-hidden', 'true');

  const box = document.createElement('div');
  box.className = 'dim';
  box.setAttribute('data-testid', 'dim');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dim__btn';
  btn.textContent = '☀';
  btn.setAttribute('aria-label', 'Luminosité');
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('data-testid', 'dim-btn');
  const range = document.createElement('input');
  range.type = 'range';
  range.className = 'dim__range';
  range.min = String(DIM_MIN * 100);
  range.max = '100';
  range.step = '5';
  range.hidden = true;
  range.setAttribute('aria-label', 'Luminosité de l’app');
  range.setAttribute('data-testid', 'dim-range');
  box.append(btn, range);

  const apply = (level: number) => {
    veil.style.opacity = String(veilOpacity(level));
  };
  const reset = () => {
    range.value = String(DIM_MIN * 100);
    apply(DIM_MIN);
  };
  btn.addEventListener('click', () => {
    range.hidden = !range.hidden;
    btn.setAttribute('aria-expanded', String(!range.hidden));
  });
  range.addEventListener('input', () => apply(Number(range.value) / 100));
  // Retour dans l'app après une mise en arrière-plan : on repart du plus bas.
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 3000) reset();
  });
  reset();
  const wrap = document.createElement('div');
  wrap.append(veil, box);
  return { el: wrap, reset };
}
