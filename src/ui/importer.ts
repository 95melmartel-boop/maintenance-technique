/**
 * Ajout / remplacement d'un média : choix du fichier → annonce de l'espace (ce que le fichier occupera,
 * ce qui restera) → confirmation → import. Refus clairs (format, quota, budget).
 *
 * Plafond de 3 médias par mois tenu PAR L'INTERFACE : à 3/3, le bouton « Ajouter » devient « Remplacer »
 * et un sélecteur de miniatures dit clairement lequel sera écrasé. Aucun échec silencieux.
 */
import type { MediaRecord, MediaStore } from '../media/db.ts';
import { commitClientImport, prepareClientImport, refusalMessage } from '../media/import.ts';
import type { UrlScope } from '../media/urls.ts';
import { addMode, slotLabel } from '../reel/logic.ts';

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...c: Array<Node | string>) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...c);
  return e;
}

export interface ImporterProps {
  store: MediaStore;
  month: number;
  records: MediaRecord[];
  urls: UrlScope;
  /** Index du média actuellement affiché dans la roulette (présélection du remplacement). */
  currentIndex: () => number;
  /** Appelé après un import réussi (l'écran est redessiné) avec le message à afficher et l'id du média concerné. */
  onDone: (message: string, id: string) => void;
  flash?: string | null;
}

export function importButton(p: ImporterProps): HTMLElement {
  const { store, month, records } = p;
  const mode = addMode(records.length);
  const input = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/avif,video/mp4,video/quicktime', class: 'import__input', 'data-testid': 'import-input' });
  const btn = h('button', { type: 'button', class: 'import__btn', 'data-testid': 'import-btn', 'data-mode': mode.mode }, mode.mode === 'add' ? '+ Ajouter' : '↻ Remplacer');
  const panel = h('div', { class: 'import__panel', role: 'status', 'aria-live': 'polite', 'data-testid': 'import-panel', hidden: '' });
  const wrap = h('div', { class: 'import' }, btn, input, panel);
  let replaceId: string | null = null;

  const show = (state: string, ...c: Array<Node | string>) => {
    panel.hidden = false;
    panel.dataset.state = state;
    panel.replaceChildren(...c);
  };

  /** Sélecteur des 3 miniatures : lequel sera écrasé. */
  const pickSlot = () => {
    replaceId = records[Math.min(p.currentIndex(), records.length - 1)].id;
    const thumbs = h('div', { class: 'slots', role: 'radiogroup', 'aria-label': 'Média à remplacer' });
    const info = h('p', { class: 'slots__info', 'data-testid': 'replace-info' });
    const go = h('button', { type: 'button', 'data-testid': 'replace-go' }, 'Choisir le nouveau fichier…');
    const refresh = () => {
      const i = records.findIndex((r) => r.id === replaceId);
      info.textContent = `Ce mois contient déjà 3 médias. Le média ${i + 1} / ${records.length} sera effacé de ce téléphone et remplacé par le nouveau.`;
      for (const b of Array.from(thumbs.children) as HTMLElement[]) {
        const on = b.dataset.id === replaceId;
        b.setAttribute('aria-checked', String(on));
        b.classList.toggle('slot--on', on);
      }
    };
    records.forEach((r, i) => {
      const src = r.kind === 'photo' ? r.blob : r.poster;
      const img = src ? h('img', { class: 'slot__img', src: p.urls.url(src), alt: '' }) : h('span', { class: 'slot__img slot__img--video' }, '▶');
      const b = h('button', { type: 'button', class: 'slot', role: 'radio', 'data-id': r.id, 'data-testid': `slot-${i}`, 'aria-label': `Média ${slotLabel(i, records.length, r.cover)}` }, img, h('span', { class: 'slot__label' }, slotLabel(i, records.length, r.cover)));
      b.addEventListener('click', () => {
        replaceId = r.id;
        refresh();
      });
      thumbs.append(b);
    });
    const cancel = h('button', { type: 'button' }, 'Annuler');
    cancel.addEventListener('click', () => (panel.hidden = true));
    go.addEventListener('click', () => input.click());
    show('pick', h('p', { class: 'slots__title' }, 'Quel média remplacer ?'), thumbs, info, go, cancel);
    refresh();
  };

  btn.addEventListener('click', () => (mode.mode === 'add' ? input.click() : pickSlot()));

  if (p.flash) show('done', p.flash);

  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    show('checking', 'Vérification du fichier et de l’espace disponible…');
    try {
      const prepared = await prepareClientImport(store, file, month, { replaceId });
      const { plan } = prepared;
      if (!plan.ok) {
        show('refused', plan.message);
        return;
      }
      const ok = h('button', { type: 'button', 'data-testid': 'import-confirm' }, prepared.replace ? 'Remplacer' : 'Importer');
      const cancel = h('button', { type: 'button' }, 'Annuler');
      show('confirm', h('p', {}, plan.message), ok, cancel);
      cancel.addEventListener('click', () => (panel.hidden = true));
      ok.addEventListener('click', async () => {
        show('importing', 'Import en cours… (métadonnées GPS retirées, image intacte)');
        try {
          const rec = await commitClientImport(store, prepared);
          const msg = prepared.replace ? 'Média remplacé.' : 'Média ajouté.';
          show('done', msg);
          p.onDone(msg, rec.id);
        } catch (e) {
          show('refused', refusalMessage(e));
        }
      });
    } catch (e) {
      show('refused', refusalMessage(e));
    }
  });
  return wrap;
}
