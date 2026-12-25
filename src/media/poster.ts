/**
 * Poster des vidéos ajoutées par le client : une image extraite à l'import (vidéo → canvas → JPEG).
 *
 * - Le poster est un fichier DÉRIVÉ, stocké à part (MediaRecord.poster). La vidéo elle-même n'est
 *   jamais passée par un canvas ni recompressée : ses octets restent ceux de l'import (hors métadonnées).
 * - Le poster compte dans le budget et dans l'annonce d'espace (MediaRecord.size = vidéo + poster).
 * - Le JPEG produit par canvas ne contient aucune métadonnée (ni GPS, ni appareil).
 * - Si aucune image ne peut être extraite, c'est que ce téléphone ne sait pas décoder la vidéo :
 *   l'import est refusé avant l'annonce (elle ne pourrait pas être affichée).
 */
export const POSTER_QUALITY = 0.92;
const TIMEOUT_MS = 20_000;

export class PosterError extends Error {}

export async function extractPoster(video: Blob): Promise<Blob> {
  const url = URL.createObjectURL(video);
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new PosterError('délai dépassé')), TIMEOUT_MS);
      const fail = () => {
        clearTimeout(timer);
        reject(new PosterError(`décodage impossible (code ${v.error?.code ?? '?'})`));
      };
      v.addEventListener('error', fail, { once: true });
      v.addEventListener(
        'loadeddata',
        () => {
          // Une image un peu après le début (souvent noire à 0 s), sans dépasser la vidéo.
          const t = Number.isFinite(v.duration) && v.duration > 0 ? Math.min(0.5, v.duration / 3) : 0;
          if (t === 0) {
            clearTimeout(timer);
            resolve();
            return;
          }
          v.addEventListener('seeked', () => (clearTimeout(timer), resolve()), { once: true });
          v.currentTime = t;
        },
        { once: true },
      );
      v.src = url;
    });
    if (!v.videoWidth || !v.videoHeight) throw new PosterError('dimensions inconnues');
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const g = c.getContext('2d');
    if (!g) throw new PosterError('canvas indisponible');
    g.drawImage(v, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', POSTER_QUALITY));
    if (!blob) throw new PosterError('encodage du poster impossible');
    return blob;
  } finally {
    v.removeAttribute('src');
    v.load();
    URL.revokeObjectURL(url);
  }
}
