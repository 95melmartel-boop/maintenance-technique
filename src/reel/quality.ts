/**
 * Repli qualité (§4) : déclenché UNIQUEMENT si l'appareil ne suit pas, et TOUJOURS annoncé au client.
 *
 * Mesure : HTMLVideoElement.getVideoPlaybackQuality() pendant la lecture (images perdues / images
 * présentées) + erreur de décodage (`error` sur la vidéo). Le repli consiste à arrêter la lecture et à
 * afficher l'image fixe (poster) du média ; le fichier vidéo stocké n'est jamais modifié ni recompressé.
 *
 * Les seuils sont des valeurs de départ : À VALIDER SUR LE XIAOMI 17 (Chromium headless ne reproduit pas
 * le décodeur matériel du téléphone). Voir docs/affichage.md.
 */

export interface PlaybackSample {
  totalVideoFrames: number;
  droppedVideoFrames: number;
}

/** Pas de jugement avant ce nombre d'images (démarrage, mise en cache). */
export const MIN_FRAMES = 90;
/** Au-delà de 10 % d'images perdues, la lecture saccade visiblement. */
export const MAX_DROP_RATIO = 0.1;

export type Verdict = 'ok' | 'wait' | 'stutter';

export function assessPlayback(s: PlaybackSample | null): Verdict {
  if (!s || s.totalVideoFrames < MIN_FRAMES) return 'wait';
  return s.droppedVideoFrames / s.totalVideoFrames > MAX_DROP_RATIO ? 'stutter' : 'ok';
}

export type FallbackReason = 'stutter' | 'decode';

/** Message au client, en clair : ce qui se passe, ce qui est affiché, ce qui n'a pas changé. */
export function fallbackMessage(reason: FallbackReason): string {
  const why =
    reason === 'decode'
      ? 'Ce téléphone n’arrive pas à lire cette vidéo.'
      : 'Ce téléphone n’arrive pas à lire cette vidéo sans saccades.';
  return `${why} Son image fixe est affichée à la place. La vidéo d’origine reste intacte : rien n’a été effacé ni dégradé.`;
}

/**
 * Surveille une vidéo ; appelle `onFallback` une seule fois si l'appareil ne suit pas.
 * Renvoie une fonction d'arrêt.
 */
export function watchPlayback(video: HTMLVideoElement, onFallback: (r: FallbackReason) => void, intervalMs = 1000): () => void {
  let done = false;
  const fire = (r: FallbackReason) => {
    if (done) return;
    done = true;
    stop();
    onFallback(r);
  };
  const onError = () => fire('decode');
  video.addEventListener('error', onError);
  const timer = setInterval(() => {
    if (video.paused || typeof video.getVideoPlaybackQuality !== 'function') return;
    const q = video.getVideoPlaybackQuality();
    if (assessPlayback(q) === 'stutter') fire('stutter');
  }, intervalMs);
  function stop() {
    clearInterval(timer);
    video.removeEventListener('error', onError);
  }
  if (video.error) queueMicrotask(onError);
  return () => {
    done = true;
    stop();
  };
}
