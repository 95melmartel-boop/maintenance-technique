/** Affichage permanent de l'espace utilisé + protection contre l'effacement. */
import type { MediaStore } from '../media/db.ts';
import { APP_BUDGET, formatBytes, getEstimate, type PersistState } from '../media/quota.ts';

const PERSIST_LABEL: Record<PersistState, string> = {
  granted: 'Vos médias sont protégés contre l’effacement automatique : oui',
  denied: 'Vos médias sont protégés contre l’effacement automatique : non',
  unsupported: 'Vos médias sont protégés contre l’effacement automatique : information indisponible',
};

export function storageBar(store: MediaStore, persist: () => PersistState | null): { el: HTMLElement; refresh: () => Promise<void> } {
  const el = document.createElement('div');
  el.className = 'storage';
  el.setAttribute('data-testid', 'storage');
  el.setAttribute('aria-live', 'polite');
  const refresh = async () => {
    const used = await store.usage();
    const est = await getEstimate();
    const free = est?.quota != null ? Math.max(0, est.quota - (est.usage ?? 0)) : null;
    const p = persist();
    el.textContent =
      `Espace utilisé : ${formatBytes(used, 'ceil')} sur ${formatBytes(APP_BUDGET)}` +
      (free !== null ? `. Place disponible sur ce téléphone : ${formatBytes(free, 'floor')} (l’espace réel peut être inférieur)` : '') +
      (p ? `. ${PERSIST_LABEL[p]}` : '');
    el.dataset.used = String(used);
  };
  return { el, refresh };
}
