/**
 * Assistant de démarrage : 4 étapes guidées (code, phrase secrète, niveau et options, premier envoi).
 * Au premier lancement, et rouvrable depuis le menu ⋯ ou l'onglet Réglages. Aucun réseau, aucun nouveau mécanisme :
 * le code passe par Lock.changeCode (qui redemande l'ancien), la phrase par share/crypto, les options par les mêmes
 * états et les mêmes confirmations que les réglages. Toutes les options sensibles restent désactivées tant qu'on ne confirme pas.
 */
import type { MediaStore } from '../media/db.ts';
import type { Edition } from '../manifest/schema.ts';
import type { Lock } from '../lock/lock.ts';
import { asFile, canNativeShare, download, nativeShare, nextShareName, receiveErrorMessage, receiveFile } from '../share/channel.ts';
import { makeBaseKey, MIN_PHRASE } from '../share/crypto.ts';
import { CoupleRepo } from '../couple/repo.ts';
import { LEVELS, playerLabel } from '../jeux/engine.ts';
import { loadState, saveState } from '../jeux/state.ts';
import type { Piment } from '../jeux/schema.ts';
import { changed as defisChanged, loadDefis, saveDefis } from '../defis/store.ts';
import { EXPLAIN, JOUETS_CONFIRM, JOUETS_RULES, LA_CONFIRM, MEDIA_CONFIRM, MEDIA_LEGAL, SL_CONFIRM, SL_RULES } from './consent.ts';
import { markSeen, nextStep, phraseError, prevStep, STEP_TITLES, STEPS } from '../wizard/logic.ts';

type OptionId = 'sl' | 'la' | 'media';
/** La boîte à jouets est une option de plus, désactivée elle aussi ; ses jouets se cochent ensuite dans Réglages. */
type AnyOptionId = OptionId | 'jouets';

