/**
 * Album partagé + messages personnels : un panneau (menu ⋯ → « Album et messages »).
 * Tout passe par le canal chiffré (src/share/) : fichier .bin remis au partage Android ou téléchargé ;
 * réception par « Ouvrir un partage » ou par le partage Android (share_target). Aucune requête réseau.
 */
import type { MediaStore } from '../media/db.ts';
import { refusalMessage } from '../media/import.ts';
import { formatBytes } from '../media/quota.ts';
import { UrlScope } from '../media/urls.ts';
import type { Edition } from '../manifest/schema.ts';
import { asFile, buildAlbumFile, buildMessageFile, canNativeShare, download, nativeShare, nextShareName, receiveErrorMessage, receiveFile, type Prepared } from '../share/channel.ts';
import { checkPhrase, makeBaseKey, MIN_PHRASE, normalizePhrase } from '../share/crypto.ts';
import { newShareId, MAX_MESSAGE_CHARS } from '../share/envelope.ts';
import { fromLabel, parseWhen, recipientOf, validateText } from '../share/messages.ts';
import { showHelp } from './aide.ts';

const KEY = 'share-key';
const PENDING = 'pending-share';
/** Au-delà, le partage direct d'Android échoue souvent : on prévient avant « Partager… ». */
export const BIG_SHARE = 100 * 1024 * 1024;
type Tab = 'album' | 'message' | 'carnet';

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...c: Array<Node | string>) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...c);
  return e;
}
const btn = (label: string, testid: string, on: () => void, cls = '') => {
  const b = h('button', { type: 'button', 'data-testid': testid, ...(cls ? { class: cls } : {}) }, label);
  b.addEventListener('click', on);
  return b;
};

