/**
 * Fond « verre dépoli » : calcul UNIQUE d'une image floue dérivée de la couverture d'un mois.
 *
 * Le flou n'est jamais recalculé à l'affichage ni animé : l'écran affiche cette image déjà prête
 * (stockée en IndexedDB, magasin `blur`) et l'animation ne fait que la déplacer / la fondre (transform, opacity).
 * Le média net n'est jamais modifié : on lit ses pixels, on n'écrit rien dedans.
 *
 * Rendu : cadrage « cover » au rapport de la zone média (pour que le fondu flou → net tombe pixel sur pixel),
 * flou gaussien large, saturation légèrement relevée, léger grain fixe (anti-bandes) cuit dans l'image.
 */
import type { MediaRecord } from '../media/db.ts';
import { extractPoster } from '../media/poster.ts';

export const BLUR_HEIGHT = 1000; // px : suffisant, le flou ne contient plus de hautes fréquences
export const BLUR_SIGMA = 0.034; // écart-type du flou, en part de la largeur
export const GRAIN = 5; // amplitude du grain (sur 255)
export const BLUR_MIME = 'image/webp';

/** Image source du flou : la photo, ou le poster d'une vidéo (jamais la vidéo décodée à l'affichage). */
export async function blurSource(r: MediaRecord): Promise<Blob> {
  if (r.kind === 'photo') return r.blob;
  return r.poster ?? (await extractPoster(r.blob));
}

/** Génère un PRNG déterministe (mulberry32) : même couverture, même grain. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function computeBlur(source: Blob, aspect: number, seed = 1): Promise<Blob> {
  const H = BLUR_HEIGHT;
  const W = Math.max(8, Math.round(H * aspect));
  const bmp = await createImageBitmap(source, { resizeWidth: Math.min(1600, W * 2), resizeQuality: 'medium' }).catch(() => createImageBitmap(source));
  try {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) throw new Error('canvas indisponible');
    // Cadrage « cover » centré, agrandi d'une marge pour que les bords flous ne s'éclaircissent pas.
    const sigma = W * BLUR_SIGMA;
    const margin = sigma * 2.5;
    const scale = Math.max((W + 2 * margin) / bmp.width, (H + 2 * margin) / bmp.height);
    const dw = bmp.width * scale;
    const dh = bmp.height * scale;
    if ('filter' in (g as object)) {
      g.filter = `blur(${sigma.toFixed(1)}px) saturate(1.12)`;
      g.drawImage(bmp, (W - dw) / 2, (H - dh) / 2, dw, dh);
      g.filter = 'none';
    } else {
      // Repli : réductions successives (équivalent d'un flou) puis agrandissement lissé.
      let cur: CanvasImageSource = bmp;
      let cw = bmp.width;
      let ch = bmp.height;
      while (cw > 24) {
        const t = document.createElement('canvas');
        t.width = Math.max(1, Math.round(cw / 2));
        t.height = Math.max(1, Math.round(ch / 2));
        t.getContext('2d')!.drawImage(cur, 0, 0, t.width, t.height);
        cur = t;
        cw = t.width;
        ch = t.height;
      }
      const g2 = c.getContext('2d')!;
      g2.imageSmoothingQuality = 'high';
      g2.drawImage(cur, (W - dw) / 2, (H - dh) / 2, dw, dh);
    }
    // Grain fixe (verre dépoli) : bruit lumineux discret, identique sur les 3 canaux.
    const img = g.getImageData(0, 0, W, H);
    const d = img.data;
    const rnd = prng(seed);
    for (let i = 0; i < d.length; i += 4) {
      const n = (rnd() + rnd() - 1) * GRAIN;
      d[i] += n;
      d[i + 1] += n;
      d[i + 2] += n;
    }
    g.putImageData(img, 0, 0);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, BLUR_MIME, 0.88));
    if (!blob) throw new Error('encodage du flou impossible');
    return blob;
  } finally {
    bmp.close();
  }
}
