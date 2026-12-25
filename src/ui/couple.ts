/**
 * Le coin du couple (tranche 7) : rendez-vous communs (mode discret, surprise, .ics), notes partagées,
 * synchronisation par le canal chiffré. Tout est local ; aucune requête réseau.
 * Règle d'or : le TITRE SECRET ne s'affiche qu'ici (app déverrouillée) ; tout ce qui sort (couverture, .ics, nom de
 * fichier, notification) n'utilise que le TITRE PUBLIC.
 */
import type { MediaStore } from '../media/db.ts';
import type { Edition } from '../manifest/schema.ts';
import { ALARMS, buildIcs, icsFileName } from '../couple/ics.ts';
import { CoupleRepo } from '../couple/repo.ts';
import {
  CATS, create, edit, emptyNote, emptyRdv, LIM, resolve, revealTime, startOf, TOPICS, visiblePlace,
  type Cat, type Item, type ListEntry, type NoteItem, type RdvData, type RdvItem, newId,
} from '../couple/model.ts';
import { asFile, canNativeShare, download, nativeShare, nextShareName, receiveErrorMessage, receiveFile } from '../share/channel.ts';
import { fromLabel } from '../share/messages.ts';
import { createJeux } from './jeux.ts';
import { createDefis } from './defis.ts';
import { createIdees } from './idees.ts';
import { createFlash } from './flash.ts';
import '../flash/store.ts';
import { helpBox, helpButton } from './aide.ts';

export type CoupleTab = 'rdv' | 'notes' | 'jeux' | 'defis' | 'idees' | 'flash' | 'reglages';
type Tab = CoupleTab;

