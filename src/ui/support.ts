/**
 * « Signaler un problème » (rapport anonyme préparé, relu, copié ou partagé PAR L'UTILISATEUR) et « Nouveautés » (journal local).
 * Aucune requête réseau, aucun envoi automatique : rien ne part sans un geste de l'utilisateur vers l'application de partage de son choix.
 */
import type { MediaStore } from '../media/db.ts';
import { asFile, canNativeShare, download, nativeShare } from '../share/channel.ts';
import { APP_VERSION, NEWS, unseen } from '../support/news.ts';
import { buildReport, lastErrorCode, reportFileName, type Screen } from '../support/report.ts';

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

/** Écran concerné, déduit des panneaux ouverts (jamais de leur contenu) : toujours une valeur de la liste fixe. */
export function currentScreen(doc: Document = document): Screen {
  if (doc.querySelector('[data-testid=couple-panel]')) {
    if (doc.querySelector('[data-testid=gouts-panel]')) return 'gouts';
    const t = doc.querySelector('[data-testid^=couple-tab-][aria-pressed=true]')?.getAttribute('data-testid')?.replace('couple-tab-', '');
    return ({ rdv: 'rendez-vous', notes: 'notes', jeux: 'jeux', defis: 'defis', idees: 'idees', sync: 'synchroniser', reglages: 'reglages' } as Record<string, Screen>)[t ?? ''] ?? 'notre-coin';
  }
  if (doc.querySelector('[data-testid=wizard]')) return 'assistant';
  if (doc.querySelector('[data-testid=share-panel]')) return 'album-et-messages';
  if (doc.querySelector('[data-testid=news-panel]')) return 'nouveautes';
  return 'calendrier';
}

/** Dialogue de base (se ferme au masquage rapide, comme les autres panneaux). */
function dialog(testid: string, label: string): { root: HTMLElement; close: () => void } {
  const root = h('div', { class: 'share couple', role: 'dialog', 'aria-label': label, 'data-testid': testid });
  const close = () => {
    document.removeEventListener('cb-hide', close);
    root.remove();
  };
  document.addEventListener('cb-hide', close);
  document.body.append(root);
  return { root, close };
}

export async function openReport(ctx: { store: MediaStore; now?: () => number; ua?: string }): Promise<void> {
  if (document.querySelector('[data-testid=report-panel]')) return;
  const now = (ctx.now ?? Date.now)();
  const screen = currentScreen(); // lu AVANT d'ouvrir ce dialogue
  const { root, close } = dialog('report-panel', 'Signaler un problème');
  const text = buildReport({ version: APP_VERSION, userAgent: ctx.ua ?? navigator.userAgent, screen, errorCode: lastErrorCode(), usedBytes: await ctx.store.usage(), perMonth: await ctx.store.monthCounts(), now });
  const note = h('p', { class: 'share__note', role: 'status', 'data-testid': 'report-note' }, '');
  const ta = h('textarea', { readonly: 'true', rows: '12', 'data-testid': 'report-text', 'aria-label': 'Texte du rapport' });
  ta.value = text;
  const file = () => asFile(new Blob([text], { type: 'text/plain' }), reportFileName(now));
  root.append(
    h('h2', {}, 'Signaler un problème'),
    h('p', {}, 'Voici le message préparé. Il ne contient AUCUNE photo, aucun texte, aucun titre, aucun code. Relisez-le : c’est vous qui décidez de l’envoyer, rien ne part tout seul.'),
    ta,
    btn('Copier le texte', 'report-copy', async () => {
      try {
        await navigator.clipboard.writeText(text);
        note.textContent = 'Texte copié. Collez-le dans le message de votre choix.';
      } catch {
        ta.removeAttribute('readonly');
        ta.select();
        note.textContent = 'La copie automatique n’est pas possible ici : le texte est sélectionné, copiez-le à la main.';
      }
    }),
    btn('Partager…', 'report-share', async () => {
      const f = file();
      if (canNativeShare(f)) note.textContent = (await nativeShare(f)) === 'shared' ? 'Partagé.' : 'Partage annulé : rien n’a été envoyé.';
      else note.textContent = 'Le partage n’est pas disponible ici : copiez le texte ou téléchargez le fichier.';
    }),
    btn('Télécharger le fichier', 'report-download', () => { download(file()); note.textContent = 'Fichier enregistré sur ce téléphone.'; }, 'share__small'),
    note,
    btn('Fermer', 'report-close', close, 'share__small'),
  );
}

export async function openNews(ctx: { store: MediaStore }): Promise<void> {
  if (document.querySelector('[data-testid=news-panel]')) return;
  const seen = (await ctx.store.getMeta<string>('news-seen')) ?? null;
  const fresh = new Set(unseen(NEWS, seen).map((n) => n.version));
  const { root, close } = dialog('news-panel', 'Nouveautés');
  root.append(h('h2', {}, 'Nouveautés'), h('p', { class: 'share__note', 'data-testid': 'news-version' }, `Version ${APP_VERSION}`));
  for (const n of NEWS) {
    root.append(h('section', { 'data-testid': 'news-item', 'data-new': String(fresh.has(n.version)) },
      h('h3', {}, `${fresh.has(n.version) ? '✨ ' : ''}Version ${n.version} · ${n.titre}`),
      h('ul', {}, ...n.points.map((p) => h('li', {}, p)))));
  }
  root.append(btn('Fermer', 'news-close', close, 'share__small'));
  await ctx.store.setMeta('news-seen', APP_VERSION);
}