export interface ShareCtx {
  store: MediaStore;
  edition: Edition;
  refreshStorage: () => void;
  /** Fichier reçu par le partage Android (share_target), à ouvrir dès l'affichage. */
  incoming?: File | null;
}

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Aperçu animé d'un message (même esprit que l'ouverture : transform et opacity seulement). */
export function previewMessage(text: string, sign: string): void {
  const o = h('div', { class: 'share__preview', 'data-testid': 'share-preview', role: 'dialog', 'aria-label': 'Aperçu du message' });
  const p = h('p', { class: 'sp__msg share__previewmsg' }, text, h('span', { class: 'sp__sign' }, sign));
  o.append(p);
  document.body.append(o);
  const close = () => o.remove();
  o.addEventListener('pointerdown', close);
  p.animate([{ opacity: 0, transform: 'translateY(8px) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 400, fill: 'both' });
  if (!reduced()) {
    for (let i = 0; i < 14; i++) {
      const s = h('span', { class: 'share__heart', 'aria-hidden': 'true' }, '♥');
      s.style.left = `${8 + Math.random() * 84}%`;
      o.append(s);
      s.animate([{ transform: 'translateY(0) scale(.4)', opacity: 0 }, { opacity: 1, offset: 0.3 }, { transform: `translateY(-${160 + Math.random() * 220}px) scale(1)`, opacity: 0 }], { duration: 1600 + Math.random() * 900, delay: Math.random() * 600, fill: 'both' });
    }
  }
  setTimeout(close, 4200);
}

const incoming = (f: Blob): Blob => f.slice(0, f.size, 'application/octet-stream');

export function openSharePanel(ctx: ShareCtx): void {
  if (document.querySelector('[data-testid=share-panel]')) return;
  const { store, edition } = ctx;
  const other = recipientOf(edition);
  const who = other === 'monsieur' ? 'lui' : 'elle';
  const root = h('div', { class: 'share', role: 'dialog', 'aria-label': 'Album et messages', 'data-testid': 'share-panel' });
  document.body.append(root);
  const urls = new UrlScope();
  let tab: Tab = 'album';
  let status: { state: string; nodes: Array<Node | string> } | null = null;
  let ready: { file: File; sentId?: string } | null = null;

  const say = (state: string, ...nodes: Array<Node | string>) => {
    status = { state, nodes };
    void render();
  };
  const close = () => {
    urls.revokeAll();
    root.remove();
  };

  async function key(): Promise<CryptoKey | null> {
    return (await store.getMeta<CryptoKey>(KEY)) ?? null;
  }

  function phraseForm(changing = false): HTMLElement {
    const a = h('input', { type: 'password', autocomplete: 'off', 'data-testid': 'share-phrase1', 'aria-label': 'Phrase secrète' });
    const b = h('input', { type: 'password', autocomplete: 'off', 'data-testid': 'share-phrase2', 'aria-label': 'Phrase secrète, une seconde fois' });
    const msg = h('p', { class: 'share__err', role: 'alert', 'data-testid': 'share-phrase-msg' });
    const save = btn('Enregistrer la phrase', 'share-phrase-save', async () => {
      const bad = checkPhrase(a.value) ?? (normalizePhrase(a.value) !== normalizePhrase(b.value) ? 'Les deux phrases ne sont pas identiques.' : null);
      if (bad) return void (msg.textContent = bad);
      await store.setMeta(KEY, await makeBaseKey(a.value)); // clé de base non exportable : la phrase n'est conservée nulle part
      a.value = b.value = '';
      ready = null;
      say('idle', changing ? 'Nouvelle phrase enregistrée.' : 'Phrase enregistrée.');
      await retryPending();
    });
    return h(
      'div',
      { class: 'share__phrase' },
      h('p', {}, 'Choisissez ensemble une phrase secrète, identique sur les deux téléphones. Elle protège tout ce que vous vous envoyez. Elle n’est écrite nulle part : si vous la perdez, les fichiers envoyés deviennent illisibles, sans aucun moyen de les récupérer.'),
      h('p', { class: 'share__note', 'data-testid': 'share-phrase-advice' }, `Conseil : une vraie phrase d’au moins ${MIN_PHRASE} caractères, qui n’a de sens que pour vous deux (un souvenir, une réplique), pas un mot ni une date. C’est la seule protection de ce que vous déposez dans votre cloud.`),
      h('label', {}, `Phrase secrète (${MIN_PHRASE} caractères au moins)`, a),
      h('label', {}, 'Encore une fois', b),
      msg,
      save,
    );
  }

  /** Fichier chiffré prêt : boutons de partage (un vrai toucher est nécessaire pour le partage Android). */
  function readyBox(): HTMLElement {
    const r = ready!;
    const box = h('div', { class: 'share__ready', 'data-testid': 'share-ready' }, h('p', {}, `Fichier chiffré prêt : ${r.file.name} (${formatBytes(r.file.size, 'ceil')}). Il est illisible sans votre phrase secrète.`));
    const done = async (how: string) => {
      if (r.sentId) await store.markSent(r.sentId, Date.now());
      ready = null;
      say('done', how);
    };
    if (r.file.size > BIG_SHARE) box.append(h('p', { class: 'share__err', 'data-testid': 'share-big-warning' }, `Ce fichier dépasse 100 Mo : « Partager… » peut échouer. Utilisez « Télécharger », puis déposez le fichier à la main dans votre cloud.`));
    if (canNativeShare(r.file)) {
      box.append(
        btn('Partager…', 'share-native', async () => {
          const res = await nativeShare(r.file);
          if (res === 'shared') await done('Fichier remis au partage. Rangez-le dans le dossier commun de votre cloud.');
          else if (res === 'failed') say('refused', 'Le partage direct n’a pas accepté ce fichier (trop gros ?). Utilisez « Télécharger » puis déposez le fichier à la main dans votre cloud (dossier Téléchargements).');
        }),
      );
    }
    box.append(
      btn('Télécharger', 'share-download', async () => {
        download(r.file);
        await done('Fichier enregistré dans Téléchargements. Déposez-le dans le dossier commun de votre cloud (Drive).');
      }),
      btn('Annuler', 'share-ready-cancel', () => {
        ready = null;
        void render();
      }),
    );
    return box;
  }

  async function albumTab(k: CryptoKey): Promise<HTMLElement> {
    const sec = h('section', {});
    const sendIn = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/avif,video/mp4,video/quicktime', class: 'import__input', 'data-testid': 'share-send-input' });
    sendIn.addEventListener('change', async () => {
      const f = sendIn.files?.[0];
      sendIn.value = '';
      if (!f) return;
      say('working', 'Retrait des métadonnées et chiffrement en cours…');
      try {
        const bin = await buildAlbumFile(f, edition, k, { onProgress: (d, t) => say('working', `Chiffrement… ${d} / ${t}`) });
        ready = { file: asFile(bin, await nextShareName(store)) };
        say('ready');
      } catch (e) {
        say('refused', refusalMessage(e));
      }
    });
    const openIn = h('input', { type: 'file', accept: '.bin,application/octet-stream', class: 'import__input', 'data-testid': 'share-receive-input' });
    openIn.addEventListener('change', async () => {
      const f = openIn.files?.[0];
      openIn.value = '';
      if (f) await receive(f, k);
    });
    sec.append(
      h('p', { class: 'share__note' }, `Ce que vous envoyez ici est pour ${who} ; ce que vous recevez de ${who} apparaît ci-dessous. L’album est séparé du calendrier.`),
      btn(`+ Envoyer une photo ou une vidéo à ${who}`, 'share-send-btn', () => sendIn.click()),
      sendIn,
      btn('Ouvrir un partage reçu', 'share-receive-btn', () => openIn.click()),
      openIn,
    );
    const list = await store.listAlbum();
    const grid = h('div', { class: 'share__grid', 'data-testid': 'album-grid' });
    for (const r of list) {
      const m =
        r.kind === 'photo'
          ? h('img', { class: 'share__media', src: urls.url(r.blob), alt: '' })
          : h('video', { class: 'share__media', src: urls.url(r.blob), poster: r.poster ? urls.url(r.poster) : '', controls: '', muted: '', playsinline: '', preload: 'metadata' });
      const del = btn('Retirer', 'album-remove', async () => {
        await store.removeAlbum(r.id);
        ctx.refreshStorage();
        void render();
      }, 'share__small');
      grid.append(h('figure', { class: 'share__item', 'data-testid': 'album-item' }, m, h('figcaption', {}, `${fromLabel(r.from)} · ${formatBytes(r.size, 'ceil')} `, del)));
    }
    sec.append(list.length ? grid : h('p', { class: 'share__note', 'data-testid': 'album-empty' }, 'L’album est vide pour l’instant.'));
    return sec;
  }

  const clearPending = () => store.setMeta(PENDING, null);
  /** Partage reçu avant le choix de la phrase : conservé chiffré, rouvert dès que la phrase est enregistrée. */
  async function retryPending() {
    const k = await key();
    const p = await store.getMeta<Blob | null>(PENDING);
    if (k && p) await receive(p, k, true);
  }

  async function receive(f: Blob, k: CryptoKey, pending = false) {
    say('working', 'Ouverture du fichier (déchiffrement en cours)…');
    let prep: Prepared;
    try {
      prep = await receiveFile(f, { store, base: k, edition, onProgress: (d, t) => say('working', `Déchiffrement… ${d} / ${t}`) });
    } catch (e) {
      say('refused', receiveErrorMessage(e), ...(pending ? [' Le partage reste conservé (chiffré) : ', btn('Ignorer ce partage', 'share-pending-drop', async () => { await clearPending(); say('idle', 'Partage en attente supprimé.'); }, 'share__small')] : []));
      return;
    }
    const run = async () => {
      try {
        const m = await prep.commit();
        if (pending) await clearPending();
        ctx.refreshStorage();
        say('done', m);
      } catch (e) {
        say('refused', receiveErrorMessage(e));
      }
    };
    if (!prep.confirm) return run();
    const ok = btn('Ajouter à l’album', 'share-confirm', run);
    say('confirm', h('p', {}, prep.announce), ok, btn('Annuler', 'share-cancel', async () => { if (pending) await clearPending(); say('idle', 'Annulé : rien n’a été ajouté.'); }));
  }

  async function messageTab(k: CryptoKey): Promise<HTMLElement> {
    const sec = h('section', {});
    const ta = h('textarea', { rows: '3', maxlength: String(MAX_MESSAGE_CHARS), 'data-testid': 'msg-text', 'aria-label': `Message pour ${who}` });
    const count = h('span', { class: 'share__count' }, `0 / ${MAX_MESSAGE_CHARS}`);
    ta.addEventListener('input', () => (count.textContent = `${[...ta.value].length} / ${MAX_MESSAGE_CHARS}`));
    const rNext = h('input', { type: 'radio', name: 'when', value: 'next', checked: '', 'data-testid': 'msg-when-next' });
    const rDate = h('input', { type: 'radio', name: 'when', value: 'date', 'data-testid': 'msg-when-date' });
    const date = h('input', { type: 'date', 'data-testid': 'msg-date', 'aria-label': 'Date' });
    const time = h('input', { type: 'time', 'data-testid': 'msg-time', 'aria-label': 'Heure (facultative)' });
    const err = h('p', { class: 'share__err', role: 'alert', 'data-testid': 'msg-err' });
    const parse = (): { text: string; notBefore: number | null } | null => {
      const bad = validateText(ta.value);
      if (bad) return void (err.textContent = bad), null;
      let notBefore: number | null = null;
      if (rDate.checked) {
        notBefore = parseWhen(date.value, time.value);
        if (notBefore === null) return void (err.textContent = 'Choisissez une date valide.'), null;
      }
      err.textContent = '';
      return { text: ta.value.trim(), notBefore };
    };
    sec.append(
      h('p', { class: 'share__note' }, `Un petit mot pour ${who} (${MAX_MESSAGE_CHARS} caractères au maximum). Il s’affichera à l’ouverture de son app, à la place d’un message habituel.`),
      h('label', {}, ta, count),
      h('label', {}, rNext, ' à sa prochaine ouverture'),
      h('label', {}, rDate, ' à partir du ', date, ' à ', time, ' (heure facultative)'),
      err,
      btn('Aperçu animé', 'msg-preview', () => {
        const m = parse();
        if (m) previewMessage(m.text, fromLabel(edition));
      }),
      btn('Programmer ce message', 'msg-schedule', async () => {
        const m = parse();
        if (!m) return;
        await store.putOutbox({ id: newShareId(), text: m.text, notBefore: m.notBefore, modified: Date.now(), state: 'scheduled' });
        ta.value = '';
        count.textContent = `0 / ${MAX_MESSAGE_CHARS}`;
        say('done', 'Message programmé. Il n’est pas encore envoyé : vous pouvez l’annuler tant que vous ne l’avez pas envoyé.');
      }),
    );
    const out = await store.listOutbox();
    const list = h('ul', { class: 'share__list', 'data-testid': 'outbox' });
    for (const m of out) {
      const when = m.notBefore === null ? 'à sa prochaine ouverture' : `à partir du ${new Date(m.notBefore).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' })}`;
      const li = h('li', { 'data-testid': 'outbox-item', 'data-state': m.state }, h('q', {}, m.text), h('small', {}, ` ${when} · ${m.state === 'scheduled' ? 'programmé, pas encore envoyé' : 'envoyé'}`));
      if (m.state === 'scheduled') {
        li.append(
          btn('Envoyer (fichier chiffré)', 'outbox-send', async () => {
            say('working', 'Chiffrement du message…');
            try {
              ready = { file: asFile(await buildMessageFile(m, edition, k), await nextShareName(store)), sentId: m.id };
              say('ready');
            } catch (e) {
              say('refused', receiveErrorMessage(e));
            }
          }, 'share__small'),
          btn('Annuler ce message', 'outbox-cancel', async () => {
            const r = await store.cancelOutbox(m.id);
            say('done', r === 'cancelled' ? 'Message annulé : il n’a pas été envoyé.' : 'Ce message a déjà été envoyé.');
          }, 'share__small'),
        );
      }
      list.append(li);
    }
    sec.append(h('h3', {}, 'Vos messages programmés'), out.length ? list : h('p', { class: 'share__note' }, 'Aucun message programmé.'));
    sec.append(h('p', { class: 'share__note', 'data-testid': 'cancel-note' }, 'Vous pouvez annuler un message tant qu’il n’est pas envoyé. Une fois le fichier envoyé, l’annulation n’est pas garantie : il a peut-être déjà été copié ou reçu.'));
    return sec;
  }

  async function carnetTab(): Promise<HTMLElement> {
    const sec = h('section', {});
    const shown = (await store.listInbox()).filter((m) => m.state === 'shown').sort((a, b) => (b.shownAt ?? 0) - (a.shownAt ?? 0));
    sec.append(h('p', { class: 'share__note' }, 'Les petits mots déjà affichés à l’ouverture de l’app. Les messages à venir restent une surprise.'));
    const ul = h('ul', { class: 'share__list', 'data-testid': 'carnet' });
    for (const m of shown) ul.append(h('li', { 'data-testid': 'carnet-item' }, h('q', {}, m.text), h('small', {}, ` ${fromLabel(m.from)} · ${new Date(m.shownAt ?? m.receivedAt).toLocaleDateString('fr-FR', { dateStyle: 'long' })}`)));
    sec.append(shown.length ? ul : h('p', { class: 'share__note', 'data-testid': 'carnet-empty' }, 'Aucun message reçu pour l’instant.'));
    return sec;
  }

  async function render() {
    const k = await key();
    const tabs = h('nav', { class: 'share__tabs' });
    for (const [t, label] of [['album', 'Album'], ['message', `Message pour ${who}`], ['carnet', 'Carnet']] as Array<[Tab, string]>) {
      const b = btn(label, `share-tab-${t}`, () => {
        tab = t;
        status = null;
        void render();
      });
      b.setAttribute('aria-pressed', String(tab === t));
      tabs.append(b);
    }
    const body = h('div', { class: 'share__body' });
    if (!k) body.append(phraseForm());
    else body.append(tab === 'album' ? await albumTab(k) : tab === 'message' ? await messageTab(k) : await carnetTab());
    const st = h('div', { class: 'share__status', role: 'status', 'aria-live': 'polite', 'data-testid': 'share-status', 'data-state': status?.state ?? 'idle' });
    if (status) st.append(...status.nodes);
    if (ready) st.append(readyBox());
    const foot = h('p', { class: 'share__foot' });
    if (k) {
      foot.append(
        btn('Changer la phrase secrète', 'share-phrase-change', () => {
          body.replaceChildren(phraseForm(true));
        }, 'share__small'),
      );
    }
    root.replaceChildren(
      h('header', { class: 'share__head' }, h('h2', {}, 'Album et messages'), h('span', { class: 'share__tools' }, btn('?', 'help-btn-album', () => showHelp('album'), 'help__btn'), btn('Fermer', 'share-close', close, 'share__small'))),
      ...(k ? [tabs] : []),
      st,
      body,
      foot,
    );
  }

  void render().then(async () => {
    if (ctx.incoming) {
      const k = await key();
      if (k) await receive(ctx.incoming, k);
      else {
        await store.setMeta(PENDING, incoming(ctx.incoming)); // conservé tel quel : il est chiffré, illisible sans la phrase
        say('idle', 'Un partage vous attend. Il est conservé (chiffré) : choisissez la phrase secrète du couple et il s’ouvrira aussitôt.');
      }
    } else await retryPending();
  });
}
