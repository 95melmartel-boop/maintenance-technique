/**
 * Notre coin > Idées (tranche 9, 2e partie) : frise « Notre histoire » + compteur et jalons, Nos envies (liste commune),
 * capsule temporelle, surprise à gratter, compte à rebours coquin, tapotements codés, énigme (escape game), accord secret « ce soir ? »,
 * histoire à quatre mains, 36 questions + 4 minutes de regard, bande-son (lien ouvert seulement au toucher). Tout local, zéro réseau.
 */
import type { MediaStore } from '../media/db.ts';
import type { Edition } from '../manifest/schema.ts';
import { DECORS, MODELES, QUESTIONS_36 } from '../idees/content.ts';
import {
  accordMatch, capsuleOpen, drop, envieState, isAnniversary, list, makeEscape, openCases, put, safeLink, setVote, toPattern, togetherInfo, tryEscape, windowKey,
  type IdeesState, type Vote,
} from '../idees/model.ts';
import { buildIdeesFile, ideesChanged, loadIdees, saveIdees } from '../idees/store.ts';
import { ymd } from '../jeux/engine.ts';
import { asFile, nextShareName } from '../share/channel.ts';

export interface IdeesCtx {
  store: MediaStore;
  edition: Edition;
  now: () => number;
  say: (state: string, ...nodes: Array<Node | string>) => void;
  ready: (f: File) => void;
  refresh: () => void;
  root: HTMLElement;
}
type Sec = 'histoire' | 'envies' | 'capsule' | 'gratter' | 'compte' | 'tap' | 'escape' | 'accord' | 'quatre' | 'q36' | 'son';
const SECS: Array<[Sec, string]> = [
  ['histoire', 'Notre histoire'], ['envies', 'Nos envies'], ['capsule', 'Capsule temporelle'], ['gratter', 'Surprise à gratter'], ['compte', 'Compte à rebours coquin'],
  ['tap', 'Tapotements codés'], ['escape', 'Escape game à deux'], ['accord', 'Accord secret « ce soir ? »'], ['quatre', 'Histoire à quatre mains'], ['q36', '36 questions + 4 min de regard'], ['son', 'Bande-son du couple'],
];
const MONTHS = ['Notre chanson', 'janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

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
const inp = (testid: string, ph: string, max = 120, type = 'text') => h('input', { type, 'data-testid': testid, placeholder: ph, ...(type === 'text' ? { maxlength: String(max) } : {}) });
const note = (t: string, tid = '') => h('p', { class: 'share__note', ...(tid ? { 'data-testid': tid } : {}) }, t);
const fr = (d: string) => new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

export function createIdees(ctx: IdeesCtx): { render: () => Promise<HTMLElement>; dispose: () => void } {
  let sec: Sec | null = null;
  let draft = '';
  let timer: ReturnType<typeof setInterval> | null = null;
  const me = ctx.edition;
  const other: Edition = me === 'madame' ? 'monsieur' : 'madame';
  const today = () => ymd(new Date(ctx.now()));
  const dispose = () => {
    if (timer) clearInterval(timer);
    timer = null;
    ctx.root.classList.remove('night');
  };
  async function update(fn: (st: IdeesState) => void | Promise<void>): Promise<void> {
    const st = await loadIdees(ctx.store);
    await fn(st);
    await saveIdees(ctx.store, st);
    ideesChanged();
    ctx.refresh();
  }
  const del = (id: string, tid = 'item-del') => btn('Supprimer', tid, () => update((st) => drop(st, id, me, ctx.now())), 'share__small');
  const key = () => ctx.store.getMeta<CryptoKey>('share-key');

  // ------------------------------------------------------------------ Notre histoire
  function histoire(st: IdeesState): HTMLElement {
    const box = h('div', { 'data-testid': 'sec-histoire' });
    const t = today();
    const since = list(st, 'event').find((e) => e.d.since);
    if (since) {
      const i = togetherInfo(since.d.date, t);
      box.append(h('p', { class: 'jeux__big', 'data-testid': 'together' }, `Ensemble depuis ${i.days} jour${i.days > 1 ? 's' : ''}`));
      if (i.today) box.append(h('p', { class: 'jeux__card', 'data-testid': 'milestone-today' }, `🎉 Aujourd’hui, c’est votre ${i.today}e jour. Un mot pour marquer le jalon ?`));
      else if (i.next) box.append(note(`Prochain jalon : le ${i.next.days}e jour, dans ${i.next.in} jour${i.next.in > 1 ? 's' : ''}.`, 'milestone-next'));
    } else box.append(note('Indiquez la date où tout a commencé pour voir le compteur et les jalons.'));
    const sd = inp('since-date', '', 10, 'date');
    box.append(h('label', {}, 'Ensemble depuis le ', sd), btn('Enregistrer la date', 'since-save', () => update((s) => {
      if (!sd.value) return;
      const prev = list(s, 'event').find((e) => e.d.since);
      put(s, 'event', { title: 'Ensemble depuis', date: sd.value, note: '', since: true }, me, ctx.now(), prev?.id);
    })));
    box.append(h('h3', {}, 'La frise'));
    const ti = inp('ev-title', 'Rencontre, premier baiser, la séance photo…', 80), da = inp('ev-date', '', 10, 'date'), no = inp('ev-note', 'Un mot (facultatif)', 300);
    box.append(ti, da, no, btn('Ajouter à la frise', 'ev-add', () => update((s) => { if (ti.value.trim() && da.value) put(s, 'event', { title: ti.value, date: da.value, note: no.value, }, me, ctx.now()); })));
    const evs = list(st, 'event').filter((e) => !e.d.since).sort((a, b) => a.d.date.localeCompare(b.d.date));
    const ul = h('ul', { class: 'share__list', 'data-testid': 'frise' });
    for (const e of evs) ul.append(h('li', { 'data-testid': 'frise-item' }, h('strong', {}, fr(e.d.date)), ` · ${e.d.title}`, e.d.note ? ` — ${e.d.note}` : '', isAnniversary(e.d.date, t) ? ' ♥ c’est l’anniversaire !' : '', ' ', del(e.id)));
    box.append(ul);
    return box;
  }

  // ------------------------------------------------------------------ Nos envies
  function envies(st: IdeesState): HTMLElement {
    const box = h('div', { 'data-testid': 'sec-envies' }, note('Une liste commune. Chacun répond en secret (oui / peut-être / non) ; une envie n’apparaît « à deux » que si vous avez tous les deux dit oui. On ne montre jamais le non de l’autre. C’est une protection d’interface, pas un coffre-fort : le vote de l’autre est stocké tel quel sur ce téléphone (non chiffré dans la base locale) et voyage dans le fichier chiffré.'));
    const tx = inp('envie-text', 'Une envie, une idée…');
    box.append(tx, btn('Ajouter', 'envie-add', () => update((s) => { if (tx.value.trim()) put(s, 'envie', { text: tx.value }, me, ctx.now()); })));
    const ul = h('ul', { class: 'share__list', 'data-testid': 'envies-list' });
    for (const e of list(st, 'envie')) {
      const s = envieState(st, e.id, me);
      const li = h('li', { 'data-testid': 'envie', 'data-both': String(s.both) }, e.d.text, s.both ? ' 💗 vous deux, oui !' : '', h('br'));
      for (const [v, label] of [['oui', 'Oui'], ['peut-etre', 'Peut-être'], ['non', 'Non']] as Array<[Vote, string]>) {
        const b = btn(label, `vote-${v}`, () => update((x) => setVote(x, e.id, v, me, ctx.now())), 'share__small');
        b.setAttribute('aria-pressed', String(s.mine === v));
        li.append(b);
      }
      li.append(del(e.id));
      ul.append(li);
    }
    box.append(ul);
    return box;
  }

  // ------------------------------------------------------------------ Capsule
  function capsule(st: IdeesState): HTMLElement {
    const box = h('div', { 'data-testid': 'sec-capsule' }, note('Un message scellé jusqu’à une date. Il reste dans le fichier chiffré ; l’ouverture dépend de l’horloge du téléphone (c’est un jeu, pas un coffre-fort).'));
    const to = h('select', { 'data-testid': 'cap-to' }, h('option', { value: other }, 'Pour l’autre'), h('option', { value: 'both' }, 'Pour nous deux'));
    const date = inp('cap-date', '', 10, 'date'), tx = inp('cap-text', 'Votre message', 1500);
    box.append(to, date, tx, btn('Sceller la capsule', 'cap-add', () => update((s) => { if (tx.value.trim() && date.value) put(s, 'capsule', { to: to.value as Edition | 'both', openOn: date.value, text: tx.value }, me, ctx.now()); })));
    for (const c of list(st, 'capsule').filter((x) => x.by === me || x.d.to === me || x.d.to === 'both')) {
      const open = capsuleOpen(c, me, today());
      box.append(h('div', { class: 'jeux__card', 'data-testid': 'capsule', 'data-open': String(open) }, open ? c.d.text : `🔒 Capsule scellée, elle s’ouvre le ${fr(c.d.openOn)}.`, ' ', del(c.id)));
    }
    return box;
  }

  // ------------------------------------------------------------------ Surprise à gratter
  function gratter(st: IdeesState): HTMLElement {
    const box = h('div', { 'data-testid': 'sec-gratter' });
    const tx = inp('scr-text', 'Votre surprise pour l’autre', 300);
    box.append(tx, btn('Préparer la surprise', 'scr-add', () => update((s) => { if (tx.value.trim()) put(s, 'scratch', { to: other, text: tx.value }, me, ctx.now()); })));
    for (const c of list(st, 'scratch')) {
      if (c.by === me) { box.append(h('div', { class: 'jeux__card', 'data-testid': 'scr-mine' }, `Préparée : ${c.d.text} `, del(c.id))); continue; }
      const done = st.scratched.includes(c.id);
      const card = h('div', { class: 'jeux__card', 'data-testid': 'scr-card', 'data-revealed': String(done), style: 'position:relative' }, c.d.text);
      if (!done) {
        const cv = h('canvas', { width: '300', height: '90', 'data-testid': 'scr-canvas', 'aria-label': 'Grattez avec le doigt', style: 'position:absolute;inset:0;width:100%;height:100%;touch-action:none;border-radius:4px' });
        const g = cv.getContext('2d')!;
        g.fillStyle = '#c9a46a';
        g.fillRect(0, 0, 300, 90);
        g.fillStyle = '#0e0709';
        g.font = '16px serif';
        g.fillText('Grattez ♥', 110, 50);
        let cleared = 0, lastCheck = 0;
        const finish = () => void update((s) => { if (!s.scratched.includes(c.id)) s.scratched.push(c.id); });
        cv.addEventListener('pointermove', (ev) => {
          if (!(ev.buttons & 1) && ev.pointerType === 'mouse') return;
          const r = cv.getBoundingClientRect();
          g.globalCompositeOperation = 'destination-out';
          g.beginPath();
          g.arc(((ev.clientX - r.left) / r.width) * 300, ((ev.clientY - r.top) / r.height) * 90, 16, 0, 7);
          g.fill();
          cleared++;
          if (cleared - lastCheck > 8) {
            lastCheck = cleared;
            const d = g.getImageData(0, 0, 300, 90).data;
            let t = 0;
            for (let i = 3; i < d.length; i += 64) if (d[i] === 0) t++;
            if (t / (d.length / 64) > 0.4) finish();
          }
        });
        card.append(cv);
        box.append(card, btn('Tout révéler', 'scr-reveal', finish, 'share__small'));
      } else box.append(card);
    }
    return box;
  }

  // ------------------------------------------------------------------ Compte à rebours
  function compte(st: IdeesState): HTMLElement {
    const box = h('div', { 'data-testid': 'sec-compte' }, note('Des cases à ouvrir une par jour avant une date. Tout est envoyé d’avance dans un fichier chiffré ; l’ouverture suit la date du téléphone (un jeu, pas un coffre).'));
    const ti = inp('cr-title', 'Titre (public : « Surprise »)', 80), end = inp('cr-end', '', 10, 'date');
    const ta = h('textarea', { 'data-testid': 'cr-cases', rows: '5', placeholder: 'Une case par ligne', maxlength: '6000' });
    ta.value = draft;
    const mod = h('select', { 'data-testid': 'cr-model' }, h('option', { value: '' }, 'Modèle prêt à l’emploi…'), ...MODELES.map((m) => h('option', { value: m.id }, m.titre)));
    mod.addEventListener('change', () => { const m = MODELES.find((x) => x.id === mod.value); if (m) ta.value = m.cases.join('\n'); });
    ta.addEventListener('input', () => { draft = ta.value; });
    box.append(ti, end, mod, ta, btn('Préparer pour l’autre', 'cr-add', () => update((s) => {
      const cases = ta.value.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 31);
      if (cases.length && end.value) { put(s, 'countdown', { to: other, title: ti.value, end: end.value, cases }, me, ctx.now()); draft = ''; }
    })));
    for (const c of list(st, 'countdown')) {
      if (c.by === me) { box.append(h('div', { class: 'jeux__card', 'data-testid': 'cr-mine' }, `Préparé : ${c.d.cases.length} cases jusqu’au ${fr(c.d.end)}. `, del(c.id))); continue; }
      const n = openCases(c.d, today());
      const card = h('div', { class: 'jeux__card', 'data-testid': 'cr-card', 'data-open': String(n) }, h('strong', {}, c.d.title || 'Compte à rebours'));
      c.d.cases.forEach((t, i) => card.append(h('p', { 'data-testid': 'cr-case', 'data-state': i < n ? 'ouverte' : 'future' }, i < n ? `${i + 1}. ${t}` : `${i + 1}. 🔒`)));
      box.append(card);
    }
    return box;
  }

  // ------------------------------------------------------------------ Tapotements
  let code = '';
  function tap(st: IdeesState): HTMLElement {
    const box = h('div', { 'data-testid': 'sec-tap' }, note('Composez un motif (court, long, pause) : l’autre le sentira vibrer, au rythme du cœur, quand il le touchera. Une vibration n’est pas un son.'));
    const view = h('p', { class: 'jeux__big', 'data-testid': 'tap-code' }, code ? [...code].map((c) => (c === 'c' ? '·' : c === 'l' ? '—' : ' ')).join(' ') : '…');
    const add = (c: string, label: string) => btn(label, `tap-${c}`, () => { code = (code + c).slice(0, 12); ctx.refresh(); }, 'share__small');
    const lab = inp('tap-label', 'Sens du motif (« je t’aime »)', 60);
    box.append(view, add('c', 'Court'), add('l', 'Long'), add('p', 'Pause'), btn('Effacer', 'tap-clear', () => { code = ''; ctx.refresh(); }, 'share__small'),
      btn('Essayer', 'tap-try', () => void navigator.vibrate?.(toPattern(code)), 'share__small'),
      btn('Préparer pour l’autre', 'tap-add', () => update((s) => { if (code.replace(/p/g, '')) { put(s, 'tap', { to: other, label: lab.value, pattern: toPattern(code) }, me, ctx.now()); code = ''; } })), lab);
    for (const t of list(st, 'tap')) {
      if (t.by === me) { box.append(h('p', { 'data-testid': 'tap-mine' }, `Motif envoyé « ${t.d.label} » `, del(t.id))); continue; }
      box.append(h('div', { class: 'jeux__card', 'data-testid': 'tap-card' }, h('div', { class: 'jeux__heart', 'aria-hidden': 'true' }, '♥'), `Un motif de ${other === 'monsieur' ? 'monsieur' : 'madame'} vous attend : « ${t.d.label || '…'} » `,
        btn('Le sentir', 'tap-feel', () => { navigator.vibrate?.(t.d.pattern); void update((s) => { if (!s.played.includes(t.id)) s.played.push(t.id); }); }, 'share__small')));
    }
    return box;
  }

  // ------------------------------------------------------------------ Escape game
  function escape(st: IdeesState): HTMLElement {
    const box = h('div', { 'data-testid': 'sec-escape' }, note('Composez une énigme : la récompense est scellée par la réponse, elle ne se lit qu’en la trouvant.'));
    const r = inp('esc-riddle', 'L’énigme', 300), a = inp('esc-answer', 'La réponse', 60), w = inp('esc-reward', 'La récompense (mot, bon, lieu de RDV…)', 300);
    box.append(r, a, w, btn('Envoyer l’énigme', 'esc-add', async () => {
      if (!r.value.trim() || !a.value.trim() || !w.value.trim()) return;
      const d = await makeEscape(r.value, a.value, w.value, other);
      await update((s) => void put(s, 'escape', d, me, ctx.now()));
    }));
    for (const e of list(st, 'escape')) {
      if (e.by === me) { box.append(h('div', { class: 'jeux__card', 'data-testid': 'esc-mine' }, `Énigme préparée : ${e.d.riddle} `, del(e.id))); continue; }
      const card = h('div', { class: 'jeux__card', 'data-testid': 'esc-card' }, h('p', {}, e.d.riddle));
      const guess = inp('esc-guess', 'Votre réponse', 60);
      const out = h('p', { 'data-testid': 'esc-out', role: 'status' });
      card.append(guess, btn('Ouvrir le cadenas', 'esc-try', async () => {
        const m = await tryEscape(e.d, guess.value);
        if (m === null) out.textContent = 'Ce n’est pas ça… réessayez.';
        else { out.textContent = `🔓 ${m}`; await update((s) => { if (!s.solved.includes(e.id)) s.solved.push(e.id); }); }
      }), out);
      box.append(card);
    }
    return box;
  }

  // ------------------------------------------------------------------ Accord secret
  function accord(st: IdeesState): HTMLElement {
    const box = h('div', { 'data-testid': 'sec-accord' }, note('Dites en secret que vous avez envie d’un moment à deux. Rien ne s’affiche chez l’autre, et rien ne vous est montré, tant que vous n’avez pas tous les deux choisi la même fenêtre. Personne n’est refusé. Le croisement n’apparaît qu’après l’échange des deux fichiers.'));
    const t = today();
    const mine = st.items[`accord-${me}`];
    const win = mine && !mine.deleted ? (mine.d as { window: string }).window : null;
    box.append(h('p', { 'data-testid': 'accord-mine' }, win ? `Votre envie est enregistrée en secret pour ${win.endsWith('|soir') ? 'ce soir' : 'ce week-end'} (${fr(win.slice(0, 10))}).` : 'Pas d’envie enregistrée.'));
    for (const [part, label] of [['soir', 'Ce soir'], ['we', 'Ce week-end']] as const) box.append(btn(`Oui, en secret : ${label}`, `accord-${part}`, () => update((s) => void put(s, 'accord', { window: windowKey(t, part) }, me, ctx.now(), `accord-${me}`))));
    if (win) box.append(btn('Retirer', 'accord-clear', () => update((s) => drop(s, `accord-${me}`, me, ctx.now())), 'share__small'));
    const m = accordMatch(st, me);
    if (m) box.append(h('div', { class: 'jeux__card', 'data-testid': 'accord-match' }, h('div', { class: 'jeux__heart', 'aria-hidden': 'true' }, '♥'), `Vous avez tous les deux envie du même moment : ${m.endsWith('|soir') ? 'ce soir' : 'ce week-end'} (${fr(m.slice(0, 10))}) 💗`));
    return box;
  }

  // ------------------------------------------------------------------ Histoire à quatre mains (un seul téléphone)
  let veil = false;
  function quatre(st: IdeesState): HTMLElement {
    const box = h('div', { 'data-testid': 'sec-quatre' }, note('Une histoire écrite à deux, une phrase à la fois, sur UN SEUL téléphone passé de main en main : chacun ne voit que la dernière phrase de l’autre. Un écran cache s’intercale entre deux tours.'));
    const s = st.story;
    if (!s) {
      box.append(btn('Commencer avec un décor au hasard', 'story-start', () => update((x) => { x.story = { decor: DECORS[Math.floor(Math.random() * DECORS.length)].texte, sentences: [], done: false }; veil = false; })));
      return box;
    }
    if (s.done) {
      box.append(h('div', { class: 'jeux__card jeux__letter', 'data-testid': 'story-full' }, [s.decor, ...s.sentences].join(' ')), btn('Nouvelle histoire', 'story-new', () => update((x) => { x.story = null; })));
      return box;
    }
    if (veil) {
      box.append(h('p', { class: 'jeux__big', 'data-testid': 'story-veil' }, '🙈 Passez le téléphone'), btn('Je suis prêt(e)', 'story-ready', () => { veil = false; ctx.refresh(); }));
      return box;
    }
    const last = s.sentences.at(-1);
    box.append(h('p', { class: 'jeux__card', 'data-testid': 'story-last' }, last ?? s.decor));
    const ta = inp('story-text', 'Votre phrase', 300);
    box.append(ta, btn('Valider et passer', 'story-add', () => update((x) => { if (ta.value.trim() && x.story) { x.story.sentences.push(ta.value.trim()); veil = true; } })), btn('Terminer l’histoire', 'story-end', () => update((x) => { if (x.story) x.story.done = true; }), 'share__small'));
    return box;
  }

  // ------------------------------------------------------------------ 36 questions
  function q36(st: IdeesState): HTMLElement {
    const box = h('div', { 'data-testid': 'sec-q36' }, note('Un rituel guidé, sur un seul téléphone : posez-vous les questions à tour de rôle, puis 4 minutes à vous regarder dans les yeux.'));
    const i = Math.min(st.qDone, 35);
    const q = QUESTIONS_36[i];
    box.append(h('p', {}, `Série ${q.serie} · question ${i + 1} sur 36`), h('p', { class: 'jeux__card', 'data-testid': 'q36-card' }, q.texte),
      btn(i < 35 ? 'Question suivante' : 'Recommencer', 'q36-next', () => update((s) => { s.qDone = i < 35 ? i + 1 : 0; })));
    const clock = h('p', { class: 'jeux__big', 'data-testid': 'gaze-clock' }, '4:00');
    box.append(h('h3', {}, '4 minutes de regard'), clock, h('div', { class: 'jeux__heart', 'aria-hidden': 'true' }, '♥'), btn('Commencer', 'gaze-start', () => {
      dispose();
      ctx.root.classList.add('night');
      const end = ctx.now() + 240_000;
      const tick = () => {
        const left = Math.max(0, Math.ceil((end - ctx.now()) / 1000));
        clock.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
        if (left === 0) { dispose(); navigator.vibrate?.([200, 100, 200]); }
      };
      tick();
      timer = setInterval(tick, 500);
    }), btn('Arrêter', 'gaze-stop', () => { dispose(); clock.textContent = '4:00'; }, 'share__small'));
    return box;
  }

  // ------------------------------------------------------------------ Bande-son
  function son(st: IdeesState): HTMLElement {
    const box = h('div', { 'data-testid': 'sec-son' }, note('Une chanson par mois, dédicacée. L’app ne lit rien et ne se connecte à rien : un lien (https) ne s’ouvre que si vous le touchez, c’est alors l’appli de musique qui se connecte, pas la nôtre.'));
    const mo = h('select', { 'data-testid': 'son-month' }, ...MONTHS.map((m, i) => h('option', { value: String(i) }, m)));
    const ti = inp('son-title', 'Titre', 100), ar = inp('son-artist', 'Artiste', 100), lk = inp('son-link', 'Lien https (facultatif)', 300);
    const err = h('p', { class: 'share__err', role: 'alert', 'data-testid': 'son-err' });
    box.append(mo, ti, ar, lk, err, btn('Enregistrer', 'son-add', () => {
      try {
        const link = safeLink(lk.value.trim());
        if (!ti.value.trim()) return;
        return update((s) => void put(s, 'song', { month: Number(mo.value), title: ti.value, artist: ar.value, link }, me, ctx.now(), `song-${mo.value}`));
      } catch { err.textContent = 'Le lien doit commencer par https://.'; }
    }));
    const ul = h('ul', { class: 'share__list', 'data-testid': 'son-list' });
    for (const s of list(st, 'song').sort((a, b) => a.d.month - b.d.month)) {
      const li = h('li', { 'data-testid': 'son-item' }, `${MONTHS[s.d.month]} : ${s.d.title}${s.d.artist ? ` — ${s.d.artist}` : ''} `);
      if (s.d.link) li.append(h('a', { href: s.d.link, target: '_blank', rel: 'noopener noreferrer', 'data-testid': 'son-open' }, 'Ouvrir dans l’appli de musique'), ' ');
      li.append(del(s.id));
      ul.append(li);
    }
    box.append(ul);
    return box;
  }

  const VIEWS: Record<Sec, (st: IdeesState) => HTMLElement> = { histoire, envies, capsule, gratter, compte, tap, escape, accord, quatre, q36, son };

  async function render(): Promise<HTMLElement> {
    const root = h('section', { 'data-testid': 'idees' });
    const st = await loadIdees(ctx.store);
    if (sec === null) {
      root.append(note('Des idées à deux. Tout est local ; ce qui voyage passe par un fichier chiffré (comme l’album).'), h('div', { 'data-testid': 'idees-menu' }, ...SECS.map(([id, label]) => btn(label, `idee-open-${id}`, () => { sec = id; ctx.refresh(); }))));
    } else {
      root.append(btn('← Retour aux idées', 'idee-back', () => { dispose(); sec = null; ctx.refresh(); }, 'share__small'), h('h3', {}, SECS.find((s) => s[0] === sec)![1]), VIEWS[sec](st));
    }
    const k = await key();
    const input = h('input', { type: 'file', accept: '.bin,application/octet-stream', class: 'import__input', 'data-testid': 'idees-receive-input' });
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      input.value = '';
      const kk = await key();
      if (!f || !kk) return;
      ctx.say('working', 'Ouverture du fichier…');
      try {
        const { receiveFile, receiveErrorMessage } = await import('../share/channel.ts');
        try { ctx.say('done', await (await receiveFile(f, { store: ctx.store, base: kk, edition: me })).commit()); } catch (e) { ctx.say('refused', receiveErrorMessage(e)); }
      } catch { ctx.say('refused', 'Le fichier n’a pas pu être ouvert.'); }
    });
    root.append(h('hr', {}));
    if (!k) root.append(h('p', { class: 'share__err', 'data-testid': 'idees-nokey' }, 'Choisissez d’abord la phrase secrète du couple (⋯ → Album et messages) pour envoyer ou recevoir.'));
    else root.append(btn('Envoyer mes idées (fichier chiffré)', 'idees-send', async () => {
      try {
        ctx.ready(asFile(await buildIdeesFile(await loadIdees(ctx.store), me, k, ctx.now()), await nextShareName(ctx.store)));
        ctx.say('ready');
      } catch (e) { ctx.say('refused', (e as Error).message); }
    }), btn('Ouvrir le fichier de l’autre', 'idees-receive-btn', () => input.click()), input);
    return root;
  }
  return { render, dispose };
}
