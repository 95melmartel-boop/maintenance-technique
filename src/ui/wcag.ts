/** Contraste WCAG 2.x (luminance relative sRGB, rapport de contraste). */
export type RGB = readonly [number, number, number];

const lin = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

export function luminance([r, g, b]: RGB): number {
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a: RGB, b: RGB): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Texte semi-transparent sur un fond : couleur effective. */
export function blend(fg: RGB, alpha: number, bg: RGB): RGB {
  return [0, 1, 2].map((i) => fg[i] * alpha + bg[i] * (1 - alpha)) as unknown as RGB;
}

/**
 * Pire contraste d'un texte de couleur `fg` (opacité `alpha`) sur un ensemble de pixels RGBA (`data`, 4 octets par pixel).
 * `percentile` : on ignore le 1 % de pixels le plus défavorable (grain isolé) ; 0 = pire pixel absolu.
 */
export function worstContrast(fg: RGB, alpha: number, data: ArrayLike<number>, percentile = 0.01): number {
  const ratios: number[] = [];
  for (let i = 0; i + 3 < data.length; i += 4) {
    const bg: RGB = [data[i], data[i + 1], data[i + 2]];
    ratios.push(contrast(blend(fg, alpha, bg), bg));
  }
  if (ratios.length === 0) return Infinity;
  ratios.sort((a, b) => a - b);
  return ratios[Math.min(ratios.length - 1, Math.floor(ratios.length * percentile))];
}