export interface AssistantCtx {
  store: MediaStore;
  edition: Edition;
  lock: Lock | null;
  now?: () => number;
  onClose?: () => void;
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

export function openAssistant(ctx: AssistantCtx): void {
  if (document.querySelector('[data-testid=wizard]')) return;
  const now = ctx.now ?? Date.now;
  const root = h('div', { class: 'share wiz', role: 'dialog', 'aria-label': 'Assistant de démarrage', 'aria-modal': 'true', 'data-testid': 'wizard' });
  document.body.append(root);
  let step = 0;
  let codeDone = false;
  let phraseDone = false;
  let sentFile: File | null = null;
  let note = '';
  let asking: AnyOptionId | null = null;
  const on: Record<OptionId, boolean> = { sl: false, la: false, media: false };
  let jouetsOn = false;
  const me = ctx.edition;
  let level: Piment = 1;

  const finish = async () => {
    await markSeen(ctx.store); // fermé une fois : il ne se rouvre plus tout seul (menu ⋯ ou Réglages pour le rouvrir)
    document.removeEventListener('cb-hide', finish);
    root.remove();
    ctx.onClose?.();
  };
  document.addEventListener('cb-hide', finish); // masquage rapide : l'assistant se ferme aussi

  const hasKey = async () => !!(await ctx.store.getMeta<CryptoKey>('share-key'));

  // ---------------------------------------------------------------- étapes
  function stepCode(): HTMLElement {
    const box = h('div', { 'data-testid': 'wizard-code' });
    box.append(
      h('p', {}, 'Ce code (4 à 6 chiffres) ouvre l’app. Choisissez le vôtre : vous retaperez d’abord le code reçu à la livraison, puis le nouveau, que vous confirmerez.'),
    );
    if (!ctx.lock) {
      box.append(h('p', { class: 'share__note', 'data-testid': 'wizard-code-nolock' }, 'Le verrou est désactivé dans cette version : rien à choisir ici.'));
      return box;
    }
    box.append(codeDone
      ? h('p', { class: 'wiz__ok', role: 'status', 'data-testid': 'wizard-code-ok' }, '✓ Votre code est enregistré.')
      : btn('Choisir mon code', 'wizard-code-btn', async () => {
        if ((await ctx.lock!.changeCode()) === 'ok') { codeDone = true; note = ''; } else note = 'Code inchangé : vous pourrez le changer plus tard (menu ⋯).';
        void paint();
      }),
    );
    return box;
  }

  async function stepPhrase(): Promise<HTMLElement> {
    const box = h('div', { 'data-testid': 'wizard-phrase' });
    if ((await hasKey()) || phraseDone) {
      box.append(h('p', { class: 'wiz__ok', role: 'status', 'data-testid': 'wizard-phrase-ok' }, '✓ La phrase secrète est enregistrée sur ce téléphone.'),
        h('p', { class: 'share__note' }, 'Pour la changer : Réglages → Phrase secrète du couple.'));
      return box;
    }
    const a = h('input', { type: 'password', autocomplete: 'off', 'data-testid': 'wizard-phrase1', 'aria-label': 'Phrase secrète' });
    const b = h('input', { type: 'password', autocomplete: 'off', 'data-testid': 'wizard-phrase2', 'aria-label': 'Phrase secrète, une seconde fois' });
    const noted = h('input', { type: 'checkbox', 'data-testid': 'wizard-phrase-noted' });
    const err = h('p', { class: 'share__err', role: 'alert', 'data-testid': 'wizard-phrase-msg' });
    box.append(
      h('p', {}, 'Choisissez ensemble une phrase secrète, identique sur les deux téléphones : elle protège tout ce que vous vous envoyez.'),
      h('p', { class: 'share__note' }, `Une vraie phrase d’au moins ${MIN_PHRASE} caractères, qui n’a de sens que pour vous deux (un souvenir, une réplique), pas un mot ni une date.`),
      h('label', {}, `Phrase secrète (${MIN_PHRASE} caractères au moins)`, a),
      h('label', {}, 'Encore une fois', b),
      h('label', { class: 'wiz__check' }, noted, ' Je l’ai notée en lieu sûr. L’app ne l’écrit nulle part : si elle est perdue, les fichiers envoyés deviennent illisibles, sans aucun moyen de les récupérer.'),
      err,
      btn('Enregistrer la phrase', 'wizard-phrase-save', async () => {
        const bad = phraseError(a.value, b.value) ?? (noted.checked ? null : 'Cochez la case une fois la phrase notée en lieu sûr.');
        if (bad) return void (err.textContent = bad);
        await ctx.store.setMeta('share-key', await makeBaseKey(a.value)); // clé de base non exportable : la phrase n'est conservée nulle part
        a.value = b.value = '';
        phraseDone = true;
        void paint();
      }),
    );
    return box;
  }

  function stepNiveau(): HTMLElement {
    const box = h('div', { 'data-testid': 'wizard-niveau' });
    const sel = h('select', { 'data-testid': 'wizard-level', 'aria-label': `Niveau de piment de ${playerLabel(me)}` }, ...LEVELS.map((l) => h('option', { value: String(l.id) }, l.label)));
    sel.value = String(level);
    sel.addEventListener('change', () => { level = Number(sel.value) as Piment; });
    box.append(
      h('p', {}, 'Votre niveau de piment : le jeu utilise toujours le plus prudent des deux. Chaque carte peut être passée.'),
      h('label', {}, `${playerLabel(me)} : `, sel),
      h('p', { class: 'share__note' }, 'Options sensibles : toutes désactivées. Chacun les active chez soi, et elles ne s’ouvrent que si vous les avez activées tous les deux.'),
    );
    const opt = (id: AnyOptionId, label: string, explain: string, confirm: Array<string>) => {
      const cb = h('input', { type: 'checkbox', 'data-testid': `wizard-${id}`, 'aria-label': label });
      cb.checked = id === 'jouets' ? jouetsOn : on[id];
      cb.addEventListener('change', async () => {
        if (cb.checked) { cb.checked = false; asking = id; void paint(); return; } // confirmation d'abord, comme dans les réglages
        await apply(id, false);
        void paint();
      });
      const row = h('div', { class: 'wiz__opt' }, h('label', {}, cb, ` ${label}`), h('p', { class: 'share__note' }, explain));
      if (asking === id) {
        const c = h('div', { class: 'couple__form', 'data-testid': 'wizard-confirm' }, ...confirm.map((t) => h('p', {}, t)));
        c.append(
          btn('Oui, j’active', 'wizard-confirm-yes', async () => { asking = null; await apply(id, true); void paint(); }),
          btn('Annuler', 'wizard-confirm-no', () => { asking = null; void paint(); }, 'share__small'),
        );
        row.append(c);
      }
      return row;
    };
    box.append(
      opt('sl', 'Niveau sans limite', EXPLAIN.sl, [SL_CONFIRM, SL_RULES]),
      opt('la', 'Lieux audacieux', EXPLAIN.la, [LA_CONFIRM]),
      opt('media', 'Défis photo et vidéo intimes', EXPLAIN.media, [MEDIA_CONFIRM, MEDIA_LEGAL]),
      opt('jouets', 'Notre boîte à jouets', EXPLAIN.jouets, [JOUETS_CONFIRM, JOUETS_RULES]),
    );
    return box;
  }

  /** Écrit l'option dans les MÊMES états que les réglages (jeux ou défis). */
  async function apply(id: AnyOptionId, v: boolean) {
    if (id === 'jouets') {
      jouetsOn = v;
      const s = await loadState(ctx.store);
      s.jouetsOn[me] = v;
      await saveState(ctx.store, s);
      return;
    }
    on[id] = v;
    if (id === 'media') {
      const d = await loadDefis(ctx.store);
      d.me.media = v;
      await saveDefis(ctx.store, d);
      defisChanged();
    } else {
      const s = await loadState(ctx.store);
      if (id === 'sl') s.sansLimite[me] = v;
      else s.lieuxAudacieux[me] = v;
      await saveState(ctx.store, s);
    }
  }
  async function saveLevel() {
    const s = await loadState(ctx.store);
    s.piment[me] = level;
    await saveState(ctx.store, s);
  }

  async function stepEnvoi(): Promise<HTMLElement> {
    const box = h('div', { 'data-testid': 'wizard-envoi' });
    const key = await ctx.store.getMeta<CryptoKey>('share-key');
    box.append(h('p', {}, 'Un essai pour vérifier que tout passe : envoyez un petit fichier chiffré à l’autre téléphone, et ouvrez le sien. Il ne contient que vos rendez-vous et notes, illisibles sans la phrase.'));
    if (!key) {
      box.append(h('p', { class: 'share__err', 'data-testid': 'wizard-envoi-nokey' }, 'Il faut d’abord la phrase secrète (étape 2).'));
      return box;
    }
    const msg = h('p', { role: 'status', 'aria-live': 'polite', 'data-testid': 'wizard-envoi-msg' }, note);
    box.append(
      btn('Préparer le fichier d’essai', 'wizard-send', async () => {
        try {
          const repo = new CoupleRepo(ctx.store, me, now);
          sentFile = asFile(await repo.buildSync(key), await nextShareName(ctx.store));
          note = `Fichier chiffré prêt : ${sentFile.name}.`;
        } catch (e) { note = receiveErrorMessage(e); }
        void paint();
      }),
    );
    if (sentFile) {
      const f = sentFile;
      if (canNativeShare(f)) box.append(btn('Partager…', 'wizard-native', async () => {
        const r = await nativeShare(f);
        note = r === 'shared' ? 'Fichier remis au partage. Rangez-le dans le dossier commun de votre cloud.' : r === 'failed' ? 'Le partage direct a échoué : utilisez « Télécharger ».' : note;
        void paint();
      }));
      box.append(btn('Télécharger', 'wizard-download', () => { download(f); note = 'Fichier enregistré dans Téléchargements : déposez-le dans le dossier commun de votre cloud.'; void paint(); }));
    }
    const input = h('input', { type: 'file', accept: '.bin,application/octet-stream', class: 'import__input', 'data-testid': 'wizard-receive-input' });
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      input.value = '';
      if (!f) return;
      try { note = await (await receiveFile(f, { store: ctx.store, base: key, edition: me })).commit(); } catch (e) { note = receiveErrorMessage(e); }
      void paint();
    });
    box.append(btn('J’ai reçu un fichier de l’autre', 'wizard-receive-btn', () => input.click(), 'share__small'), input, msg);
    return box;
  }

  // ---------------------------------------------------------------- cadre
  let seq = 0;
  async function paint() {
    const my = ++seq;
    const id = STEPS[step];
    const body = id === 'code' ? stepCode() : id === 'phrase' ? await stepPhrase() : id === 'niveau' ? stepNiveau() : await stepEnvoi();
    if (my !== seq) return;
    const dots = h('ol', { class: 'wiz__dots', 'aria-label': `Étape ${step + 1} sur ${STEPS.length}` }, ...STEPS.map((_, i) => h('li', { class: i === step ? 'on' : i < step ? 'past' : '', 'aria-current': i === step ? 'step' : 'false' })));
    const last = step === STEPS.length - 1;
    const foot = h('div', { class: 'wiz__foot' });
    if (step > 0) foot.append(btn('Retour', 'wizard-back', () => { step = prevStep(step); note = ''; void paint(); }, 'share__small'));
    foot.append(
      btn(last ? 'Terminer' : step === 1 && !phraseDone ? 'Passer cette étape' : 'Suivant', last ? 'wizard-finish' : 'wizard-next', async () => {
        if (id === 'niveau') await saveLevel();
        if (last) return void (await finish());
        step = nextStep(step);
        note = '';
        void paint();
      }),
    );
    root.replaceChildren(
      h('header', { class: 'share__head' }, h('h2', {}, 'Bienvenue'), btn('Plus tard', 'wizard-later', () => finish(), 'share__small')),
      dots,
      h('p', { class: 'wiz__step', 'data-testid': 'wizard-step', 'data-step': id }, `Étape ${step + 1} sur ${STEPS.length} · ${STEP_TITLES[id]}`),
      ...(note && id !== 'envoi' ? [h('p', { class: 'share__note', role: 'status', 'data-testid': 'wizard-note' }, note)] : []),
      body,
      foot,
      h('p', { class: 'share__note' }, 'Vous pourrez rouvrir cet assistant à tout moment : menu ⋯ → Assistant de démarrage.'),
    );
  }
  void (async () => {
    const s = await loadState(ctx.store);
    level = s.piment[me];
    on.sl = s.sansLimite[me];
    on.la = s.lieuxAudacieux[me];
    jouetsOn = s.jouetsOn[me];
    on.media = (await loadDefis(ctx.store)).me.media;
    await paint();
  })();
}
