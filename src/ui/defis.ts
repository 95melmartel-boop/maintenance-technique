/**
 * Notre coin > Défis complices (tranche 9). Chacun reçoit SA mission secrète ; l'autre ne la voit jamais avant la révélation
 * (heure fixée, ou quand les deux ont validé). Tout est local, zéro réseau ; fichiers chiffrés par le canal src/share.
 * Aucun rappel ni case de consentement sur chaque défi : le seul accord est le réglage UNIQUE « Défis photo et vidéo intimes ».
 */
import type { MediaStore } from '../media/db.ts';
import type { Edition } from '../manifest/schema.ts';
import { PAIRS } from '../defis/content.ts';
import {
  buildLaunch, effectiveLevel, eligiblePairs, mediaOn, pickPairs, reveal, statsOf, visible, type DefisState, type Entry, type Planned,
} from '../defis/engine.ts';
import { canCapture, canRecordMp4, openStored, saveCapture } from '../defis/media.ts';
import { buildOfferFile, buildStateFile, changed, loadDefis, saveDefis } from '../defis/store.ts';
import type { Pair } from '../defis/schema.ts';
import { addDays, ymd } from '../jeux/engine.ts';
import { loadState as loadJeux } from '../jeux/state.ts';
import { pickerFor, recordPass } from '../gouts/engine.ts';
import { defiKey } from '../gouts/catalog.ts';
import { loadGouts, saveGouts } from '../gouts/store.ts';
import { voteBar } from './gouts.ts';
import { asFile, nextShareName, receiveErrorMessage, receiveFile } from '../share/channel.ts';
import { MEDIA_CONFIRM, MEDIA_LEGAL } from './consent.ts';
import { scene } from './anim.ts';

export interface DefisCtx {
  store: MediaStore;
  edition: Edition;
  now: () => number;
  /** Message d'état du panneau « Notre coin ». */
  say: (state: string, ...nodes: Array<Node | string>) => void;
  /** Fichier chiffré prêt à partager (boutons Partager / Télécharger du panneau). */
  ready: (f: File) => void;
  refresh: () => void;
  /** Masquage rapide. */
  root: HTMLElement;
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
const LEVELS: Array<{ v: 1 | 2 | 3; label: string }> = [
  { v: 1, label: '1 · Non sexuel (surprises, attentions)' },
  { v: 2, label: '2 · Sensuel (bain, massage, tenue)' },
  { v: 3, label: '3 · Sexuel (allusions, jamais cru)' },
];
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const dayLabel = (d: string) => new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

/** Un seul écouteur pour toute l'app : la caméra se coupe dès que la page n'est plus visible. */
let activeDispose: (() => void) | null = null;
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && activeDispose?.());

