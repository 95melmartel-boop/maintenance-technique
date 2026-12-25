import { buildMonthGrid, monthName, type MonthGrid } from '../calendar/index.ts';
import type { MediaStore } from '../media/db.ts';
import { UrlScope } from '../media/urls.ts';
import { buildReel, Preloader } from './reel.ts';
import type { EditionData } from './edition.ts';
import { importButton } from './importer.ts';
import { refusalMessage } from '../media/import.ts';
import { BlurService, nextMonth, prevMonth } from '../blur/service.ts';
import { BlurCache } from './blurcache.ts';
import { coverLine } from '../couple/logic.ts';
import { onVerticalSwipe } from './gestures.ts';
import { playReveal, type Reveal, type RevealKind } from './reveal.ts';
import { showHelp } from './aide.ts';

/** Écran courant : 0 = couverture, 1..12 = mois. */
type Screen = number;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const c of children) e.append(c);
  return e;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function parseHash(): Screen {
  const m = /^#\/(\d{1,2})$/.exec(location.hash);
  if (!m) return 0;
  const n = Number(m[1]);
  return n >= 1 && n <= 12 ? n : 0;
}

function hashFor(s: Screen): string {
  return s === 0 ? '#/' : `#/${String(s).padStart(2, '0')}`;
}

function gridView(g: MonthGrid): HTMLElement {
  const table = el('table', { class: 'grid', role: 'grid', 'aria-label': `${cap(g.monthName)} ${g.year}` });
  const head = el('tr');
  g.weekdayLabels.forEach((l, i) =>
    head.append(el('th', { scope: 'col', class: i >= 5 ? 'we' : '' }, l.replace('.', ''))),
  );
  table.append(el('thead', {}, head));
  const body = el('tbody');
  for (const w of g.weeks) {
    const tr = el('tr');
    for (const d of w.days) {
      const cls = ['d', d.inMonth ? '' : 'out', d.isWeekend ? 'we' : '', d.holiday ? 'hol' : ''].filter(Boolean).join(' ');
      const td = el('td', { class: cls, 'data-date': d.iso }, String(d.day));
      if (d.holiday) {
        td.setAttribute('title', d.holiday);
        td.setAttribute('aria-label', `${d.day}, ${d.holiday}`);
      }
      tr.append(td);
    }
    body.append(tr);
  }
  table.append(body);
  return table;
}

/** Rapport largeur/hauteur de la zone média (2/3 de l'écran) : cadrage commun du flou et de la photo nette. */
export function mediaAspect(root: HTMLElement): number {
  const bar = document.querySelector<HTMLElement>('.storage');
  const h = innerHeight - (bar?.offsetHeight ?? 0);
  return root.clientWidth / ((h * 2) / 3);
}

function holidayLegend(g: MonthGrid): HTMLElement | null {
  const hols = g.weeks.flatMap((w) => w.days).filter((d) => d.inMonth && d.holiday);
  if (hols.length === 0) return null;
  return el('p', { class: 'legend' }, hols.map((d) => `${d.day} : ${d.holiday}`).join(' · '));
}

export interface AppContext {
  store: MediaStore;
  blur: BlurService;
  /** Rafraîchit l'affichage permanent de l'espace utilisé. */
  refreshStorage: () => void;
  /** Rejoue l'ouverture (petit cœur de la couverture). */
  replayOpening: () => void;
  /** Ouvre « Notre coin » (le coin du couple). */
  openCouple: () => void;
}

export interface AppHandle {
  /** Résolu quand le premier écran (couverture) est posé et entièrement décodé. */
  ready: Promise<void>;
  /** La couverture se dévoile (fin de l'ouverture). */
  revealCover: (ms: number) => void;
}

