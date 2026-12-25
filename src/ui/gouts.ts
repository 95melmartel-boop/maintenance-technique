/**
 * Goûts du couple (§2 octies) : les trois boutons ♥ / bof / pas pour nous, et l'écran « Ce que l'app a retenu ».
 * Aucune IA, aucun réseau : des pondérations de tirage lisibles, sur le téléphone. Le « non » de l'autre n'est jamais montré.
 */
import { catalog } from '../gouts/catalog.ts';
import { slLabels } from '../gouts/catalog-sl.ts';
import {
  clearVote, dismissLower, emptyGouts, isFavorite, loveByTag, myVote, putAside, refuseTag, restoreTag, setVote, shouldSuggestLower, tagProposals, VOTE_LABELS,
  type GoutsState, type Vote,
} from '../gouts/engine.ts';

export interface GoutsHost {
  st: () => GoutsState;
  save: () => Promise<void>;
  now: () => number;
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
const VOTES: Vote[] = ['love', 'bof', 'non'];

/** Trois boutons sous une carte, un défi, un jeu. Recliquer sur son choix le retire. */
export function voteBar(host: GoutsHost, key: string, tags: readonly string[], excludedText = 'Noté : cette carte ne reviendra plus. Vous pourrez changer d’avis dans « Ce que l’app a retenu ».'): HTMLElement {
  const box = h('div', { class: 'gouts__bar', 'data-testid': 'gouts-bar', 'data-key': key });
  const msg = h('div', { 'data-testid': 'gouts-msg', role: 'status' });
  const paint = () => {
    box.replaceChildren();
    const cur = myVote(host.st(), key);
    for (const v of VOTES) {
      const b = btn(VOTE_LABELS[v], `vote-${v}`, async () => {
        const st = host.st();
        if (cur === v) clearVote(st, key, host.now());
        else setVote(st, key, v, tags, host.now());
        await host.save();
        paint();
        msg.replaceChildren();
        if (v === 'non' && cur !== v) {
          msg.append(h('p', { class: 'share__note', 'data-testid': 'gouts-excluded' }, excludedText));
          for (const t of tagProposals(st).filter((x) => tags.includes(x))) {
            const row = h('div', { class: 'couple__form', 'data-testid': 'gouts-propose', 'data-tag': t },
              h('p', {}, `On met de côté tout ce qui concerne « ${t} » ?`),
              btn('Oui, mettre de côté', 'gouts-aside-yes', async () => { putAside(st, t, host.now()); await host.save(); row.replaceChildren(h('p', { class: 'share__note' }, `« ${t} » est mis de côté. Modifiable à tout moment.`)); }),
              btn('Non merci', 'gouts-aside-no', async () => { refuseTag(st, t, host.now()); await host.save(); row.remove(); }, 'share__small'));
            msg.append(row);
          }
        }
      }, 'share__small gouts__btn');
      b.setAttribute('aria-pressed', String(cur === v));
      box.append(b);
    }
  };
  paint();
  return h('div', {}, box, msg);
}

export interface RetainedDeps {
  host: GoutsHost;
  /** Mon niveau de piment actuel et le moyen de le baisser (jamais de le monter). */
  level: () => 1 | 2 | 3;
  lowerLevel: () => Promise<void>;
  /** Le niveau 4 est-il actif (les DEUX l'ont activé) ? Sinon ses cartes ne sont jamais écrites en clair ici. */
  slOn?: () => boolean;
  /** Boutons d'envoi/réception du fichier chiffré (facultatifs). */
  sync?: () => HTMLElement;
  refresh: () => void;
}

/** « Ce que l'app a retenu » : voir, corriger, tout effacer. */
export function retainedPanel(d: RetainedDeps): HTMLElement {
  const root = h('div', { 'data-testid': 'gouts-panel' });
  const st = d.host.st();
  const cat = catalog();
  const sl = slLabels();
  const label = (k: string) => cat.get(k)?.label ?? (sl.has(k) ? (d.slOn?.() ? sl.get(k)! : 'Une carte du niveau 4 (lisible quand « Sans limite » est actif)') : k.replace(/^(carte|defi):/, ''));
  const redo = () => d.refresh();
  root.append(h('p', { class: 'share__note' }, 'Ici, tout ce que l’app a retenu de vos goûts : des règles simples, lisibles, sur ce téléphone. Aucune IA, aucune connexion. Vous pouvez tout corriger ou tout effacer.'));

  const lv = d.level();
  if (shouldSuggestLower(st, lv)) {
    root.append(h('div', { class: 'couple__form', 'data-testid': 'gouts-lower' },
      h('p', {}, `Vous passez souvent des cartes au niveau ${lv}. Voulez-vous redescendre au niveau ${lv - 1} ? L’app ne monte jamais d’elle-même.`),
      btn(`Redescendre au niveau ${lv - 1}`, 'gouts-lower-yes', async () => { await d.lowerLevel(); dismissLower(st, lv, d.host.now()); await d.host.save(); redo(); }),
      btn('Non merci', 'gouts-lower-no', async () => { dismissLower(st, lv, d.host.now()); await d.host.save(); redo(); }, 'share__small')));
  }
  for (const t of tagProposals(st)) {
    root.append(h('div', { class: 'couple__form', 'data-testid': 'gouts-propose', 'data-tag': t },
      h('p', {}, `Vous avez dit « pas pour nous » plusieurs fois à « ${t} ». On met de côté tout ce qui concerne « ${t} » ?`),
      btn('Oui, mettre de côté', 'gouts-aside-yes', async () => { putAside(st, t, d.host.now()); await d.host.save(); redo(); }),
      btn('Non merci', 'gouts-aside-no', async () => { refuseTag(st, t, d.host.now()); await d.host.save(); redo(); }, 'share__small')));
  }

  const section = (title: string, tid: string, rows: HTMLElement[], empty: string) => {
    root.append(h('h4', {}, title));
    if (!rows.length) root.append(h('p', { class: 'share__note', 'data-testid': `${tid}-empty` }, empty));
    else root.append(h('ul', { class: 'share__list', 'data-testid': tid }, ...rows));
  };
  const row = (k: string, extra: Node[]) => h('li', { 'data-testid': 'gouts-item', 'data-key': k }, h('span', {}, label(k).slice(0, 140)), ' ', ...extra);
  const changeBtn = (k: string, text: string) => btn(text, 'gouts-change', async () => { clearVote(st, k, d.host.now()); await d.host.save(); redo(); }, 'share__small');

  section('Étiquettes mises de côté', 'gouts-aside', st.aside.map((t) => h('li', { 'data-testid': 'gouts-aside-item', 'data-tag': t }, `${t} `, btn('Remettre', 'gouts-aside-restore', async () => { restoreTag(st, t, d.host.now()); await d.host.save(); redo(); }, 'share__small'))), 'Aucune étiquette mise de côté.');
  const mineBy = (v: Vote) => Object.keys(st.mine).filter((k) => st.mine[k].v === v).sort();
  section('Écartés (« pas pour nous » de ma part)', 'gouts-non', mineBy('non').map((k) => row(k, [changeBtn(k, 'Je change d’avis')])), 'Rien d’écarté de votre part.');
  section('Favoris à deux (♥ des deux)', 'gouts-fav', mineBy('love').filter((k) => isFavorite(st, k)).map((k) => row(k, [changeBtn(k, 'Retirer mon ♥')])), 'Pas encore de favori à deux.');
  section('Mes ♥ (pas encore partagés)', 'gouts-love', mineBy('love').filter((k) => !isFavorite(st, k)).map((k) => row(k, [changeBtn(k, 'Retirer mon ♥')])), 'Aucun ♥ de votre part pour l’instant.');
  section('Mes « bof » (reviennent moins souvent)', 'gouts-bof', mineBy('bof').map((k) => row(k, [changeBtn(k, 'Retirer')])), 'Aucun « bof ».');
  const lt = [...loveByTag(st)].sort((a, b) => b[1] - a[1]).slice(0, 5);
  section('Étiquettes que vous aimez (elles reviennent un peu plus)', 'gouts-tags', lt.map(([t, n]) => h('li', {}, `${t} (${n} ♥)`)), 'Rien d’appris pour l’instant.');
  root.append(h('p', { class: 'share__note', 'data-testid': 'gouts-passes' }, `Cartes passées : niveau 1 : ${st.passes[1]} · niveau 2 : ${st.passes[2]} · niveau 3 : ${st.passes[3]}.`));

  if (d.sync) root.append(h('hr', {}), d.sync());

  let confirming = false;
  const wipe = h('div', { 'data-testid': 'gouts-wipe' });
  const paintWipe = () => {
    wipe.replaceChildren();
    if (!confirming) wipe.append(btn('Tout effacer', 'gouts-reset', () => { confirming = true; paintWipe(); }, 'share__small'));
    else wipe.append(h('p', {}, 'Effacer tous les goûts retenus (les vôtres et ceux reçus de l’autre) ? Les cartes reviennent toutes.'),
      btn('Oui, tout effacer', 'gouts-reset-yes', async () => { Object.assign(st, emptyGouts(), { modified: d.host.now() }); await d.host.save(); redo(); }),
      btn('Annuler', 'gouts-reset-no', () => { confirming = false; paintWipe(); }, 'share__small'));
  };
  paintWipe();
  root.append(wipe);
  return root;
}