export function createDefis(ctx: DefisCtx): { render: () => Promise<HTMLElement>; dispose: () => void; settingsView: () => Promise<HTMLElement> } {
  let cam: { stop: () => void } | null = null;
  let activating = false;
  let customOpen = false;
  const today = () => ymd(new Date(ctx.now()));
  const key = () => ctx.store.getMeta<CryptoKey>('share-key');
  const dispose = () => {
    cam?.stop();
    cam = null;
    ctx.root.querySelector('[data-testid=defis-cam]')?.remove();
  };
  activeDispose = dispose;

  async function update(fn: (st: DefisState) => void | Promise<void>): Promise<DefisState> {
    const st = await loadDefis(ctx.store);
    await fn(st);
    await saveDefis(ctx.store, st);
    changed();
    return st;
  }

  // ------------------------------------------------------------------ réglages
  function settings(st: DefisState): HTMLElement {
    const box = h('section', { 'data-testid': 'defis-settings' });
    const sel = h('select', { 'data-testid': 'defis-level' });
    for (const l of LEVELS) sel.append(h('option', { value: String(l.v) }, l.label));
    sel.value = String(st.me.level);
    sel.addEventListener('change', () => void update((s) => { s.me.level = Number(sel.value) as 1 | 2 | 3; }).then(ctx.refresh));
    const lv = effectiveLevel(st);
    box.append(
      h('label', {}, 'Mon niveau', sel),
      h('p', { class: 'share__note', 'data-testid': 'defis-common-level' }, st.other
        ? `Niveau commun : ${LEVELS[lv - 1].label.split(' (')[0]} (le plus bas des deux s’applique ; « passer » est toujours possible).`
        : 'Niveau commun : 1 tant que vous n’avez pas reçu les réglages de l’autre (envoyez-lui les vôtres ci-dessous).'),
    );
    const media = h('input', { type: 'checkbox', 'data-testid': 'defis-media-toggle' });
    media.checked = st.me.media;
    media.addEventListener('change', () => {
      if (media.checked) { media.checked = false; activating = true; ctx.refresh(); return; } // activation : une seule fois, avec le rappel légal
      void update((s) => { s.me.media = false; }).then(async () => {
        const left = (await ctx.store.listDefiMedia()).length; // jamais supprimés automatiquement : listés dans « Mes médias de défis »
        ctx.say('done', `Défis photo et vidéo désactivés : ils disparaissent aussitôt. Envoyez vos réglages à l’autre pour que son app le sache.${left ? ` ${left} média${left > 1 ? 's' : ''} reste${left > 1 ? 'nt' : ''} chiffré${left > 1 ? 's' : ''} sur ce téléphone : supprimez-les quand vous voulez dans « Mes médias de défis ».` : ''}`);
      });
    });
    box.append(h('label', {}, media, 'Défis photo et vidéo intimes'));
    if (activating) {
      box.append(h('div', { class: 'couple__form', 'data-testid': 'defis-media-confirm' },
        h('p', {}, MEDIA_CONFIRM),
        h('p', { class: 'share__note' }, MEDIA_LEGAL),
        btn('J’active', 'defis-media-activate', async () => { activating = false; await update((s) => { s.me.media = true; }); ctx.refresh(); }),
        btn('Annuler', 'defis-media-cancel', () => { activating = false; ctx.refresh(); }, 'share__small'),
      ));
    }
    box.append(h('p', { class: 'share__note', 'data-testid': 'defis-media-state' }, st.me.media
      ? (mediaOn(st) ? 'Photo/vidéo : activé chez vous deux.' : 'Photo/vidéo : activé chez vous ; ces défis apparaîtront quand l’autre l’aura activé aussi.')
      : 'Photo/vidéo : désactivé (aucun défi de ce type).'));
    return box;
  }

  // ------------------------------------------------------------------ lancement
  function launcher(): HTMLElement {
    const box = h('section', { 'data-testid': 'defis-launch' }, h('h3', {}, 'Lancer un défi complice'));
    const days = h('select', { 'data-testid': 'defis-days' });
    for (const n of [1, 3, 7]) days.append(h('option', { value: String(n) }, n === 1 ? 'Aujourd’hui' : `${n} jours (une mission par jour)`));
    box.append(h('label', {}, 'Pour', days));
    const other = ctx.edition === 'madame' ? 'monsieur' : 'madame';
    const run = async (custom: string | null) => {
      const k = await key();
      if (!k) return ctx.say('refused', 'Choisissez d’abord la phrase secrète du couple (⋯ → Album et messages).');
      const fresh = await loadDefis(ctx.store);
      // Goûts : un défi écarté (« pas pour nous » de l'un des deux) ou d'une étiquette mise de côté ne sort jamais ; ♥ / bof = pondération.
      const pk = pickerFor<Pair>(await loadGouts(ctx.store), 'defi', (p) => defiKey(p.theme));
      const pool = eligiblePairs(PAIRS, fresh).filter((p) => (p.media !== 'video' || canRecordMp4()) && pk.ok(p));
      const n = Number(days.value);
      const picked = pickPairs(pool, fresh.used, n, Math.random, pk.w);
      if (picked.length === 0) return ctx.say('refused', 'Plus rien à tirer ici pour vous deux.');
      const plan: Planned[] = picked.map((pair, i) => {
        if (custom && i === 0) {
          // « J'écris sa mission » : mon propre défi est complémentaire (tiré dans la banque, sans photo/vidéo).
          const base = pickPairs(pool.filter((p) => !p.media), fresh.used, 1, Math.random, pk.w)[0] ?? pair;
          const mine: Pair = { ...base, media: undefined, theme: 'Mission sur mesure', moment: 'soiree', duree_prevue: 'à votre rythme', indice_neutre_madame: 'Ton partenaire t’a préparé une petite attention.', indice_neutre_monsieur: 'Ton partenaire t’a préparé une petite attention.', revelation: 'Deux missions, une seule soirée : vous découvrez enfin comment elles s’emboîtent.' };
          return { pair: mine, date: addDays(today(), i), customOther: custom };
        }
        return { pair, date: addDays(today(), i) };
      });
      const { mine, offer } = await buildLaunch(plan, ctx.edition, ctx.now());
      await update((s) => { s.entries.push(...mine); s.used = [...s.used, ...plan.map((p) => p.pair.id)]; });
      const file = asFile(await buildOfferFile(offer, ctx.edition, k, ctx.now()), await nextShareName(ctx.store));
      customOpen = false;
      ctx.ready(file);
      ctx.say('ready', mine.length === 1 ? 'Votre mission secrète est prête, et celle de l’autre est dans le fichier chiffré à lui envoyer. ' : `${mine.length} missions prêtes. `);
    };
    box.append(
      btn('Tirer une paire au hasard', 'defis-launch-random', () => run(null)),
      btn('J’écris sa mission', 'defis-launch-custom', () => { customOpen = !customOpen; ctx.refresh(); }, 'share__small'),
    );
    if (customOpen) {
      const ta = h('input', { type: 'text', maxlength: '200', 'data-testid': 'defis-custom-text', placeholder: `Mission pour ${other === 'monsieur' ? 'monsieur' : 'madame'}…` });
      box.append(h('div', { class: 'couple__form' },
        h('label', {}, 'Sa mission (une seule, pour le premier jour)', ta),
        h('p', { class: 'share__note' }, 'L’app vous propose une mission complémentaire pour vous. Vous ne verrez pas la sienne en retour avant la révélation.'),
        btn('Créer', 'defis-custom-go', () => (ta.value.trim() ? run(ta.value) : ctx.say('refused', 'Écrivez d’abord la mission.'))),
      ));
    }
    return box;
  }

  // ------------------------------------------------------------------ caméra
  function openCamera(e: Entry, kind: 'photo' | 'video'): void {
    dispose();
    const overlay = h('div', { class: 'share__preview', 'data-testid': 'defis-cam', role: 'dialog', 'aria-label': kind === 'photo' ? 'Prendre une photo' : 'Enregistrer une vidéo' });
    const video = h('video', { class: 'share__media', playsinline: '', muted: '', autoplay: '', 'data-testid': 'defis-cam-video' });
    video.muted = true;
    const bar = h('div', {});
    const msg = h('p', { class: 'share__note', role: 'status', 'data-testid': 'defis-cam-msg' }, 'Ouverture de la caméra… Ce que vous capturez reste dans l’app, chiffré.');
    overlay.append(video, msg, bar);
    ctx.root.append(overlay);
    let stream: MediaStream | null = null;
    let rec: MediaRecorder | null = null;
    let url: string | null = null;
    const stop = () => {
      try { if (rec && rec.state !== 'inactive') rec.stop(); } catch { /* déjà arrêté */ }
      stream?.getTracks().forEach((t) => t.stop());
      video.pause();
      video.srcObject = null; // plus aucun aperçu après la fermeture
      video.removeAttribute('src');
      video.load();
      if (url) URL.revokeObjectURL(url);
      url = null;
      overlay.remove();
      cam = null;
    };
    cam = { stop };
    const keep = async (blob: Blob) => {
      const k = await key();
      if (!k) { msg.textContent = 'Phrase secrète du couple manquante.'; return; }
      msg.textContent = 'Chiffrement…';
      try {
        const r = await saveCapture(ctx.store, blob, e.id, ctx.edition, k, ctx.now());
        await update((s) => { const x = s.entries.find((y) => y.id === e.id); if (x) { x.myDone = true; x.doneAt = ctx.now(); x.mediaId = r.id; x.mediaSent = false; } });
        stop();
        ctx.say('done', 'Capturé et chiffré dans l’app (rien dans la galerie du téléphone). Envoyez-le quand vous le décidez.');
      } catch (err) {
        msg.textContent = receiveErrorMessage(err);
      }
    };
    const preview = (blob: Blob) => {
      stream?.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      url = URL.createObjectURL(blob);
      video.src = url;
      video.controls = kind === 'video';
      void video.play().catch(() => undefined);
      bar.replaceChildren(
        btn('Garder', 'defis-cam-keep', () => keep(blob)),
        btn('Refaire', 'defis-cam-retry', () => { stop(); openCamera(e, kind); }, 'share__small'),
        btn('Annuler', 'defis-cam-cancel', stop, 'share__small'),
      );
      msg.textContent = 'Vérifiez avant de garder.';
    };
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: kind === 'video' });
        video.srcObject = stream;
        await video.play().catch(() => undefined);
        msg.textContent = kind === 'photo' ? 'Cadrez-vous, puis touchez « Prendre ».' : 'Touchez « Démarrer », puis « Arrêter » (15 secondes suffisent).';
        if (kind === 'photo') {
          bar.append(btn('Prendre', 'defis-cam-shoot', async () => {
            const c = document.createElement('canvas');
            c.width = video.videoWidth || 640;
            c.height = video.videoHeight || 480;
            c.getContext('2d')!.drawImage(video, 0, 0);
            const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.92));
            if (blob) preview(blob);
            else msg.textContent = 'La capture a échoué.';
          }));
        } else {
          const chunks: Blob[] = [];
          rec = new MediaRecorder(stream, { mimeType: 'video/mp4' });
          rec.ondataavailable = (ev) => ev.data.size && chunks.push(ev.data);
          rec.onstop = () => chunks.length && preview(new Blob(chunks, { type: 'video/mp4' }));
          bar.append(btn('Démarrer', 'defis-cam-start', () => { rec!.start(); msg.textContent = 'Enregistrement…'; }), btn('Arrêter', 'defis-cam-stop', () => { if (rec!.state !== 'inactive') rec!.stop(); }));
        }
        bar.append(btn('Annuler', 'defis-cam-cancel', stop, 'share__small'));
      } catch {
        msg.textContent = 'Caméra indisponible ou refusée. Autorisez-la dans les réglages du navigateur, ou passez ce défi.';
        bar.replaceChildren(btn('Fermer', 'defis-cam-cancel', stop, 'share__small'));
      }
    })();
  }

  async function mediaBox(e: Entry): Promise<HTMLElement | null> {
    if (!e.mediaId) return null;
    const rec = await ctx.store.getDefiMedia(e.mediaId);
    if (!rec) return null;
    const box = h('div', { 'data-testid': 'defis-media-box' });
    const k = await key();
    if (k) {
      try {
        const { blob, mime } = await openStored(rec, k);
        const url = URL.createObjectURL(blob);
        box.append(mime.startsWith('video/') ? Object.assign(h('video', { class: 'share__media', controls: '', playsinline: '' }), { src: url }) : Object.assign(h('img', { class: 'share__media', alt: 'Votre capture' }), { src: url }));
      } catch { /* aperçu indisponible */ }
    }
    box.append(
      btn(e.mediaSent ? 'Renvoyer à mon partenaire' : 'Envoyer à mon partenaire (fichier chiffré)', 'defis-media-send', async () => {
        const f = asFile(rec.blob, await nextShareName(ctx.store));
        await update((s) => { const x = s.entries.find((y) => y.id === e.id); if (x) x.mediaSent = true; });
        ctx.ready(f);
        ctx.say('ready');
      }, 'share__small'),
      btn('Supprimer de mon téléphone', 'defis-media-delete', async () => {
        await ctx.store.removeDefiMedia(rec.id);
        await update((s) => { const x = s.entries.find((y) => y.id === e.id); if (x) { x.mediaId = null; x.mediaSent = false; } });
        ctx.say('done', 'Média supprimé de ce téléphone.');
      }, 'share__small'),
    );
    return box;
  }

  // ------------------------------------------------------------------ cartes
  async function card(e: Entry, view: ReturnType<typeof visible>[number]['view']): Promise<HTMLElement> {
    const li = h('li', { class: 'jeux__card', 'data-testid': 'defi-card', 'data-view': view, 'data-id': e.id });
    const noun = e.media ? (e.media === 'photo' ? 'photo' : 'vidéo') : '';
    if (view === 'futur') {
      li.append(h('p', { 'data-testid': 'defi-future' }, `♥ Une mission secrète t’attend le ${dayLabel(e.date)}.`));
      return li;
    }
    li.append(h('p', { class: 'share__note' }, `${dayLabel(e.date)} · ${e.moment === 'soiree' ? 'soirée' : e.moment === 'journee' ? 'journée' : e.moment === 'nuit' ? 'nuit' : 'week-end'} · ${e.duree}`));
    if (view === 'mission' || view === 'attente') {
      li.append(h('p', { 'data-testid': 'defi-mine' }, h('strong', {}, 'Ta mission : '), e.mine));
      li.append(h('p', { class: 'share__note', 'data-testid': 'defi-partner-pending' }, `♥ Ton partenaire a une mission en cours. Révélation à ${hhmm(e.revealAt)}, ou dès que vous avez tous les deux validé.`));
      if (e.hint) li.append(h('p', { class: 'share__note', 'data-testid': 'defi-hint' }, e.hint));
      if (view === 'mission') {
        if (e.capture) {
          const ok = e.media === 'photo' ? canCapture() : canCapture() && canRecordMp4();
          li.append(ok
            ? btn(e.media === 'photo' ? 'Prendre la photo' : 'Enregistrer la vidéo', 'defi-capture', () => openCamera(e, e.media!))
            : h('p', { class: 'share__err' }, `Ce navigateur ne peut pas enregistrer cette ${noun}. Passez ce défi.`));
        } else {
          li.append(btn('C’est fait', 'defi-done', async () => { await update((s) => { const x = s.entries.find((y) => y.id === e.id); if (x) { x.myDone = true; x.doneAt = ctx.now(); } }); ctx.refresh(); }));
        }
        li.append(btn('Passer', 'defi-pass', async () => { const g = await loadGouts(ctx.store); recordPass(g, e.level, ctx.now()); await saveGouts(ctx.store, g); await update((s) => { const x = s.entries.find((y) => y.id === e.id); if (x) x.passed = true; }); ctx.say('done', 'Défi mis de côté, sans justification. Envoyez vos réglages pour que l’autre le sache, sans aucun reproche.'); }, 'share__small'));
      } else {
        li.append(h('p', { 'data-testid': 'defi-waiting' }, 'Mission accomplie ✓ En attente de la révélation.'));
      }
    } else {
      const r = await reveal(e, ctx.now());
      if (typeof r === 'object') {
        li.append(
          h('div', { class: 'jeux__heart', 'aria-hidden': 'true' }, '♥'),
          h('h3', {}, 'Vos missions'),
          h('p', { 'data-testid': 'defi-reveal-mine' }, h('strong', {}, 'Ta mission : '), e.mine),
          h('p', { 'data-testid': 'defi-reveal-other' }, h('strong', {}, 'Sa mission : '), r.m),
          h('p', { class: 'jeux__letter', 'data-testid': 'defi-reveal-text' }, r.rev),
        );
        // On ne vote qu'après la révélation : le thème d'une mission n'est jamais montré avant.
        const g = await loadGouts(ctx.store);
        const cur = PAIRS.find((p) => defiKey(p.theme) === defiKey(e.theme));
        li.append(voteBar({ st: () => g, save: () => saveGouts(ctx.store, g), now: ctx.now }, defiKey(e.theme), cur?.tags ?? []));
      } else {
        li.append(h('p', { 'data-testid': 'defi-mine' }, h('strong', {}, 'Ta mission : '), e.mine), h('p', { class: 'share__note', 'data-testid': 'defi-wait-key' }, 'C’est l’heure de la révélation, mais la mission de l’autre n’est pas encore arrivée : envoyez-lui votre état, puis ouvrez le sien (boutons ci-dessous).'));
      }
    }
    const m = await mediaBox(e);
    if (m) li.append(m);
    return li;
  }

  let confirmAll = false;
  /** « Mes médias de défis » : toujours accessible (même réglage désactivé), suppression individuelle ou totale, jamais automatique. */
  async function myMedia(): Promise<HTMLElement> {
    const recs = await ctx.store.listDefiMedia();
    const st = await loadDefis(ctx.store);
    const box = h('details', { 'data-testid': 'defis-mymedia' }, h('summary', {}, `Mes médias de défis (${recs.length})`));
    box.append(h('p', { class: 'share__note' }, 'Photos et vidéos capturées dans l’app, chiffrées sur ce téléphone. Rien n’est jamais supprimé automatiquement : vous gardez la main, même si le réglage est désactivé.'));
    if (!recs.length) box.append(h('p', { class: 'share__note', 'data-testid': 'mymedia-empty' }, 'Aucun média.'));
    for (const r of recs.sort((a, b) => b.createdAt - a.createdAt)) {
      const e = st.entries.find((x) => x.id === r.entryId);
      box.append(h('p', { 'data-testid': 'mymedia-item' }, `${r.kind === 'video' ? 'Vidéo' : 'Photo'} du ${new Date(r.createdAt).toLocaleDateString('fr-FR')}${e ? ` · ${e.date}` : ''} · ${Math.max(1, Math.round(r.size / 1024))} Ko `,
        btn('Supprimer', 'mymedia-delete', async () => {
          await ctx.store.removeDefiMedia(r.id);
          await update((s) => { const x = s.entries.find((y) => y.mediaId === r.id); if (x) { x.mediaId = null; x.mediaSent = false; } });
          ctx.say('done', 'Média supprimé de ce téléphone.');
        }, 'share__small')));
    }
    if (recs.length) {
      box.append(confirmAll
        ? btn('Confirmer : tout supprimer', 'mymedia-delete-all-confirm', async () => {
          confirmAll = false;
          for (const r of await ctx.store.listDefiMedia()) await ctx.store.removeDefiMedia(r.id);
          await update((s) => { for (const x of s.entries) { x.mediaId = null; x.mediaSent = false; } });
          ctx.say('done', 'Tous les médias de défis sont supprimés de ce téléphone.');
        }, 'share__small')
        : btn('Tout supprimer', 'mymedia-delete-all', () => { confirmAll = true; ctx.refresh(); }, 'share__small'));
    }
    if (recs.length) box.setAttribute('open', '');
    return box;
  }

  async function render(): Promise<HTMLElement> {
    const sec = h('section', { 'data-testid': 'defis' });
    const st = await loadDefis(ctx.store);
    const k = await key();
    sec.append(
      scene('cupidon'),
      h('p', { class: 'share__note' }, 'Chacun reçoit SA mission, secrète ; elles s’emboîtent. Rien d’explicite hors de l’app. Les missions voyagent dans un fichier chiffré ; la mission de l’autre y est scellée et l’app ne l’affiche qu’à la révélation. C’est une protection de l’app, pas un coffre-fort : quelqu’un qui manipulerait un téléphone déverrouillé pourrait la contourner.'),
      h('p', { class: 'share__note', 'data-testid': 'defis-settings-hint' }, 'Votre niveau et l’option photo/vidéo se règlent dans l’onglet Réglages.'),
    );
    sec.append(await myMedia());
    if (!k) {
      sec.append(h('p', { class: 'share__err', 'data-testid': 'defis-nokey' }, 'Choisissez d’abord la phrase secrète du couple (⋯ → Album et messages).'));
      return sec;
    }
    sec.append(launcher());
    const input = h('input', { type: 'file', accept: '.bin,application/octet-stream', class: 'import__input', 'data-testid': 'defis-receive-input' });
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      input.value = '';
      const kk = await key();
      if (!f || !kk) return;
      ctx.say('working', 'Ouverture du fichier…');
      try {
        ctx.say('done', await (await receiveFile(f, { store: ctx.store, base: kk, edition: ctx.edition })).commit());
      } catch (e) {
        ctx.say('refused', receiveErrorMessage(e));
      }
    });
    sec.append(h('div', {},
      btn('Envoyer mes réglages et mon avancement', 'defis-send-state', async () => {
        const jeux = await loadJeux(ctx.store);
        ctx.ready(asFile(await buildStateFile(await loadDefis(ctx.store), ctx.edition, k, ctx.now(), {}, jeux.piment[ctx.edition], jeux.sansLimite[ctx.edition], jeux.lieuxAudacieux[ctx.edition], { on: jeux.jouetsOn[ctx.edition], ids: jeux.jouets[ctx.edition] }), await nextShareName(ctx.store)));
        ctx.say('ready');
      }),
      btn('Ouvrir le fichier de l’autre', 'defis-receive-btn', () => input.click()),
      input,
    ));
    const list = visible(st, ctx.now(), today());
    const stats = statsOf(st.entries, today());
    sec.append(h('p', { class: 'share__note', 'data-testid': 'defis-stats' }, `Points : ${stats.points} · missions accomplies : ${stats.done} · série : ${stats.streak} jour(s)`));
    if (stats.trophies.length) sec.append(h('p', { class: 'share__note', 'data-testid': 'defis-trophies' }, `Trophées : ${stats.trophies.map((t) => t.label).join(' · ')}`));
    const ul = h('ul', { class: 'share__list', 'data-testid': 'defis-list' });
    for (const { e, view } of list) ul.append(await card(e, view));
    sec.append(list.length ? ul : h('p', { class: 'share__note', 'data-testid': 'defis-empty' }, 'Aucun défi pour le moment. Lancez-en un, ou ouvrez le fichier de l’autre.'));
    return sec;
  }

  return { render, dispose, settingsView: async () => settings(await loadDefis(ctx.store)) };
}