interface Built {
  month: number;
  el: HTMLElement;
  scope: UrlScope;
  afterAttach: () => void;
  startPlayback: () => void;
  stop: () => void;
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function mountApp(root: HTMLElement, data: EditionData, ctx: AppContext): AppHandle {
  const t = data.theme;
  const rs = document.documentElement.style;
  rs.setProperty('--bg', t.background);
  rs.setProperty('--surface', t.surface);
  rs.setProperty('--text', t.text);
  rs.setProperty('--accent', t.accent);
  rs.setProperty('--holiday', t.holiday);
  document.title = data.appName;

  const pre = new Preloader();
  const blurs = new BlurCache(ctx.blur);
  const editionLabel = data.edition === 'madame' ? 'Édition Madame' : 'Édition Monsieur';
  let flash: string | null = null;
  let focusId: string | null = null;

  const stage = el('div', { class: 'stage', 'data-testid': 'stage' });
  const navEl = el('nav', { class: 'nav', 'aria-label': 'Navigation entre les mois' });
  root.replaceChildren(stage, navEl);

  // --- navigation : le hash est la source de vérité ---
  const hashTarget = (s: Screen) => {
    location.hash = hashFor(s);
  };
  /** Mois suivant/précédent (en boucle : décembre → janvier) ; depuis la couverture : janvier / décembre. */
  const stepFrom = (s: Screen, dir: 1 | -1): Screen => (s === 0 ? (dir > 0 ? 1 : 12) : dir > 0 ? nextMonth(s) : prevMonth(s));
  const step = (dir: 1 | -1) => hashTarget(stepFrom(parseHash(), dir));

  function updateNav(s: Screen) {
    const prev = el('button', { class: 'nav__btn', type: 'button', 'aria-label': 'Précédent', 'data-testid': 'nav-prev' }, '‹');
    const next = el('button', { class: 'nav__btn', type: 'button', 'aria-label': 'Suivant', 'data-testid': 'nav-next' }, '›');
    const home = el('button', { class: 'nav__home', type: 'button', 'data-testid': 'nav-home' }, s === 0 ? `${data.year}` : 'Couverture');
    prev.addEventListener('click', () => step(-1));
    next.addEventListener('click', () => step(1));
    home.addEventListener('click', () => hashTarget(0));
    navEl.replaceChildren(prev, home, next);
  }

  function buildCover(): Built {
    const list = el('ol', { class: 'cover__months' });
    for (let m = 1; m <= 12; m++) {
      const b = el('button', { type: 'button' }, cap(monthName(m)));
      b.addEventListener('click', () => hashTarget(m));
      list.append(el('li', {}, b));
    }
    const heart = el('button', { class: 'cover__heart', type: 'button', 'aria-label': 'Rejouer l’ouverture', 'data-testid': 'replay-opening' }, '♥');
    heart.addEventListener('click', () => ctx.replayOpening());
    const corner = el('button', { class: 'cover__corner', type: 'button', 'data-testid': 'open-couple', 'aria-label': 'Notre coin' }, '♡ Notre coin');
    corner.addEventListener('click', () => ctx.openCouple());
    const help = el('button', { class: 'cover__help', type: 'button', 'aria-label': 'Comment ça marche ?', 'data-testid': 'help-cover' }, '?');
    help.addEventListener('click', () => showHelp('couverture'));
    // Compte à rebours du prochain rendez-vous : TITRE PUBLIC seulement (jamais le titre secret, le lieu ni la catégorie).
    const count = el('p', { class: 'cover__count', 'data-testid': 'cover-countdown', hidden: '' });
    const paint = async () => {
      const line = coverLine(await ctx.store.listCouple(), Date.now());
      count.hidden = !line;
      count.textContent = line ? `Prochain rendez-vous · ${line}` : '';
    };
    void paint();
    const tick = setInterval(() => void paint(), 30_000);
    document.addEventListener('cb-couple-changed', paint);
    const logo = el('img', { class: 'cover__logo', src: './icons/logo-192.png', alt: '', width: '84', height: '84' });
    const main = el(
      'main',
      { class: 'screen cover', 'data-testid': 'cover' },
      el('div', { class: 'cover__title' },
        logo,
        el('p', { class: 'cover__edition' }, editionLabel),
        el('h1', {}, data.appName),
        el('p', { class: 'cover__year' }, String(data.year)),
        el('div', { class: 'cover__actions' }, corner, heart),
        count,
      ),
      list,
      help,
    );
    return { month: 0, el: main, scope: new UrlScope(), afterAttach: () => {}, startPlayback: () => {}, stop: () => { clearInterval(tick); document.removeEventListener('cb-couple-changed', paint); } };
  }

  async function buildMonth(m: number): Promise<Built> {
    const scope = new UrlScope();
    const g = buildMonthGrid(data.year, m);
    const title = `${cap(g.monthName)} ${g.year}`;
    const legend = holidayLegend(g);
    const helpBtn = el('button', { class: 'month__help', type: 'button', 'aria-label': 'Comment ça marche ?', 'data-testid': 'help-month' }, '?');
    helpBtn.addEventListener('click', () => showHelp('mois'));
    const page = el('div', { class: 'lower__page' }, el('h2', { class: 'lower__title' }, title), gridView(g), helpBtn);
    if (legend) page.append(legend);
    const lower = el('section', { class: 'lower' }, el('div', { class: 'lower__shadow' }), page);
    const records = await ctx.store.listMonth(m);
    const msg = flash;
    flash = null;
    const focus = focusId;
    focusId = null;
    const refresh = () => void show(parseHash(), { force: true });
    const act = async (fn: () => Promise<unknown>, id: string | null, message?: string) => {
      try {
        await fn();
        focusId = id;
        if (message) flash = message;
        ctx.refreshStorage();
      } catch (e) {
        flash = refusalMessage(e);
      }
      refresh();
    };
    // Tout est décodé AVANT de poser l'écran : roulette (photos, posters) et fond flouté du mois suivant.
    const [reel, blur] = await Promise.all([
      buildReel(records, title, scope, pre, focus, {
        onCover: (id) => void act(() => ctx.store.setCover(id), id),
        onMove: (id, d) => void act(() => ctx.store.move(id, d), id),
        onRemove: (id) => void act(() => ctx.store.remove(id), null, 'Média retiré.'),
      }),
      blurs.get(nextMonth(m)),
    ]);
    reel.zone.append(
      importButton({
        store: ctx.store,
        month: m,
        records,
        urls: scope,
        currentIndex: reel.current,
        flash: msg,
        onDone: (done, id) => {
          flash = done;
          focusId = id;
          ctx.refreshStorage();
          refresh();
        },
      }),
    );
    const screen = el('main', { class: 'screen month', 'data-month': String(m) });
    if (blur) {
      const img = el('img', { class: 'bg__img', alt: '', src: blur.url, 'data-testid': 'bg-blur' });
      img.decoding = 'sync';
      await img.decode().catch(() => undefined);
      screen.append(el('div', { class: 'bg', 'aria-hidden': 'true' }, img));
    }
    screen.append(reel.zone, lower);
    return { month: m, el: screen, scope, afterAttach: reel.afterAttach, startPlayback: reel.startPlayback, stop: reel.stop };
  }

  const build = (s: Screen) => (s === 0 ? Promise.resolve(buildCover()) : buildMonth(s));

  async function prefetch(s: Screen) {
    const around = s === 0 ? [12, 1] : [prevMonth(s), nextMonth(s)];
    const covers = new Set(s === 0 ? around : [prevMonth(s), s, nextMonth(s)]);
    pre.retain(covers);
    blurs.retainAround(s === 0 ? 12 : s);
    document.documentElement.dataset.preloaded = '';
    for (const mo of around) {
      const recs = await ctx.store.listMonth(mo);
      const c = recs.find((r) => r.cover) ?? recs[0];
      const e = c ? pre.cover(c, '') : null;
      if (e) await e.img;
      await blurs.get(nextMonth(mo)); // fond flou de l'écran voisin
    }
    document.documentElement.dataset.preloaded = pre.months().join(',');
  }

  // --- affichage / dévoilement ---
  let current: Built | null = null;
  let active: { reveal: Reveal; done: Promise<void> } | null = null;
  let seq = 0;

  function discard(b: Built) {
    b.stop();
    b.scope.revokeAll();
    b.el.remove();
  }

  function kindFor(from: Screen, to: Screen): { kind: RevealKind; reverse: boolean } {
    if (reducedMotion()) return { kind: 'fade', reverse: false };
    if (from === 0 && to !== 0) return { kind: 'cover', reverse: false }; // la couverture (dessus) se soulève
    if (to === 0 && from !== 0) return { kind: 'cover', reverse: true }; // elle retombe
    if (nextMonth(from) === to) return { kind: 'month', reverse: false };
    if (prevMonth(from) === to) return { kind: 'month', reverse: true };
    return { kind: 'fade', reverse: false };
  }

  function commit(built: Built) {
    const old = current;
    current = built;
    if (old && old !== built) discard(old);
    updateNav(built.month);
    stage.dataset.month = String(built.month);
    stage.dataset.state = 'idle';
    built.startPlayback();
    void prefetch(built.month);
  }

  async function show(target: Screen, opts: { force?: boolean } = {}) {
    const my = ++seq;
    if (active) {
      // Un geste pendant l'animation : on la termine proprement (état final), puis on enchaîne.
      active.reveal.finish();
      await active.done;
    }
    if (my !== seq) return;
    const from = current;
    if (from && from.month === target && !opts.force) return;
    const built = await build(target);
    if (my !== seq) {
      built.stop();
      built.scope.revokeAll();
      return;
    }
    if (!from || from.month === target) {
      // Premier écran, ou redessin sur place (import, couverture, ordre) : pas d'animation.
      stage.append(built.el);
      built.afterAttach();
      commit(built);
      return;
    }
    const { kind, reverse } = kindFor(from.month, target);
    const top = kind === 'fade' || reverse ? built.el : from.el;
    const bottom = top === built.el ? from.el : built.el;
    if (top === built.el) stage.append(built.el);
    else stage.insertBefore(built.el, from.el);
    built.afterAttach();
    stage.dataset.state = 'revealing';
    const reveal = playReveal({ kind, top, bottom, reverse: kind === 'month' || kind === 'cover' ? reverse : false });
    let resolveDone!: () => void;
    const done = new Promise<void>((r) => (resolveDone = r));
    active = { reveal, done };
    void reveal.finished.then(() => {
      if (active?.reveal !== reveal) return;
      active = null;
      reveal.cleanup(); // l'écran conservé retrouve son état de repos (identique à l'état final)
      commit(built); // retire l'ancien écran dans la même tâche : aucune image intermédiaire
      navigator.vibrate?.(10); // retour haptique léger, comme la roulette
      resolveDone();
    });
  }

  window.addEventListener('hashchange', () => void show(parseHash()));
  window.addEventListener('keydown', (e) => {
    if (document.documentElement.dataset.opening === 'playing') return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown') step(1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') step(-1);
    else if (e.key === 'Home') hashTarget(0);
  });
  stage.addEventListener('dragstart', (e) => e.preventDefault());
  onVerticalSwipe(stage, (d) => {
    if (document.documentElement.dataset.opening === 'playing') return;
    step(d);
  });
  let wheelAt = 0;
  stage.addEventListener(
    'wheel',
    (e) => {
      if (Math.abs(e.deltaY) < 30 || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
      if (e.timeStamp - wheelAt < 450) return;
      wheelAt = e.timeStamp;
      step(e.deltaY > 0 ? 1 : -1);
    },
    { passive: true },
  );

  const ready = show(parseHash());
  return {
    ready,
    revealCover: (ms) => {
      current?.el.animate([{ transform: 'scale(1.04)' }, { transform: 'scale(1)' }], { duration: Math.max(ms, 1), easing: 'cubic-bezier(.22,.61,.36,1)' });
    },
  };
}
