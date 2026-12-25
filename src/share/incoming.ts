/**
 * Réception par le partage Android (`share_target` du manifeste). Le service worker (public/share-target-sw.js,
 * voir vite.config.ts) reçoit le POST, dépose le fichier chiffré (illisible sans la phrase) dans le cache
 * `cb-share-inbox` puis redirige vers `./?share=1`. L'app le reprend ici, puis l'efface du cache.
 */
export const INBOX_CACHE = 'cb-share-inbox';
export const INBOX_PATH = 'share-pending';

/** En-tête d'un partage chiffré valide (même contrôle que le service worker et que decryptPayload). */
export function hasValidShareHeader(head: Uint8Array, size: number): boolean {
  if (head.length < 30 || size < 30 + 16 + 8) return false;
  const iterations = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(2);
  return head[0] === 1 && head[1] >= 12 && head[1] <= 24 && iterations >= 600_000 && iterations <= 10_000_000;
}

/**
 * Reprend le fichier déposé par le service worker, PUIS vide toujours le cache temporaire (au démarrage, même sans
 * partage en attente : aucun fichier ne doit y traîner). Un fichier sans en-tête valide est ignoré.
 */
export async function takeIncomingShare(): Promise<File | null> {
  const wanted = new URLSearchParams(location.search).has('share');
  if (wanted) history.replaceState(null, '', location.pathname + location.hash);
  try {
    let file: File | null = null;
    if (wanted) {
      const cache = await caches.open(INBOX_CACHE);
      const res = await cache.match(new URL(INBOX_PATH, document.baseURI).href);
      if (res) {
        const blob = await res.blob();
        if (hasValidShareHeader(new Uint8Array(await blob.slice(0, 30).arrayBuffer()), blob.size)) file = new File([blob], 'partage.bin', { type: 'application/octet-stream' });
      }
    }
    await caches.delete(INBOX_CACHE);
    return file;
  } catch {
    return null;
  }
}