/** Barre d'onglets du bas : une icône et un mot court par onglet (lisible à 407 px). */
const SVG_ICON: Record<Tab, string> = {
  rdv: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  notes: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h7"/>',
  jeux: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1.1" fill="currentColor"/><circle cx="15" cy="15" r="1.1" fill="currentColor"/><circle cx="12" cy="12" r="1.1" fill="currentColor"/>',
  defis: '<path d="M12 20C6 15.5 4 12.5 4 9.5 4 7.2 5.6 6 7.4 6c1.9 0 3.4 1.3 4.6 3 1.2-1.7 2.7-3 4.6-3C18.4 6 20 7.2 20 9.5c0 3-2 6-8 10.5z"/>',
  idees: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z"/>',
  flash: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  reglages: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1"/>',
};
const TAB_LIST: Array<[Tab, string]> = [['rdv', 'Agenda'], ['notes', 'Notes'], ['jeux', 'Jeux'], ['defis', 'Défis'], ['idees', 'Idées'], ['flash', 'Photo'], ['reglages', 'Réglages']];
function tabIcon(t: Tab): SVGSVGElement {
  const d = document.createElement('div');
  d.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" class="ctab__ico">${SVG_ICON[t]}</svg>`;
  return d.firstElementChild as SVGSVGElement;
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...c: Array<Node | string>) {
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
const field = (label: string, el: HTMLElement) => h('label', {}, label, el);
const input = (type: string, testid: string, value = '', max = LIM.title) => {
  const i = h('input', { type, 'data-testid': testid, ...(type === 'text' ? { maxlength: String(max) } : {}) });
  i.value = value;
  return i;
};
const select = (testid: string, opts: Array<{ id: string; label: string }>, value: string) => {
  const s = h('select', { 'data-testid': testid });
  for (const o of opts) s.append(h('option', { value: o.id }, o.label));
  s.value = value;
  return s;
};

const when = (d: Pick<RdvData, 'date' | 'time'>): string => {
  const t = startOf(d);
  return Number.isFinite(t) ? `${new Date(t).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} à ${d.time}` : '—';
};
const catLabel = (c: Cat) => CATS.find((x) => x.id === c)!.label;

export interface CoupleCtx {
  store: MediaStore;
  edition: Edition;
  /** Masquage rapide (écran neutre + PIN). */
  hide: () => void;
  now?: () => number;
  /** Onglet à ouvrir d'emblée (menu ⋯ → Réglages). */
  tab?: CoupleTab;
  /** Changer le code (menu ⋯) : absent quand le verrou est désactivé (builds de test). */
  changeCode?: () => Promise<void>;
  /** Ouvre « Album et messages » (phrase secrète). */
  openAlbum?: () => void;
  /** Rouvre l'assistant de démarrage. */
  openAssistant?: () => void;
}

/** Résumé d'une version (dans l'app uniquement : le titre secret y figure). */
function summarize(it: Item): string {
  if (it.deleted) return 'Supprimé';
  if (it.kind === 'rdv') {
    const d = it.d;
    return [d.discreet && d.secretTitle ? d.secretTitle : d.publicTitle, when(d), d.place, d.note, d.outfit].filter(Boolean).join(' · ');
  }
  const d = it.d;
  return [d.title, d.text, ...d.list.map((e) => `${e.done ? '☑' : '☐'} ${e.text}`)].filter(Boolean).join(' · ');
}

export function openCouple(ctx: CoupleCtx): void {
  if (document.querySelector('[data-testid=couple-panel]')) return;
  const now = ctx.now ?? Date.now;
  const repo = new CoupleRepo(ctx.store, ctx.edition, now);
  const me = ctx.edition;
  const root = h('div', { class: 'share couple', role: 'dialog', 'aria-label': 'Notre coin', 'data-testid': 'couple-panel' });
  document.body.append(root);
  let tab: Tab = ctx.tab ?? 'rdv';
  let helpOpen = false;
  let form: { kind: 'rdv' | 'note'; item?: Item; sub?: 'list' | 'postit' } | null = null;
  let status: { state: string; nodes: Array<Node | string> } | null = null;
  let ready: File | null = null;
  let alarmMin = 60;
  let confirming: string | null = null;

  const say = (state: string, ...nodes: Array<Node | string>) => {
    status = { state, nodes };
    void render();
  };
  const setTab = (t: Tab) => { jeux.dispose(); defis.dispose(); idees.dispose(); flash.dispose(); tab = t; form = null; status = null; confirming = null; helpOpen = false; void render(); };
  const jeux = createJeux({ store: ctx.store, edition: ctx.edition, repo, now, root, say, ready: (f) => { ready = f; }, refresh: () => void render(), openSettings: () => setTab('reglages') });
  const defis = createDefis({ store: ctx.store, edition: ctx.edition, now, root, say, ready: (f) => { ready = f; }, refresh: () => void render() });
  const idees = createIdees({ store: ctx.store, edition: ctx.edition, now, root, say, ready: (f) => { ready = f; }, refresh: () => void render() });
  const flash = createFlash({ store: ctx.store, edition: ctx.edition, now, say, ready: (f) => { ready = f; }, refresh: () => void render() });
  const onDefis = () => { if (tab === 'flash' || tab === 'defis' || tab === 'idees' || tab === 'jeux' || tab === 'reglages') void render(); };
  document.addEventListener('cb-defis-changed', onDefis);
  document.addEventListener('cb-idees-changed', onDefis);
  document.addEventListener('cb-flash-changed', onDefis);
  document.addEventListener('cb-gouts-changed', onDefis);
  const close = () => {
    document.removeEventListener('cb-hide', close);
    document.removeEventListener('cb-defis-changed', onDefis);
    document.removeEventListener('cb-idees-changed', onDefis);
    document.removeEventListener('cb-flash-changed', onDefis);
    document.removeEventListener('cb-gouts-changed', onDefis);
    idees.dispose();
    jeux.dispose();
    defis.dispose();
    root.remove();
  };
  document.addEventListener('cb-hide', close);
  const key = () => ctx.store.getMeta<CryptoKey>('share-key');

  // ---------------------------------------------------------------- rendez-vous
  function rdvForm(existing?: RdvItem): HTMLElement {
    const d0: RdvData = existing?.d ?? emptyRdv(me);
    const owner = d0.owner === me;
    const cat = select('rdv-cat', CATS, d0.cat);
    const pub = input('text', 'rdv-public', d0.publicTitle);
    const sec = input('text', 'rdv-secret', d0.secretTitle);
    const discreet = h('input', { type: 'checkbox', 'data-testid': 'rdv-discreet' });
    discreet.checked = existing ? d0.discreet : false;
    const date = input('date', 'rdv-date', d0.date);
    const time = input('time', 'rdv-time', d0.time);
    const place = input('text', 'rdv-place', d0.place, LIM.place);
    const note = input('text', 'rdv-note', d0.note, LIM.note);
    const outfit = input('text', 'rdv-outfit', d0.outfit, LIM.note);
    const revealT = input('time', 'rdv-reveal-time', d0.revealAt ? new Date(d0.revealAt).toTimeString().slice(0, 5) : d0.time);
    const err = h('p', { class: 'share__err', role: 'alert', 'data-testid': 'rdv-err' });
    const secWrap = field('Titre secret (visible seulement ici, jamais hors de l’app)', sec);
    const surpriseWrap = h('div', { 'data-testid': 'rdv-surprise-fields' },
      field('Tenue / consigne (« habille-toi chic »)', outfit),
      ...(owner ? [] : [h('p', { class: 'share__note' }, 'Le lieu est choisi par l’organisateur : il restera caché jusqu’à l’heure prévue.')]),
    );
    const placeLabel = h('span', {});
    const placeField = h('label', {}, placeLabel, place);
    const revealWrap = field('Le lieu est dévoilé à partir de (heure)', revealT);
    const reveal = h('div', {}, revealWrap);
    const sync = () => {
      const s = cat.value === 'surprise';
      secWrap.hidden = !discreet.checked;
      surpriseWrap.hidden = !s;
      reveal.hidden = !s || !owner;
      placeField.hidden = s && !owner;
      placeLabel.textContent = s ? 'Lieu SECRET (il reste sur ce téléphone et n’est envoyé qu’à l’heure choisie)' : 'Lieu';
    };
    cat.addEventListener('change', () => {
      if (cat.value === 'coquine') discreet.checked = true; // les rendez-vous 🔥 sont discrets par défaut
      sync();
    });
    discreet.addEventListener('change', sync);
    void (async () => {
      if (existing && d0.cat === 'surprise' && owner && !d0.place) place.value = await repo.place(existing.id);
      sync();
    })();
    sync();
    const save = btn('Enregistrer', 'rdv-save', async () => {
      const t = startOf({ date: date.value, time: time.value });
      if (!date.value || !Number.isFinite(t)) return void (err.textContent = 'Choisissez une date et une heure valides.');
      const isDiscreet = discreet.checked;
      const title = pub.value.trim() || (isDiscreet ? 'RDV' : '');
      if (!title) return void (err.textContent = 'Donnez un titre (neutre si le rendez-vous est discret).');
      const isSurprise = cat.value === 'surprise';
      const reveal = isSurprise ? startOf({ date: date.value, time: revealT.value || time.value }) : null;
      const placeText = place.value.trim();
      const keepRevealed = !!existing && !d0.placeHidden && !!d0.place;
      const secretPlace = isSurprise && owner && !keepRevealed;
      let placeOut = placeText;
      let hiddenOut = false;
      if (isSurprise && !owner) [placeOut, hiddenOut] = [d0.place, d0.placeHidden]; // le destinataire ne touche pas au lieu
      else if (secretPlace) [placeOut, hiddenOut] = ['', !!placeText]; // lieu secret : local seulement
      const d: RdvData = {
        ...d0,
        cat: cat.value as Cat,
        publicTitle: title,
        secretTitle: isDiscreet ? sec.value.trim() : '',
        discreet: isDiscreet,
        date: date.value,
        time: time.value,
        place: placeOut,
        note: note.value.trim(),
        outfit: isSurprise ? outfit.value.trim() : '',
        revealAt: reveal,
        placeHidden: hiddenOut,
        owner: d0.owner,
      };
      const it = existing ? edit(existing, d, me, now()) : create('rdv', d, me, now());
      await repo.save(it);
      if (secretPlace) await repo.setPlace(it.id, placeText);
      form = null;
      say('done', 'Rendez-vous enregistré.');
    });
    return h('div', { class: 'couple__form', 'data-testid': 'rdv-form' },
      field('Catégorie', cat),
      field('Titre public, neutre (« Dîner », « RDV ») : c’est le seul visible hors de l’app', pub),
      h('label', {}, discreet, ' Rendez-vous discret (titre secret en plus)'),
      secWrap, field('Date', date), field('Heure', time), placeField, surpriseWrap, reveal, field('Note', note), err, save,
      btn('Annuler', 'rdv-cancel', () => { form = null; void render(); }),
    );
  }

  function conflictBox(it: Item): HTMLElement {
    const box = h('div', { class: 'couple__conflict', 'data-testid': 'conflict-box' }, h('p', {}, h('strong', {}, 'Conflit : '), 'vous avez tous les deux modifié cet élément entre deux synchronisations. Rien n’est perdu : choisissez la version à garder.'));
    const versions: Array<[Item, string]> = [[it, 'Version affichée (la plus récente)'], ...it.conflicts.map((c): [Item, string] => [c, 'Autre version'])];
    versions.forEach(([v, label], i) => {
      box.append(h('div', { class: 'couple__version', 'data-testid': i === 0 ? 'conflict-current' : 'conflict-other' }, h('small', {}, `${label} — ${fromLabel(v.by)}, ${new Date(v.modified).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}`), h('p', {}, summarize(v)),
        btn('Garder celle-ci', `conflict-pick-${i === 0 ? 'current' : 'other'}`, async () => {
          const r = resolve(it, v, me, now());
          await repo.save(r);
          say('done', 'Conflit tranché. Envoyez un fichier de synchronisation pour que l’autre téléphone le sache.');
        }, 'share__small')));
    });
    return box;
  }

  async function rdvTab(): Promise<HTMLElement> {
    const sec = h('section', {});
    if (form?.kind === 'rdv') {
      sec.append(rdvForm(form.item as RdvItem | undefined));
      return sec;
    }
    const alarm = select('ics-alarm', ALARMS.map((a) => ({ id: String(a.min), label: a.label })), String(alarmMin));
    alarm.addEventListener('change', () => (alarmMin = Number(alarm.value)));
    sec.append(
      btn('+ Nouveau rendez-vous', 'rdv-new', () => { form = { kind: 'rdv' }; void render(); }),
      h('p', { class: 'share__note', 'data-testid': 'ics-note' }, 'Pas de notification dans l’app (Chrome n’en propose pas sans serveur). « Ajouter à mon agenda » crée un fichier pour l’agenda du téléphone, qui gère le rappel. Attention : l’agenda du téléphone peut se synchroniser dans le cloud (compte Google…) : le fichier ne contient donc que le titre public, la date et l’heure : jamais le titre secret, le lieu ni la note, quel que soit le rendez-vous.'),
      field('Rappel de l’agenda', alarm),
    );
    const items = ((await repo.visible()).filter((i) => i.kind === 'rdv') as RdvItem[]).sort((a, b) => startOf(a.d) - startOf(b.d) || a.id.localeCompare(b.id));
    const ul = h('ul', { class: 'share__list', 'data-testid': 'rdv-list' });
    for (const it of items) {
      const d = it.d;
      const li = h('li', { 'data-testid': 'rdv-item', 'data-id': it.id });
      if (it.conflicts.length) li.append(conflictBox(it));
      if (it.deleted) {
        ul.append(li);
        continue;
      }
      const shownTitle = d.discreet && d.secretTitle ? d.secretTitle : d.publicTitle;
      li.append(h('strong', { 'data-testid': 'rdv-title' }, shownTitle), ' ', h('small', {}, catLabel(d.cat)));
      if (d.discreet) li.append(h('div', { class: 'share__note', 'data-testid': 'rdv-public-label' }, `Titre public (hors de l’app) : ${d.publicTitle}`));
      li.append(h('div', {}, when(d)));
      const vp = visiblePlace(d, me, now());
      if (d.cat === 'surprise' && d.owner === me && d.placeHidden) {
        const sp = h('div', { 'data-testid': 'rdv-place-secret' });
        li.append(sp);
        void repo.place(it.id).then((p) => (sp.textContent = `Lieu secret (sur ce téléphone seulement) : ${p}`));
      } else if (vp.hidden) {
        li.append(h('div', { 'data-testid': 'rdv-place-hidden' }, `Lieu : surprise, dévoilé à ${new Date(revealTime(d)).toTimeString().slice(0, 5)}`));
      } else if (vp.text) li.append(h('div', { 'data-testid': 'rdv-place' }, `Lieu : ${vp.text}`));
      if (d.outfit) li.append(h('div', { 'data-testid': 'rdv-outfit-text' }, `Tenue : ${d.outfit}`));
      if (d.note) li.append(h('div', {}, d.note));
      li.append(h('small', {}, `Dernière modification : ${fromLabel(it.by)}`));
      const row = h('div', {});
      if (!it.conflicts.length) row.append(btn('Modifier', 'rdv-edit', () => { form = { kind: 'rdv', item: it }; void render(); }, 'share__small'));
      row.append(
        btn('Ajouter à mon agenda', 'rdv-ics', () => {
          const text = buildIcs(it.id, d, { alarmMin, now: now() });
          download(new File([text], icsFileName(d), { type: 'text/calendar' }));
          say('done', `Fichier d’agenda enregistré (rappel : ${ALARMS.find((a) => a.min === alarmMin)?.label ?? ''}). Il ne contient que le titre public.`);
        }, 'share__small'),
        confirming === it.id
          ? btn('Confirmer la suppression', 'rdv-delete-confirm', async () => { confirming = null; await repo.remove(it); say('done', 'Rendez-vous supprimé (la suppression sera propagée à la prochaine synchronisation).'); }, 'share__small')
          : btn('Supprimer', 'rdv-delete', () => { confirming = it.id; void render(); }, 'share__small'),
      );
      if (d.cat === 'surprise' && d.owner === me && d.placeHidden && now() >= revealTime(d)) {
        row.append(btn('Dévoiler le lieu', 'rdv-reveal', async () => {
          try {
            await repo.revealPlace(it);
            say('done', 'Lieu dévoilé. Envoyez maintenant un fichier de synchronisation (onglet Synchroniser) : c’est lui qui apporte le lieu.');
          } catch (e) {
            say('refused', (e as Error).message);
          }
        }, 'share__small'));
      }
      li.append(row);
      ul.append(li);
    }
    sec.append(items.length ? ul : h('p', { class: 'share__note', 'data-testid': 'rdv-empty' }, 'Aucun rendez-vous pour l’instant.'));
    if (items.some((i) => i.kind === 'rdv' && i.d.cat === 'surprise')) {
      sec.append(h('p', { class: 'share__note', 'data-testid': 'surprise-note' }, 'Surprise : le lieu secret ne quitte pas le téléphone de l’organisateur avant l’heure choisie. À l’heure, il le dévoile et envoie un nouveau fichier. Discrétion, pas coffre-fort : la date, la tenue et le titre public circulent à l’avance.'));
    }
    return sec;
  }

  // ---------------------------------------------------------------- notes
  function noteForm(existing?: NoteItem, kind: 'list' | 'postit' = 'list'): HTMLElement {
    const d0 = existing?.d ?? { ...emptyNote(), topic: kind === 'postit' ? ('postit' as const) : ('sorties' as const) };
    const isPostit = d0.topic === 'postit';
    const topic = select('note-topic', TOPICS.filter((t) => (t.id === 'postit') === isPostit), d0.topic);
    const tone = select('note-tone', [{ id: 'doux', label: 'Doux' }, { id: 'coquin', label: 'Coquin' }], d0.tone);
    const title = input('text', 'note-title', d0.title);
    const text = h('textarea', { rows: '3', maxlength: String(LIM.text), 'data-testid': 'note-text' });
    text.value = d0.text;
    const err = h('p', { class: 'share__err', role: 'alert', 'data-testid': 'note-err' });
    return h('div', { class: 'couple__form', 'data-testid': 'note-form' },
      ...(isPostit ? [] : [field('Sujet', topic)]), field('Ton', tone),
      ...(isPostit ? [] : [field('Titre', title)]),
      ...(isPostit ? [field('Texte', text)] : []),
      err,
      btn('Enregistrer', 'note-save', async () => {
        if (isPostit ? !text.value.trim() : !title.value.trim()) return void (err.textContent = isPostit ? 'Écrivez quelque chose.' : 'Donnez un titre à la liste.');
        const d = { ...d0, topic: topic.value as typeof d0.topic, tone: tone.value as 'doux' | 'coquin', title: title.value.trim(), text: text.value.trim() };
        await repo.save(existing ? edit(existing, d, me, now()) : create('note', d, me, now()));
        form = null;
        say('done', 'Note enregistrée.');
      }),
      btn('Annuler', 'note-cancel', () => { form = null; void render(); }),
    );
  }

  async function notesTab(): Promise<HTMLElement> {
    const sec = h('section', {});
    if (form?.kind === 'note') {
      sec.append(noteForm(form.item as NoteItem | undefined, form.sub));
      return sec;
    }
    sec.append(
      btn('+ Liste cochable', 'note-new-list', () => { form = { kind: 'note', sub: 'list' }; void render(); }),
      btn('+ Post-it', 'note-new-postit', () => { form = { kind: 'note', sub: 'postit' }; void render(); }),
    );
    const notes = ((await repo.visible()).filter((i) => i.kind === 'note') as NoteItem[]).sort((a, b) => b.modified - a.modified);
    const ul = h('ul', { class: 'share__list', 'data-testid': 'note-list' });
    for (const it of notes) {
      const d = it.d;
      const li = h('li', { 'data-testid': 'note-item', 'data-id': it.id, class: d.topic === 'postit' ? `couple__postit couple__postit--${d.tone}` : '' });
      if (it.conflicts.length) li.append(conflictBox(it));
      if (it.deleted) { ul.append(li); continue; }
      if (d.topic === 'postit') li.append(h('p', { 'data-testid': 'note-body' }, d.text));
      else {
        li.append(h('strong', { 'data-testid': 'note-heading' }, d.title), ' ', h('small', {}, `${TOPICS.find((t) => t.id === d.topic)!.label} · ${d.tone}`));
        const entries = h('ul', { class: 'couple__entries' });
        for (const e of d.list) {
          const cb = h('input', { type: 'checkbox', 'data-testid': 'note-check' });
          cb.checked = e.done;
          cb.addEventListener('change', async () => {
            await repo.save(edit(it, { ...d, list: d.list.map((x) => (x.id === e.id ? { ...x, done: cb.checked } : x)) }, me, now()));
            void render();
          });
          entries.append(h('li', {}, h('label', {}, cb, ' ', h('span', { 'data-testid': 'note-entry' }, e.text)), ' ', btn('×', 'note-entry-del', async () => {
            await repo.save(edit(it, { ...d, list: d.list.filter((x) => x.id !== e.id) }, me, now()));
            void render();
          }, 'share__small')));
        }
        const add = input('text', 'note-add-text', '', LIM.entry);
        add.setAttribute('aria-label', 'Nouvelle ligne');
        li.append(entries, add, btn('Ajouter', 'note-add', async () => {
          const t = add.value.trim();
          if (!t || d.list.length >= LIM.entries) return;
          const entry: ListEntry = { id: newId(), text: t, done: false };
          await repo.save(edit(it, { ...d, list: [...d.list, entry] }, me, now()));
          void render();
        }, 'share__small'));
      }
      li.append(h('small', {}, ` ${fromLabel(it.by)}`));
      const row = h('div', {});
      if (!it.conflicts.length) row.append(btn('Modifier', 'note-edit', () => { form = { kind: 'note', item: it }; void render(); }, 'share__small'));
      row.append(confirming === it.id
        ? btn('Confirmer la suppression', 'note-delete-confirm', async () => { confirming = null; await repo.remove(it); say('done', 'Note supprimée (propagée à la prochaine synchronisation).'); }, 'share__small')
        : btn('Supprimer', 'note-delete', () => { confirming = it.id; void render(); }, 'share__small'));
      li.append(row);
      ul.append(li);
    }
    sec.append(notes.length ? ul : h('p', { class: 'share__note', 'data-testid': 'note-empty' }, 'Aucune note pour l’instant.'));
    return sec;
  }

  // ---------------------------------------------------------------- synchronisation
  async function syncTab(): Promise<HTMLElement> {
    const sec = h('section', {});
    const k = await key();
    const openIn = h('input', { type: 'file', accept: '.bin,application/octet-stream', class: 'import__input', 'data-testid': 'sync-receive-input' });
    openIn.addEventListener('change', async () => {
      const f = openIn.files?.[0];
      openIn.value = '';
      const kk = await key();
      if (!f || !kk) return;
      say('working', 'Ouverture du fichier…');
      try {
        const prep = await receiveFile(f, { store: ctx.store, base: kk, edition: me });
        say('done', await prep.commit());
      } catch (e) {
        say('refused', receiveErrorMessage(e));
      }
    });
    sec.append(
      h('p', { class: 'share__note' }, 'Chacun envoie sa version à l’autre par un fichier chiffré (même canal et même phrase secrète que l’album). Le plus récent gagne ; une suppression est propagée ; si vous avez tous les deux modifié le même élément, les deux versions sont gardées et vous choisissez.'),
    );
    if (!k) {
      sec.append(h('p', { class: 'share__err', 'data-testid': 'sync-nokey' }, 'Choisissez d’abord la phrase secrète du couple (⋯ → Album et messages).'));
      return sec;
    }
    sec.append(
      btn('Envoyer ma version (fichier chiffré)', 'sync-send', async () => {
        say('working', 'Chiffrement…');
        try {
          ready = asFile(await repo.buildSync(k), await nextShareName(ctx.store));
          say('ready');
        } catch (e) {
          say('refused', receiveErrorMessage(e));
        }
      }),
      btn('Ouvrir le fichier de l’autre', 'sync-receive-btn', () => openIn.click()),
      openIn,
    );
    return sec;
  }

  function readyBox(): HTMLElement {
    const f = ready!;
    const box = h('div', { class: 'share__ready', 'data-testid': 'couple-ready' }, h('p', {}, `Fichier chiffré prêt : ${f.name}. Il est illisible sans votre phrase secrète.`));
    if (canNativeShare(f)) box.append(btn('Partager…', 'couple-native', async () => {
      const r = await nativeShare(f);
      if (r === 'shared') { ready = null; say('done', 'Fichier remis au partage. Rangez-le dans le dossier commun de votre cloud.'); }
      else if (r === 'failed') say('refused', 'Le partage direct a échoué : utilisez « Télécharger ».');
    }));
    box.append(
      btn('Télécharger', 'couple-download', () => { download(f); ready = null; say('done', 'Fichier enregistré dans Téléchargements. Déposez-le dans le dossier commun de votre cloud.'); }),
      btn('Annuler', 'couple-ready-cancel', () => { ready = null; void render(); }),
    );
    return box;
  }

  // ---------------------------------------------------------------- réglages
  async function reglagesTab(): Promise<HTMLElement> {
    const sec = h('section', { 'data-testid': 'reglages' });
    const card = (title: string, ...nodes: Array<Node | string>) => h('section', { class: 'set' }, h('h3', {}, title), ...nodes);
    sec.append(
      card('Jeux : niveau et options', await jeux.settings()),
      card('Défis : niveau et photo/vidéo', await defis.settingsView()),
      card('Protection',
        h('p', { class: 'share__note' }, 'Le code ouvre l’app ; la phrase secrète protège ce que vous vous envoyez.'),
        ...(ctx.changeCode ? [btn('Changer mon code', 'reglages-code', () => ctx.changeCode!())] : []),
        btn('Phrase secrète du couple', 'reglages-phrase', () => ctx.openAlbum?.())),
      card('Échanger avec l’autre téléphone', await syncTab()),
      card('Premiers pas',
        h('p', { class: 'share__note' }, 'L’assistant refait le tour : code, phrase, niveau, options et premier envoi.'),
        btn('Ouvrir l’assistant de démarrage', 'reglages-assistant', () => ctx.openAssistant?.())),
    );
    return sec;
  }

  let renderSeq = 0;
  async function render() {
    const mySeq = ++renderSeq;
    const tabs = h('nav', { class: 'ctabs', 'aria-label': 'Sections de Notre coin' });
    for (const [t, label] of TAB_LIST) {
      const b = btn('', `couple-tab-${t}`, () => setTab(t), 'ctab');
      b.append(tabIcon(t), h('span', {}, label));
      b.setAttribute('aria-pressed', String(tab === t));
      b.setAttribute('aria-label', label);
      tabs.append(b);
    }
    const body = h('div', { class: 'share__body' }, tab === 'rdv' ? await rdvTab() : tab === 'notes' ? await notesTab() : tab === 'jeux' ? await jeux.render() : tab === 'defis' ? await defis.render() : tab === 'idees' ? await idees.render() : tab === 'flash' ? await flash.render() : await reglagesTab());
    const st = h('div', { class: 'share__status', role: 'status', 'aria-live': 'polite', 'data-testid': 'couple-status', 'data-state': status?.state ?? 'idle' });
    if (status) st.append(...status.nodes);
    if (ready) st.append(readyBox());
    if (mySeq !== renderSeq) return; // un rendu plus récent est en cours : ne pas écraser avec des données périmées
    const help = helpButton(tab, () => helpOpen, () => { helpOpen = !helpOpen; void render(); });
    root.replaceChildren(
      h('header', { class: 'share__head' }, h('h2', {}, 'Notre coin'), h('span', { class: 'share__tools' }, help, btn('Masquer', 'couple-hide', () => ctx.hide(), 'share__small'), btn('✕', 'couple-close', close, 'share__small share__x'))),
      ...(helpOpen ? [helpBox(tab)] : []),
      st, body, tabs,
    );
    root.querySelector('[data-testid=couple-close]')?.setAttribute('aria-label', 'Fermer');
  }
  void render();
}
