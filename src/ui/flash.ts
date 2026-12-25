/** Notre coin > Photo : envoyer / ouvrir une photo éphémère (une seule vue, 10 s). */
import type { MediaStore } from '../media/db.ts';
import type { Edition } from '../manifest/schema.ts';
import { asFile, nextShareName, receiveErrorMessage, receiveFile } from '../share/channel.ts';
import { buildFlashFile, destroyFlash, FLASH_SECONDS, loadFlash, type FlashRecord } from '../flash/store.ts';

export interface FlashCtx {
  store: MediaStore;
  edition: Edition;
  now: () => number;
  say: (state: string, ...nodes: Array<Node | string>) => void;
  ready: (f: File) => void;
  refresh: () => void;
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...c: Array<Node | string>): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...c);
  return e;
}
const btn = (label: string, testid: string, on: () => void | Promise<void>, cls = '') => {
  const b = h('button', { type: 'button', 'data-testid': testid, ...(cls ? { class: cls } : {}) }, label);
  b.addEventListener('click', () => void on());
  return b;
};

/** Affiche la photo FLASH_SECONDS secondes puis la détruit. Se ferme et détruit aussi si l'app passe en arrière-plan. */
function view(store: MediaStore, rec: FlashRecord, done: () => void): void {
  const url = URL.createObjectURL(rec.blob);
  const layer = h('div', { class: 'flash__view', 'data-testid': 'flash-view', role: 'dialog', 'aria-label': 'Photo éphémère' });
  const img = h('img', { src: url, alt: 'Photo éphémère', draggable: 'false', class: 'flash__img' });
  const count = h('p', { class: 'flash__count', 'data-testid': 'flash-count', 'aria-live': 'off' }, String(FLASH_SECONDS));
  const bar = h('div', { class: 'flash__bar' }, h('i', {}));
  (bar.firstElementChild as HTMLElement).style.animationDuration = `${FLASH_SECONDS}s`;
  layer.append(img, count, bar);
  for (const ev of ['contextmenu', 'dragstart', 'selectstart', 'copy', 'cut']) layer.addEventListener(ev, (e) => e.preventDefault());
  document.body.append(layer);
  let left = FLASH_SECONDS;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    clearInterval(tick);
    document.removeEventListener('visibilitychange', onHide);
    removeEventListener('pagehide', end);
    img.removeAttribute('src');
    URL.revokeObjectURL(url);
    layer.remove();
    void destroyFlash(store, rec.id).then(done);
  };
  const onHide = () => { if (document.visibilityState === 'hidden') end(); };
  const tick = setInterval(() => {
    left -= 1;
    count.textContent = String(Math.max(0, left));
    if (left <= 0) end();
  }, 1000);
  document.addEventListener('visibilitychange', onHide);
  addEventListener('pagehide', end);
}

export function createFlash(ctx: FlashCtx): { render: () => Promise<HTMLElement>; dispose: () => void } {
  let picked: File | null = null;
  const key = () => ctx.store.getMeta<CryptoKey>('share-key');
  const dispose = () => { picked = null; };

  async function render(): Promise<HTMLElement> {
    const root = h('section', { 'data-testid': 'flash' });
    root.append(h('h3', {}, 'Photo éphémère'), h('p', { class: 'share__note' },
      `Une photo qui s’affiche ${FLASH_SECONDS} secondes, une seule fois, puis disparaît de ce téléphone. Elle voyage dans un fichier chiffré, comme l’album. `
      + 'Limite honnête : l’app ne peut pas empêcher une capture d’écran, ni une photo de l’écran avec un autre appareil. Elle empêche seulement l’enregistrement facile (pas de bouton, pas de menu, fermeture si l’app quitte l’écran).'));
    const k = await key();
    if (!k) {
      root.append(h('p', { class: 'share__err', 'data-testid': 'flash-nokey' }, 'Choisissez d’abord la phrase secrète du couple (⋯ → Album et messages) pour envoyer ou recevoir.'));
      return root;
    }
    // Reçue
    const rec = await loadFlash(ctx.store);
    const inbox = h('section', { 'data-testid': 'flash-inbox' }, h('h4', {}, 'Reçue'));
    if (rec) {
      inbox.append(h('p', {}, 'Une photo vous attend.'), btn(`Ouvrir (${FLASH_SECONDS} s, une seule fois)`, 'flash-open', () => view(ctx.store, rec, ctx.refresh), 'share__primary'));
    } else inbox.append(h('p', { class: 'share__note' }, 'Aucune photo en attente.'));
    const input = h('input', { type: 'file', accept: '.bin,application/octet-stream', class: 'import__input', 'data-testid': 'flash-receive-input' });
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      input.value = '';
      const kk = await key();
      if (!f || !kk) return;
      ctx.say('working', 'Ouverture du fichier…');
      try { ctx.say('done', await (await receiveFile(f, { store: ctx.store, base: kk, edition: ctx.edition })).commit()); } catch (e) { ctx.say('refused', receiveErrorMessage(e)); }
    });
    inbox.append(btn('Ouvrir le fichier de l’autre', 'flash-receive-btn', () => input.click()), input);
    // Envoi
    const send = h('section', { 'data-testid': 'flash-send' }, h('h4', {}, 'Envoyer'));
    const pick = h('input', { type: 'file', accept: 'image/*', class: 'import__input', 'data-testid': 'flash-pick-input' });
    const info = h('p', { class: 'share__note', 'data-testid': 'flash-picked' }, picked ? 'Photo choisie. Prête à partir.' : 'Aucune photo choisie.');
    pick.addEventListener('change', () => { picked = pick.files?.[0] ?? null; pick.value = ''; info.textContent = picked ? 'Photo choisie. Prête à partir.' : 'Aucune photo choisie.'; });
    send.append(btn('Choisir ou prendre une photo', 'flash-pick', () => pick.click()), pick, info, btn(`Envoyer (${FLASH_SECONDS} s, une seule vue)`, 'flash-send-btn', async () => {
      if (!picked) return ctx.say('refused', 'Choisissez d’abord une photo.');
      try {
        ctx.ready(asFile(await buildFlashFile(picked, ctx.edition, k, ctx.now()), await nextShareName(ctx.store)));
        picked = null;
        ctx.say('ready');
      } catch (e) { ctx.say('refused', (e as Error).message); }
    }));
    root.append(inbox, send);
    return root;
  }
  return { render, dispose };
}
