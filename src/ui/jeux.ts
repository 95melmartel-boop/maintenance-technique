/**
 * Notre coin > Jeux (tranche 8). Tout est local (IndexedDB, contenus embarqués), zéro réseau.
 * Un seul appareil passé de main en main. Niveau de piment : le plus bas des deux. « Passer » est toujours possible, sans justification.
 * Aucun champ de consentement par carte ; l'extérieur ne contient rien de sexuel ni de dénudé (contrôlé au build).
 */
import type { MediaStore } from '../media/db.ts';
import type { Edition } from '../manifest/schema.ts';
import type { CoupleRepo } from '../couple/repo.ts';
import { create, emptyRdv, newId } from '../couple/model.ts';
import { deck, qoaCards, type AmbCard } from '../jeux/content.ts';
import {
  addDays, ambianceAvailable, ambianceLabel, AMBIANCE_LIST, caseState, cardOfDay, cashBon, dayOf, daysBetween, drawNext, effectiveLevel, eligible, firstOfMonth, GAGES, isExpired,
  LEVELS, offerBon, other, ownLevel, capLevel, slNext, slPrev, SL_STEPS, pick, playerLabel, PLAYERS, qoaDone, qoaGageDone, qoaPass, remaining, soirAnswer, soirRevealed, soirVisible, startQoa, validYmd, ymd,
  type Player, type QoaGame,
} from '../jeux/engine.ts';
import type { Ambiance, Card, Level, Piment } from '../jeux/schema.ts';
import { loadState, saveState, type JeuxState } from '../jeux/state.ts';
import { emptyGouts, isSpecialDay, pickerFor, recordPass, type GoutsState } from '../gouts/engine.ts';
import { buildGoutsFile, loadGouts, saveGouts } from '../gouts/store.ts';
import { keyOf } from '../gouts/engine.ts';
import { asFile, nextShareName, receiveErrorMessage, receiveFile } from '../share/channel.ts';
import { loadIdees } from '../idees/store.ts';
import { list as ideeList } from '../idees/model.ts';
import { retainedPanel, voteBar, type GoutsHost } from './gouts.ts';
import { JOUETS_CONFIRM, JOUETS_RULES, LA_CONFIRM, SL_CONFIRM, SL_RULES } from './consent.ts';
import { TOYS, TOY_CARDS, toyById } from '../jouets/content.ts';
import { commonToys, diceToys, safetyLines, toyCards } from '../jouets/engine.ts';
import { FAMILLES, FAMILLE_LABEL, type Toy, type ToyCard } from '../jouets/schema.ts';
import { sanitizeToyIds } from '../jouets/engine.ts';
import { dieuOf, phraseOf } from '../dieux/content.ts';
import type { GameId } from '../dieux/schema.ts';
import { emblem, flipIn, godBanner, scene, sceneForAmbiance, type Scene } from './anim.ts';

export interface JeuxCtx {
  store: MediaStore;
  edition: Edition;
  repo: CoupleRepo;
  now: () => number;
  /** Panneau « Notre coin » (le mode nuit des jeux au lit l'assombrit). */
  root: HTMLElement;
  /** Redessine l'onglet Jeux (menu ↔ jeu). */
  refresh: () => void;
  /** Message d'état et fichier prêt du panneau « Notre coin » (envoi des goûts par le canal chiffré). */
  say?: (state: string, ...nodes: Array<Node | string>) => void;
  ready?: (f: File) => void;
  /** Ouvre l'onglet Réglages (niveau de piment, options sensibles). */
  openSettings?: () => void;
}

const MENU: Array<{ title: string; games: Array<{ id: GameId; label: string }> }> = [
  { title: 'Le jeu phare', games: [{ id: 'qoa', label: 'Question ou action' }, { id: 'sl', label: 'Sans limite (niveau 4)' }] },
  {
    title: 'Jeux de la famille',
    games: [
      { id: 'jamais', label: 'Je n’ai jamais…' }, { id: 'preferes', label: 'Tu préfères…' }, { id: 'qui-de-nous', label: 'Qui de nous deux ?' }, { id: 'quiz', label: 'Est-ce que tu me connais ?' },
      { id: 'sellette', label: 'Sellette (60 s)' }, { id: 'cinq-secondes', label: '5 secondes' }, { id: 'vingt-questions', label: '20 questions' }, { id: 'roles', label: 'Jeu de rôle' },
    ],
  },
  { title: 'Où jouer', games: [{ id: 'lit', label: 'Jeux au lit' }, { id: 'exterieur', label: 'Jeux en extérieur' }] },
  { title: 'Hasard et idées', games: [{ id: 'des', label: 'Dés coquins' }, { id: 'jouets', label: 'Notre boîte à jouets' }, { id: 'roue', label: 'Roue des sorties' }, { id: 'jour', label: 'Carte du jour' }, { id: 'soir', label: 'Question du soir' }] },
  { title: 'Attentions', games: [{ id: 'bons', label: 'Bons d’amour' }, { id: 'lettres', label: 'Ouvre quand…' }, { id: 'signaux', label: 'Signaux' }, { id: 'avent', label: 'Avent coquin' }, { id: 'defi', label: 'Défi 30 jours' }] },
  { title: 'Vos goûts', games: [{ id: 'gouts', label: 'Ce que l’app a retenu' }] },
];
const TITLES = Object.fromEntries(MENU.flatMap((m) => m.games.map((g) => [g.id, g.label]))) as Record<GameId, string>;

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
const vibrate = (ms: number | number[] = 25) => {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* sans effet */
  }
};
const EMPTY_MSG = 'Plus rien à tirer ici pour vous deux. Choisissez une autre ambiance.';
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmtDate = (s: string) => new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });

export function createJeux(ctx: JeuxCtx): { render: () => Promise<HTMLElement>; dispose: () => void; settings: () => Promise<HTMLElement> } {
  let st: JeuxState | null = null;
  let gouts: GoutsState = emptyGouts();
  /** Date et favoris : « Saint-Valentin » ou anniversaire d'un événement de Notre histoire (chargés au rendu). */
  let eventDates: string[] = [];
  let current: GameId | null = null;
  const timers: Array<ReturnType<typeof setInterval>> = [];
  const today = () => ymd(new Date(ctx.now()));
  /** Niveau 4 réel : le plus bas des deux niveaux personnels (« Sans limite » seulement si les DEUX l'ont activé). */
  const level4 = (): Level => effectiveLevel(ownLevel(st!.piment.madame, st!.sansLimite.madame), ownLevel(st!.piment.monsieur, st!.sansLimite.monsieur));
  /** Niveau utilisé par tous les autres jeux : plafonné à 3 (le niveau 4 n'existe que dans « Sans limite »). */
  const level = (): Piment => capLevel(level4());
  const slOn = () => level4() === 4;
  /** « Lieux audacieux » : effectif seulement si le niveau 4 est actif ET que les deux l'ont activé. */
  const laOn = () => slOn() && st!.lieuxAudacieux.madame && st!.lieuxAudacieux.monsieur;
  /** Boîte à jouets : activée par moi (opt-in personnel). */
  const jouetsMine = () => st!.jouetsOn[ctx.edition];
  /** Jouets communs : activés des DEUX côtés ET cochés par les deux. Seule l'intersection sort d'ici ; la liste de l'autre n'est jamais affichée. */
  const commonNow = (): Toy[] => commonToys(TOYS, { on: st!.jouetsOn[ctx.edition], ids: st!.jouets[ctx.edition] }, { on: st!.jouetsOn[other(ctx.edition)], ids: st!.jouets[other(ctx.edition)] });
  const persist = () => saveState(ctx.store, st!);
  const every = (fn: () => void, ms: number) => {
    const t = setInterval(fn, ms);
    timers.push(t);
    return t;
  };
  const clear = () => {
    while (timers.length) clearInterval(timers.pop()!);
  };
  const setNight = (on: boolean) => ctx.root.classList.toggle('night', on);
  const dispose = () => {
    clear();
    setNight(false);
  };

  const host: GoutsHost = { st: () => gouts, save: () => saveGouts(ctx.store, gouts), now: ctx.now };
  /** « Passer » compte pour l'apprentissage (proposition de redescendre, jamais de monter). */
  const passed = () => { recordPass(gouts, level(), ctx.now()); void host.save(); };
  const vote = (c: Card, excludedText?: string): HTMLElement => voteBar(host, keyOf('carte', c.id), c.tags ?? [], excludedText);

  /** Tire une carte sans répétition ; l'état « déjà tirées » est conservé entre les parties. Exclusions et ♥/bof : simples pondérations. */
  function draw<T extends Card>(key: string, pool0: readonly T[]): { card: T; cycled: boolean; left: number } | null {
    const pk = pickerFor<Card>(gouts, 'carte');
    const pool = pool0.filter(pk.ok);
    const d = drawNext(pool, st!.used[key] ?? [], Math.random, pk.w);
    if (!d) return null;
    st!.used[key] = d.used;
    void persist();
    return { card: d.card, cycled: d.cycled, left: remaining(pool, d.used) };
  }

  // ------------------------------------------------------------------ éléments communs
  const back = () => btn('← Retour aux jeux', 'jeu-back', () => { current = null; ctx.refresh(); }, 'share__small');
  const note = (t: string, tid = '') => h('p', { class: 'share__note', ...(tid ? { 'data-testid': tid } : {}) }, t);
  const passNote = () => note('Chaque carte peut être passée, sans justification.');
  /** Carte retournée : animée seulement à l'instant du tirage (pas quand on redessine l'écran pour autre chose). */
  const fcard = (card: HTMLElement, kind: Scene, animate: boolean): HTMLElement => {
    const w = flipIn(card, kind);
    if (animate && !reduced()) w.classList.add('flip--go');
    return w;
  };

  function ambiancePicker(cards: readonly Card[], onPick: (a: Ambiance) => void, testPrefix: string): HTMLElement {
    const box = h('div', { class: 'jeux__amb', 'data-testid': `${testPrefix}-ambiances` });
    const lv = level();
    const live = cards.filter(pickerFor<Card>(gouts, 'carte').ok);
    for (const a of AMBIANCE_LIST) {
      const ok = ambianceAvailable(a, lv, live);
      const b = btn(ambianceLabel(a) + (a === 'hot' ? ' (niveau 3)' : ''), `${testPrefix}-amb-${a}`, () => onPick(a));
      b.disabled = !ok;
      if (!ok) b.title = a === 'hot' ? 'Réservée au niveau de piment 3 (le plus bas des deux)' : 'Pas de carte à ce niveau de piment';
      box.append(b);
    }
    return box;
  }

  // ------------------------------------------------------------------ Question ou action
  function qoaView(): HTMLElement {
    const root = h('div', { 'data-testid': 'qoa' });
    const all = qoaCards();
    let amb: Ambiance | null = null;
    let game: QoaGame | null = null;
    let phase: 'setup' | 'choose' | 'card' | 'gage' | 'end' = 'setup';
    let card: AmbCard | null = null;
    let cycled = false;
    let empty = false;
    let fresh = false;
    const pool = (type: 'question' | 'action') => eligible(all.filter((c) => c.ambiance === amb && c.type === type), level());
    const scores = () => h('p', { 'data-testid': 'qoa-points' }, `Madame ${game!.points.madame} · Monsieur ${game!.points.monsieur}`);
    const paint = () => {
      root.replaceChildren();
      if (phase === 'setup') {
        root.append(
          note('Choisissez une ambiance. Le sort désigne qui commence ; chacun choisit « question » ou « action ». Un joker par personne pour passer, ensuite un gage doux.'),
          ambiancePicker(all, (a) => { amb = a; game = startQoa(a); phase = 'choose'; paint(); }, 'qoa'),
          note(`Niveau de piment utilisé : ${level()} (le plus bas des deux). « Hot » n’est proposée qu’au niveau 3.`),
        );
        return;
      }
      const g = game!;
      root.append(scene(sceneForAmbiance(g.ambiance)), h('p', { 'data-testid': 'qoa-ambiance' }, `Ambiance : ${ambianceLabel(g.ambiance)}`), scores());
      if (cycled) root.append(note('Tout le paquet a été joué : un nouveau tour commence.', 'qoa-cycle'));
      if (phase === 'choose') {
        if (empty) root.append(note(EMPTY_MSG, 'qoa-empty'));
        root.append(
          h('p', { class: 'jeux__turn', 'data-testid': 'qoa-turn', 'data-player': g.turn }, `Au tour de ${playerLabel(g.turn)}`),
          btn('Question', 'qoa-question', () => take('question')),
          btn('Action', 'qoa-action', () => take('action')),
          btn('Terminer la partie', 'qoa-end', () => { phase = 'end'; paint(); }, 'share__small'),
        );
      } else if (phase === 'card') {
        root.append(
          h('p', { class: 'jeux__turn' }, `${playerLabel(g.turn)} · ${card!.type === 'question' ? 'Question' : 'Action'}`),
          fcard(h('blockquote', { class: 'jeux__card', 'data-testid': 'qoa-card', 'data-id': card!.id }, card!.texte), sceneForAmbiance(g.ambiance), fresh),
          vote(card!),
          btn('Fait (+1 point)', 'qoa-done', () => { game = qoaDone(g); vibrate(); phase = 'choose'; paint(); }),
          btn(g.joker[g.turn] ? 'Passer (joker)' : 'Passer (gage doux)', 'qoa-pass', () => {
            passed();
            const r = qoaPass(g);
            game = r.game;
            phase = r.gage ? 'gage' : 'choose';
            paint();
          }),
          passNote(),
        );
      } else if (phase === 'gage') {
        root.append(
          h('p', {}, `Plus de joker pour ${playerLabel(g.turn)} : un gage tout doux.`),
          h('blockquote', { class: 'jeux__card', 'data-testid': 'qoa-gage' }, pick(GAGES)),
          btn('Gage fait', 'qoa-gage-done', () => { game = qoaGageDone(g); phase = 'choose'; paint(); }),
        );
      } else {
        const m = g.points.madame;
        const n = g.points.monsieur;
        root.append(
          h('p', { 'data-testid': 'qoa-result' }, m === n ? 'Égalité parfaite.' : `${m > n ? 'Madame' : 'Monsieur'} mène la danse.`),
          btn('Nouvelle partie', 'qoa-new', () => { phase = 'setup'; game = null; cycled = false; paint(); }),
        );
      }
    };
    const take = (type: 'question' | 'action') => {
      const r = draw(`qoa|${amb}|${type}`, pool(type));
      if (!r) { empty = true; paint(); return; }
      empty = false;
      card = r.card as AmbCard;
      cycled = r.cycled;
      phase = 'card';
      fresh = true;
      paint();
      fresh = false;
    };
    paint();
    return root;
  }

  // ------------------------------------------------------------------ Jeux de la famille
  interface FamilyCfg {
    deck: string;
    intro: string;
    hint: string;
    body: (c: Card) => Array<Node | string>;
    extra?: (c: Card, host: HTMLElement) => void;
    points?: boolean;
  }
  const FAMILY: Partial<Record<GameId, FamilyCfg>> = {
    jamais: { deck: 'jamais', intro: 'Je n’ai jamais…', hint: 'Celui qui l’a déjà fait raconte, ou boit une gorgée (alcool facultatif : l’eau est acceptée).', body: (c) => [`Je n’ai jamais ${c.texte}`] },
    preferes: {
      deck: 'preferes', intro: 'Tu préfères…', hint: 'Devinez d’abord la réponse de l’autre : un point si c’est juste.', points: true,
      body: (c) => [h('span', { 'data-testid': 'pref-a' }, `A : ${String(c.choix_a)}`), h('br'), h('span', { 'data-testid': 'pref-b' }, `B : ${String(c.choix_b)}`)],
    },
    'qui-de-nous': {
      deck: 'qui-de-nous', intro: 'Qui de nous deux ?', hint: 'Chacun pointe en même temps, au bout du compte à rebours.', body: (c) => [`Qui de nous deux est le plus susceptible de ${c.texte} ?`],
      extra: (_c, host) => {
        const out = h('p', { class: 'jeux__big', 'data-testid': 'qui-count' }, '');
        host.append(btn('Compte à rebours 3-2-1', 'qui-start', () => {
          let n = 3;
          out.textContent = String(n);
          const t = every(() => {
            n--;
            out.textContent = n > 0 ? String(n) : 'Pointez !';
            if (n <= 0) { clearInterval(t); vibrate([30, 40, 30]); }
          }, 1000);
        }), out);
      },
    },
    quiz: {
      deck: 'quiz', intro: 'Est-ce que tu me connais ?', hint: 'Chaque mauvaise réponse = un gage choisi par l’autre (toujours doux, toujours passable).', points: true,
      body: (c) => [c.texte, ...(Array.isArray(c.choix) ? [h('ul', {}, ...(c.choix as string[]).map((x) => h('li', {}, x)))] : [])],
    },
    sellette: { deck: 'sellette', intro: 'Sellette', hint: 'Une minute, une rafale de questions : pas le droit de réfléchir.', body: (c) => [c.texte] },
    'cinq-secondes': { deck: 'cinq-secondes', intro: '5 secondes', hint: 'Trois réponses en cinq secondes, sans réfléchir.', body: (c) => [c.texte] },
    'vingt-questions': {
      deck: 'vingt-questions', intro: '20 questions', hint: 'L’un pense au sujet ; l’autre a 20 questions oui/non pour deviner.',
      body: (c) => [h('span', { 'data-testid': 'vq-secret' }, `Sujet à faire deviner (ne le montre pas) : ${c.texte}`)],
    },
  };

  function familyView(id: GameId): HTMLElement {
    const cfg = FAMILY[id]!;
    const cards = deck<Card & { ambiance: Ambiance }>(cfg.deck);
    const root = h('div', { 'data-testid': `game-${id}` });
    let amb: Ambiance | null = null;
    let card: Card | null = null;
    let left = 0;
    let cycled = false;
    let empty = false;
    let fresh = false;
    const pts: Record<Player, number> = { madame: 0, monsieur: 0 };
    let questions = 0;
    const paint = () => {
      clear();
      root.replaceChildren();
      if (!amb) {
        root.append(note(cfg.hint), ambiancePicker(cards, (a) => { amb = a; next(); }, 'fam'), passNote());
        return;
      }
      root.append(scene(sceneForAmbiance(amb)), h('p', {}, `Ambiance : ${ambianceLabel(amb)} · niveau ${level()}`));
      if (cycled) root.append(note('Tout le paquet a été joué : un nouveau tour commence.', 'fam-cycle'));
      if (!card) {
        if (empty) root.append(note(EMPTY_MSG, 'fam-empty'), btn('Changer d’ambiance', 'fam-change', () => { amb = null; empty = false; paint(); }, 'share__small'));
        return;
      }
      const bq = h('blockquote', { class: 'jeux__card', 'data-testid': 'fam-card', 'data-id': card.id }, ...cfg.body(card));
      root.append(note(cfg.hint), fcard(bq, sceneForAmbiance(amb), fresh), vote(card));
      cfg.extra?.(card, root);
      if (id === 'sellette' || id === 'cinq-secondes') timerBox(id === 'sellette' ? 60 : 5);
      if (id === 'vingt-questions') {
        const cnt = h('span', { 'data-testid': 'vq-count' }, `${questions} / 20`);
        root.append(h('p', {}, 'Questions posées : ', cnt), btn('Une question de plus', 'vq-plus', () => { questions = Math.min(20, questions + 1); cnt.textContent = `${questions} / 20`; }, 'share__small'));
      }
      if (cfg.points) {
        const sc = h('p', { 'data-testid': 'fam-points' }, `Madame ${pts.madame} · Monsieur ${pts.monsieur}`);
        root.append(sc);
        for (const p of PLAYERS) root.append(btn(`+1 ${playerLabel(p)}`, `fam-pt-${p}`, () => { pts[p]++; sc.textContent = `Madame ${pts.madame} · Monsieur ${pts.monsieur}`; }, 'share__small'));
      }
      root.append(h('p', { class: 'share__note', 'data-testid': 'fam-left' }, `${left} carte(s) avant le tour complet`));
      root.append(
        btn('Carte suivante', 'fam-next', () => next()),
        btn('Passer', 'fam-pass', () => { passed(); next(); }),
        btn('Changer d’ambiance', 'fam-change', () => { amb = null; card = null; paint(); }, 'share__small'),
      );
    };
    const timerBox = (secs: number) => {
      let n = secs;
      const out = h('p', { class: 'jeux__big', 'data-testid': 'fam-timer' }, `${n} s`);
      let running: ReturnType<typeof setInterval> | null = null;
      root.append(out, btn(`Démarrer ${secs} s`, 'fam-timer-start', () => {
        if (running) return;
        n = secs;
        out.textContent = `${n} s`;
        running = every(() => {
          n--;
          out.textContent = n > 0 ? `${n} s` : 'Temps écoulé !';
          if (n <= 0 && running) { clearInterval(running); running = null; vibrate([40, 60, 40]); }
        }, 1000);
      }));
    };
    const next = () => {
      const r = draw(`${cfg.deck}|${amb}`, eligible(cards.filter((c) => c.ambiance === amb), level()));
      if (!r) { card = null; empty = true; paint(); return; }
      empty = false;
      card = r.card;
      left = r.left;
      cycled = r.cycled;
      questions = 0;
      fresh = true;
      paint();
      fresh = false;
    };
    paint();
    return root;
  }

  // ------------------------------------------------------------------ tirage simple (rôles, lit, extérieur…)
  function simpleDeck(id: GameId, deckName: string, render: (c: Card) => Array<Node | string>, opts: { filter?: (cards: Card[]) => HTMLElement | null; filtered?: () => { key: string; fn: (c: Card) => boolean } } = {}): HTMLElement {
    const cards = deck(deckName);
    const root = h('div', { 'data-testid': `game-${id}` });
    const host = h('div', {});
    let card: Card | null = null;
    let cycled = false;
    let left = 0;
    let fresh = false;
    const paintCard = () => {
      host.replaceChildren();
      if (!card) return;
      if (cycled) host.append(note('Tout le paquet a été joué : un nouveau tour commence.', 'simple-cycle'));
      host.append(fcard(h('blockquote', { class: 'jeux__card', 'data-testid': 'simple-card', 'data-id': card.id }, ...render(card)), 'cupidon', fresh), vote(card), h('p', { class: 'share__note', 'data-testid': 'simple-left' }, `${left} carte(s) avant le tour complet`));
    };
    const roll = () => {
      const f = opts.filtered?.() ?? { key: '', fn: () => true };
      const r = draw(`${deckName}|${f.key}`, eligible(cards, level()).filter(f.fn));
      if (!r) { host.replaceChildren(note(EMPTY_MSG.replace(' Choisissez une autre ambiance.', ''), 'simple-empty')); return; }
      card = r.card;
      cycled = r.cycled;
      left = r.left;
      fresh = true;
      paintCard();
      fresh = false;
      host.dispatchEvent(new CustomEvent('cb-card', { detail: r.card }));
    };
    const filter = opts.filter?.(cards);
    root.append(...(filter ? [filter] : []), btn('Tirer une carte', 'simple-draw', roll), btn('Passer', 'simple-pass', () => { passed(); roll(); }), host, passNote());
    // Premier tirage immédiat.
    queueMicrotask(roll);
    return Object.assign(root, { host });
  }

  function rolesView(): HTMLElement {
    return simpleDeck('roles', 'roles', (c) => {
      const r = c.roles as Record<string, string>;
      return [h('strong', {}, String(c.titre)), h('br'), `Monsieur : ${r.monsieur}`, h('br'), `Madame : ${r.madame}`, h('br'), `Première réplique : « ${String(c.premiere_replique)} »`];
    });
  }

  function litView(): HTMLElement {
    setNight(true);
    const root = h('div', { 'data-testid': 'game-lit' });
    let night = true;
    const nightBtn = btn('Mode nuit : activé', 'lit-night', () => { night = !night; setNight(night); nightBtn.textContent = `Mode nuit : ${night ? 'activé' : 'désactivé'}`; }, 'share__small');
    const timerHost = h('div', {});
    const inner = simpleDeck('lit', 'jeux-lit', (c) => {
      const mat = (c.materiel as string[]) ?? [];
      return [c.texte, h('br'), h('small', {}, `Durée conseillée : ${String(c.duree_min)} min${mat.length ? ` · Matériel : ${mat.join(', ')}` : ''}`)];
    });
    const host = (inner as unknown as { host: HTMLElement }).host;
    host.addEventListener('cb-card', (ev) => {
      const c = (ev as CustomEvent<Card>).detail;
      clear();
      let n = Number(c.duree_min) * 60;
      const out = h('p', { class: 'jeux__big', 'data-testid': 'lit-timer' }, mmss(n));
      let running: ReturnType<typeof setInterval> | null = null;
      timerHost.replaceChildren(out, btn('Lancer le minuteur', 'lit-timer-start', () => {
        if (running) return;
        running = every(() => {
          n--;
          out.textContent = n > 0 ? mmss(n) : 'Terminé';
          if (n <= 0 && running) { clearInterval(running); running = null; vibrate([40, 60, 40]); }
        }, 1000);
      }, 'share__small'));
    });
    root.append(note('Jeux à pratiquer allongés. L’écran est assombri automatiquement (mode nuit).'), nightBtn, inner, timerHost);
    return root;
  }
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  function exterieurView(): HTMLElement {
    const lieux = [...new Set(deck('jeux-exterieur').map((c) => String(c.lieu)))].sort();
    let lieu = '';
    const root = h('div', { 'data-testid': 'game-exterieur' });
    const sel = h('select', { 'data-testid': 'ext-lieu', 'aria-label': 'Lieu' }, h('option', { value: '' }, 'Partout'), ...lieux.map((l) => h('option', { value: l }, l)));
    sel.addEventListener('change', () => { lieu = sel.value; });
    const inner = simpleDeck('exterieur', 'jeux-exterieur', (c) => [c.texte, h('br'), h('small', {}, `Lieu : ${String(c.lieu)}`)], { filter: () => h('label', {}, 'Où êtes-vous ? ', sel), filtered: () => ({ key: lieu, fn: (c) => !lieu || c.lieu === lieu }) });
    root.append(note('En public : flirt, regards, mots doux, complicité. Rien de sexuel ni de dénudé hors de la maison. Le reste, c’est à la maison.', 'ext-note'), inner);
    return root;
  }

  // ------------------------------------------------------------------ Dés
  function desView(): HTMLElement {
    const all = deck('des') as Array<Card & { groupe: string }>;
    const lv = level();
    const g = (name: string) => eligible(all.filter((c) => c.groupe === name), lv);
    const root = h('div', { 'data-testid': 'game-des' });
    let mode: 'lieu' | 'duree' = 'lieu';
    /** Dé « accessoire » : ne tire que des jouets communs (cochés par les deux), au niveau atteint. Absent s'il n'y en a aucun. */
    const toys = diceToys(commonNow(), lv);
    let withToy = false;
    const d1 = h('div', { class: 'jeux__die', 'data-testid': 'de-1' }, '🎲');
    const d2 = h('div', { class: 'jeux__die', 'data-testid': 'de-2' }, '🎲');
    const d3 = h('div', { class: 'jeux__die', 'data-testid': 'de-3' }, '🎲');
    d3.hidden = true;
    const modeBtn = btn('Dé 2 : un lieu', 'de-mode', () => { mode = mode === 'lieu' ? 'duree' : 'lieu'; modeBtn.textContent = mode === 'lieu' ? 'Dé 2 : un lieu' : 'Dé 2 : une durée'; }, 'share__small');
    const out = h('p', { 'data-testid': 'de-result' }, '');
    const safe = h('div', { 'data-testid': 'de-securite' });
    const toyBtn = toys.length
      ? btn('Ajouter le dé accessoire', 'de-accessoire', () => {
        withToy = !withToy;
        toyBtn!.textContent = withToy ? 'Retirer le dé accessoire' : 'Ajouter le dé accessoire';
        toyBtn!.setAttribute('aria-pressed', String(withToy));
        d3.hidden = !withToy;
        if (!withToy) safe.replaceChildren();
      }, 'share__small')
      : null;
    const rollBtn = btn('Lancer les dés', 'de-roll', () => {
      rollBtn.disabled = true;
      const fin = () => {
        const a = pick(g('action'));
        const p = pick(g('partie'));
        const b = pick(g(mode));
        d1.textContent = `${a.texte} ${p.texte}`;
        d2.textContent = mode === 'lieu' ? `${b.texte}` : `pendant ${b.texte}`;
        out.textContent = `${d1.textContent} — ${d2.textContent}`;
        safe.replaceChildren();
        if (withToy) {
          const t = pick(toys);
          d3.textContent = t.nom;
          d3.dataset.jouet = t.id;
          out.textContent += ` — avec : ${t.nom}`;
          safe.append(h('ul', { class: 'share__list' }, ...safetyLines(t).map((l) => h('li', {}, l))));
        }
        d1.classList.remove('rolling');
        d2.classList.remove('rolling');
        d3.classList.remove('rolling');
        vibrate([20, 30, 40]);
        rollBtn.disabled = false;
      };
      if (reduced()) return fin();
      d1.classList.add('rolling');
      d2.classList.add('rolling');
      if (withToy) d3.classList.add('rolling');
      let n = 0;
      const t = every(() => {
        d1.textContent = pick(g('action')).texte;
        d2.textContent = pick(g(mode)).texte;
        if (withToy) d3.textContent = pick(toys).nom;
        vibrate(8);
        if (++n >= 8) { clearInterval(t); fin(); }
      }, 80);
    });
    root.append(note('Dé 1 : une action et une partie du corps. Dé 2 : un lieu à la maison, ou une durée. Passez le dé si ça ne vous dit rien.'), modeBtn);
    if (toyBtn) root.append(toyBtn, note('Dé accessoire : un jouet que vous avez coché tous les deux, jamais un autre.', 'de-accessoire-note'));
    root.append(h('div', { class: 'jeux__dice' }, d1, d2, d3), rollBtn, btn('Passer', 'de-pass', () => rollBtn.click()), out, safe);
    return root;
  }

  // ------------------------------------------------------------------ Notre boîte à jouets
  function jouetsView(): HTMLElement {
    const root = h('div', { 'data-testid': 'game-jouets' });
    const common = commonNow();
    const lv = level4();
    const playable = toyCards(TOY_CARDS, common, lv);
    let toyFilter = '';
    let card: ToyCard | null = null;
    let cycled = false;
    let empty = false;
    let fresh = false;
    const kind = (c: ToyCard): Scene => (c.niveau === 4 ? 'demon' : 'cupidon');
    const paint = () => {
      root.replaceChildren();
      root.append(note('Les jouets que vous avez cochés tous les deux, et rien d’autre. Chaque carte peut être passée, sans justification.'), note(`Mot d’arrêt : ${JOUETS_RULES}`, 'jouets-regles'));
      if (!common.length) {
        // Aucune raison donnée : ni « l'autre n'a pas activé », ni « l'autre n'a pas coché ».
        root.append(note('Aucun jouet commun pour l’instant. Cochez vos jouets dans Réglages : un jouet n’apparaît ici que si vous l’avez coché tous les deux.', 'jouets-vide'));
        return;
      }
      root.append(h('p', { 'data-testid': 'jouets-communs' }, `Jouets communs : ${common.map((t) => t.nom).join(', ')}.`));
      if (!playable.length) {
        root.append(note('Les cartes de jouets s’ouvrent au niveau 3 (le plus bas des deux niveaux de piment).', 'jouets-niveau'));
        return;
      }
      const have = common.filter((t) => playable.some((c) => c.jouet === t.id));
      const sel = h('select', { 'data-testid': 'jouets-filtre', 'aria-label': 'Jouet' }, h('option', { value: '' }, 'Tous les jouets communs'), ...have.map((t) => h('option', { value: t.id }, t.nom)));
      sel.value = toyFilter;
      sel.addEventListener('change', () => { toyFilter = sel.value; });
      root.append(h('label', {}, 'Jouet : ', sel));
      if (cycled) root.append(note('Toutes les cartes ont été jouées : un nouveau tour commence.', 'jouets-cycle'));
      if (empty) root.append(note(EMPTY_MSG.replace(' Choisissez une autre ambiance.', ''), 'jouets-empty'));
      if (card) {
        const toy = toyById(card.jouet)!;
        root.append(
          h('p', { 'data-testid': 'jouets-nom' }, `Jouet : ${toy.nom}${card.niveau === 4 ? ' · niveau 4' : ''}`),
          fcard(h('blockquote', { class: 'jeux__card', 'data-testid': 'jouets-card', 'data-id': card.id, 'data-jouet': card.jouet }, card.texte), kind(card), fresh),
          vote(card),
          h('div', { class: 'share__note', 'data-testid': 'jouets-securite' }, h('strong', {}, 'Sécurité'), h('ul', { class: 'share__list' }, ...safetyLines(toy).map((l) => h('li', {}, l)))),
          btn('Fait', 'jouets-done', () => take()),
          btn('Passer', 'jouets-pass', () => { passed(); take(); }),
        );
      }
      root.append(btn(card ? 'Autre carte' : 'Tirer une carte', 'jouets-draw', () => take(), card ? 'share__small' : ''));
    };
    const take = () => {
      const r = draw(`jouets|${toyFilter}|${lv}`, toyFilter ? playable.filter((c) => c.jouet === toyFilter) : playable);
      if (!r) { empty = true; card = null; paint(); return; }
      empty = false;
      card = r.card;
      cycled = r.cycled;
      fresh = true;
      paint();
      fresh = false;
    };
    paint();
    return root;
  }

  // ------------------------------------------------------------------ Roue des sorties
  function roueView(): HTMLElement {
    const cards = deck('roue-sorties');
    const root = h('div', { 'data-testid': 'game-roue' });
    const wheel = h('div', { class: 'jeux__wheel', 'data-testid': 'roue-wheel' });
    const res = h('div', {});
    let angle = 0;
    const spin = () => {
      const r = draw('roue', eligible(cards, level()));
      if (!r) return void res.replaceChildren(note(EMPTY_MSG.replace(' Choisissez une autre ambiance.', '')));
      angle += 720 + Math.floor(Math.random() * 360);
      wheel.style.transform = `rotate(${angle}deg)`;
      res.replaceChildren();
      const show = () => {
        const dateIn = h('input', { type: 'date', 'data-testid': 'roue-date', value: nextSaturday(today()) });
        const msg = h('p', { 'data-testid': 'roue-added', role: 'status' }, '');
        res.append(
          fcard(h('blockquote', { class: 'jeux__card', 'data-testid': 'roue-result', 'data-id': r.card.id }, r.card.texte), 'cupidon', true),
          vote(r.card),
          h('label', {}, 'Date : ', dateIn),
          btn('Ajouter aux rendez-vous', 'roue-add', async () => {
            if (!validYmd(dateIn.value)) return void (msg.textContent = 'Choisissez une date valide.');
            // Rendez-vous « discret » : le titre public reste neutre, l'idée n'est visible que dans l'app.
            const d = { ...emptyRdv(ctx.edition), cat: 'sortie' as const, publicTitle: 'Sortie', secretTitle: r.card.texte.slice(0, 80), discreet: true, date: dateIn.value, time: '20:00' };
            await ctx.repo.save(create('rdv', d, ctx.edition, ctx.now()));
            msg.textContent = 'Ajouté à vos rendez-vous (titre public : « Sortie »).';
          }),
          msg,
          btn('Relancer la roue', 'roue-again', spin, 'share__small'),
        );
      };
      if (reduced()) show();
      else setTimeout(show, 1300);
    };
    root.append(note('La roue tire une idée de sortie ou de soirée. Un geste pour l’ajouter à vos rendez-vous.'), wheel, btn('Tourner la roue', 'roue-spin', spin), res, passNote());
    return root;
  }
  const nextSaturday = (t: string): string => {
    const d = new Date(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 1, Number(t.slice(8, 10)), 12);
    return addDays(t, (6 - d.getDay() + 7) % 7 || 7);
  };

  // ------------------------------------------------------------------ Bons d'amour
  function bonsView(): HTMLElement {
    const cards = deck('bons-amour');
    const root = h('div', { 'data-testid': 'game-bons' });
    let sub: 'cat' | 'offerts' | 'carnet' = 'cat';
    const paint = () => {
      root.replaceChildren();
      const nav = h('nav', { class: 'share__tabs' });
      for (const [k, l] of [['cat', 'À offrir'], ['offerts', 'Reçus'], ['carnet', 'Carnet']] as const) {
        const b = btn(l, `bons-tab-${k}`, () => { sub = k; paint(); });
        b.setAttribute('aria-pressed', String(sub === k));
        nav.append(b);
      }
      root.append(nav);
      const t = today();
      const find = (id: string) => cards.find((c) => c.id === id);
      const title = (id: string) => String(find(id)?.titre ?? id);
      if (sub === 'cat') {
        const ul = h('ul', { class: 'share__list', 'data-testid': 'bons-catalogue' });
        for (const c of eligible(cards, level())) {
          ul.append(h('li', {}, h('strong', {}, String(c.titre)), h('div', {}, c.texte), h('small', {}, `Valable ${String(c.validite_jours)} jours`), ' ',
            btn('Offrir', `bon-offer-${c.id}`, async () => { st!.bons = offerBon(st!.bons, c as Card & { validite_jours: number }, ctx.edition, t, newId); await persist(); sub = 'offerts'; paint(); }, 'share__small')));
        }
        root.append(ul);
      } else if (sub === 'offerts') {
        const live = st!.bons.filter((b) => !b.cashedOn);
        const ul = h('ul', { class: 'share__list', 'data-testid': 'bons-offerts' });
        for (const b of live) {
          const exp = isExpired(b, t);
          ul.append(h('li', { 'data-testid': 'bon-entry' }, h('strong', {}, title(b.bonId)), h('div', {}, `Offert par ${playerLabel(b.from)} le ${fmtDate(b.offeredOn)} · ${exp ? 'expiré' : `valable jusqu’au ${fmtDate(b.expires)}`}`),
            ...(exp ? [] : [btn('Encaisser', 'bon-cash', async () => { st!.bons = cashBon(st!.bons, b.id, t); await persist(); paint(); }, 'share__small')])));
        }
        root.append(live.length ? ul : note('Aucun bon en attente.', 'bons-empty'));
      } else {
        const used = st!.bons.filter((b) => b.cashedOn);
        const ul = h('ul', { class: 'share__list', 'data-testid': 'bons-carnet' });
        for (const b of used) ul.append(h('li', { 'data-testid': 'bon-used' }, `${title(b.bonId)} — encaissé le ${fmtDate(b.cashedOn!)}`));
        root.append(used.length ? ul : note('Le carnet est vide.', 'carnet-empty'));
      }
    };
    paint();
    return root;
  }

  // ------------------------------------------------------------------ Question du soir
  function soirView(): HTMLElement {
    const cards = deck('questions-du-soir');
    const root = h('div', { 'data-testid': 'game-soir' });
    let who: Player = ctx.edition;
    const newQuestion = async () => {
      const r = draw('soir', eligible(cards, level()));
      st!.soir = r ? { qid: r.card.id, date: today(), answers: {} } : null;
      await persist();
    };
    const paint = () => {
      root.replaceChildren();
      const s = st!.soir;
      if (!s) return void root.append(note('Aucune question à ce niveau de piment.'));
      const q = cards.find((c) => c.id === s.qid);
      root.append(h('blockquote', { class: 'jeux__card', 'data-testid': 'soir-question' }, q?.texte ?? ''), ...(q ? [vote(q)] : []));
      if (soirRevealed(s)) {
        const v = soirVisible(s);
        root.append(h('p', { 'data-testid': 'soir-madame' }, `Madame : ${v.madame}`), h('p', { 'data-testid': 'soir-monsieur' }, `Monsieur : ${v.monsieur}`),
          btn('Question suivante', 'soir-next', async () => { st!.soirDone = [...st!.soirDone, s]; await newQuestion(); paint(); }));
        return;
      }
      const done = PLAYERS.filter((p) => s.answers[p]);
      const sel = h('select', { 'data-testid': 'soir-who', 'aria-label': 'Qui répond ?' }, ...PLAYERS.filter((p) => !s.answers[p]).map((p) => h('option', { value: p }, playerLabel(p))));
      if (!s.answers[who]) sel.value = who;
      const ta = h('textarea', { rows: '3', maxlength: '500', 'data-testid': 'soir-text', 'aria-label': 'Votre réponse' });
      root.append(
        note(done.length ? `${playerLabel(done[0])} a répondu : sa réponse restera cachée jusqu’à celle de ${playerLabel(other(done[0]))}.` : 'Répondez chacun votre tour. Les réponses ne sont révélées que lorsque les deux ont répondu.', 'soir-status'),
        h('label', {}, 'Qui répond ? ', sel), ta,
        btn('Enregistrer ma réponse (cachée)', 'soir-save', async () => {
          who = sel.value as Player;
          if (!ta.value.trim()) return;
          st!.soir = soirAnswer(s, who, ta.value);
          await persist();
          paint();
        }),
        btn('Passer cette question', 'soir-pass', async () => { passed(); await newQuestion(); paint(); }, 'share__small'),
      );
      if (st!.soirDone.length) root.append(note(`${st!.soirDone.length} question(s) déjà échangée(s).`, 'soir-count'));
    };
    void (async () => {
      if (!st!.soir) await newQuestion();
      paint();
    })();
    return root;
  }

  // ------------------------------------------------------------------ Carte du jour
  function jourView(): HTMLElement {
    const cards = deck('cartes-du-jour');
    const root = h('div', { 'data-testid': 'game-jour' });
    const paint = () => {
      root.replaceChildren();
      const t = today();
      const pk = pickerFor<Card>(gouts, 'carte');
      const special = isSpecialDay(t, eventDates);
      const c = cardOfDay(cards, level(), t, st!.skips[t] ?? 0, { ok: pk.ok, w: pk.w, fav: pk.lovedByMe, special });
      root.append(note(`Aujourd’hui, niveau ${level()}.`), ...(special ? [note('Une date qui compte : on vous propose un de vos ♥.', 'jour-special')] : []),
        c ? h('blockquote', { class: 'jeux__card', 'data-testid': 'jour-card', 'data-id': c.id }, c.texte) : note('Pas de carte.'), ...(c ? [vote(c)] : []),
        btn('Passer, une autre carte', 'jour-pass', async () => { passed(); st!.skips[t] = (st!.skips[t] ?? 0) + 1; await persist(); paint(); }), passNote());
    };
    paint();
    return root;
  }

  // ------------------------------------------------------------------ Ouvre quand…
  function lettresView(): HTMLElement {
    const cards = deck('ouvre-quand');
    const root = h('div', { 'data-testid': 'game-lettres' });
    let writing: Card | null = null;
    const opened = new Set<string>();
    const paint = () => {
      root.replaceChildren();
      if (writing) {
        const ta = h('textarea', { rows: '8', maxlength: '3000', 'data-testid': 'lettre-text', 'aria-label': 'Votre lettre' });
        ta.value = String(writing.debut_de_lettre);
        const w = writing;
        root.append(h('p', {}, h('strong', {}, w.texte)), ta,
          btn('Sceller la lettre', 'lettre-save', async () => {
            const t = ta.value.trim();
            if (!t) return;
            st!.lettres = [...st!.lettres, { id: newId(), quand: String(w.quand), texte: t.slice(0, 3000), from: ctx.edition, date: today(), opened: false }];
            await persist();
            writing = null;
            paint();
          }),
          btn('Annuler', 'lettre-cancel', () => { writing = null; paint(); }, 'share__small'));
        return;
      }
      const sel = h('select', { 'data-testid': 'lettre-model', 'aria-label': 'Modèle de lettre' }, ...cards.filter((c) => c.niveau <= level()).map((c) => h('option', { value: c.id }, c.texte)));
      root.append(note('Écrivez une lettre à ouvrir le moment venu. Elle reste scellée tant que vous ne l’ouvrez pas.'), h('label', {}, 'Modèle : ', sel),
        btn('Écrire cette lettre', 'lettre-new', () => { writing = cards.find((c) => c.id === sel.value) ?? null; paint(); }));
      const ul = h('ul', { class: 'share__list', 'data-testid': 'lettres-list' });
      for (const l of st!.lettres) {
        const open = l.opened || opened.has(l.id);
        const li = h('li', { 'data-testid': 'lettre-item', 'data-open': String(open) }, h('strong', {}, `Ouvre quand ${l.quand}`), h('small', {}, ` · de ${playerLabel(l.from)}, le ${fmtDate(l.date)}`));
        if (open) li.append(h('p', { class: 'jeux__letter', 'data-testid': 'lettre-body' }, l.texte));
        else li.append(h('div', { class: 'share__note' }, 'Lettre scellée. '), btn('Ouvrir', 'lettre-open', async () => { l.opened = true; opened.add(l.id); await persist(); paint(); }, 'share__small'));
        ul.append(li);
      }
      root.append(st!.lettres.length ? ul : note('Aucune lettre pour l’instant.', 'lettres-empty'));
    };
    paint();
    return root;
  }

  // ------------------------------------------------------------------ Signaux
  function signauxView(): HTMLElement {
    const cards = deck('signaux');
    const root = h('div', { 'data-testid': 'game-signaux' });
    const ul = h('ul', { class: 'share__list' });
    const count = h('p', { class: 'share__note', 'data-testid': 'signaux-count' }, `${st!.signaux.length} signal(aux) envoyé(s)`);
    for (const c of eligible(cards, level())) {
      ul.append(h('li', {}, btn(c.texte, `signal-${c.id}`, async () => {
        st!.signaux = [...st!.signaux, { id: newId(), sid: c.id, from: ctx.edition, at: ctx.now() }].slice(-200);
        await persist();
        count.textContent = `${st!.signaux.length} signal(aux) envoyé(s)`;
        vibrate([30, 50, 30, 50, 60]);
        const ov: HTMLElement = h('div', { class: 'jeux__signal', 'data-testid': 'signal-overlay', role: 'dialog', 'aria-label': 'Signal' }, h('div', { class: 'jeux__heart' }, '❤'), h('p', {}, c.texte),
          btn('Fermer', 'signal-close', () => ov.remove()));
        ctx.root.append(ov);
      })));
    }
    root.append(note('Choisissez un signal et montrez l’écran à l’autre : le cœur bat pour lui ou pour elle. Les signaux ne quittent pas ce téléphone.', 'signaux-note'), ul, count);
    return root;
  }

  // ------------------------------------------------------------------ Avent coquin et défi 30 jours
  function calendarView(id: 'avent' | 'defi'): HTMLElement {
    const cards = deck(id === 'avent' ? 'avent-coquin' : 'defi-30-jours') as Array<Card & { jour: number }>;
    const root = h('div', { 'data-testid': `game-${id}` });
    let shown: number | null = null;
    const paint = () => {
      root.replaceChildren();
      const t = today();
      const start = (id === 'avent' ? st!.avent.start : st!.defi.start) ?? firstOfMonth(new Date(ctx.now()));
      const day = dayOf(start, t);
      const startIn = h('input', { type: 'date', value: start, 'data-testid': `${id}-start`, 'aria-label': 'Premier jour' });
      root.append(h('label', {}, 'Premier jour : ', startIn),
        btn('Enregistrer la date', `${id}-start-save`, async () => {
          if (!validYmd(startIn.value)) return;
          if (id === 'avent') st!.avent.start = startIn.value;
          else st!.defi.start = startIn.value;
          await persist();
          paint();
        }, 'share__small'));
      if (day === 0) root.append(note(`Ça commence dans ${daysBetween(t, start)} jour(s), le ${fmtDate(start)}.`, `${id}-wait`));
      else root.append(note(`Jour ${day}.`, `${id}-day`));
      if (id === 'defi') root.append(h('p', { 'data-testid': 'defi-progress' }, `${st!.defi.faits.length} / 30 faits`));
      const grid = h('div', { class: 'jeux__grid', 'data-testid': `${id}-grid` });
      for (const c of cards) {
        const s = caseState(c, day, level());
        const b = btn(String(c.jour), `${id}-case-${c.jour}`, () => { shown = c.jour; paint(); }, 'jeux__case');
        b.setAttribute('data-state', s);
        if (s === 'futur') b.disabled = true;
        if (id === 'defi' && st!.defi.faits.includes(c.jour)) b.classList.add('done');
        grid.append(b);
      }
      root.append(grid);
      if (shown !== null) {
        const c = cards.find((x) => x.jour === shown)!;
        const s = caseState(c, day, level());
        const box = h('div', { class: 'jeux__card', 'data-testid': `${id}-text` });
        if (s === 'trop-brulante') box.append('Cette case est au-dessus du niveau de piment choisi : on la passe tendrement.');
        else {
          box.append(c.texte);
          if (id === 'defi') {
            const fait = st!.defi.faits.includes(c.jour);
            box.append(h('br'), btn(fait ? 'Marquer non fait' : 'Défi accompli', 'defi-done', async () => {
              st!.defi.faits = fait ? st!.defi.faits.filter((n) => n !== c.jour) : [...st!.defi.faits, c.jour];
              await persist();
              paint();
            }, 'share__small'));
          }
        }
        root.append(box);
      }
      root.append(passNote());
    };
    paint();
    return root;
  }

  // ------------------------------------------------------------------ Ce que l'app a retenu
  function goutsView(): HTMLElement {
    const me = ctx.edition;
    const sync = (): HTMLElement => {
      const box = h('div', { 'data-testid': 'gouts-sync' });
      if (!ctx.say || !ctx.ready) return box;
      const say = ctx.say;
      const ready = ctx.ready;
      const input = h('input', { type: 'file', accept: '.bin,application/octet-stream', class: 'import__input', 'data-testid': 'gouts-receive-input' });
      input.addEventListener('change', async () => {
        const f = input.files?.[0];
        input.value = '';
        const k = await ctx.store.getMeta<CryptoKey>('share-key');
        if (!f || !k) return;
        say('working', 'Ouverture du fichier…');
        try { say('done', await (await receiveFile(f, { store: ctx.store, base: k, edition: me })).commit()); } catch (e) { say('refused', receiveErrorMessage(e)); }
      });
      box.append(h('p', { class: 'share__note' }, 'Pour que le « pas pour nous » de l’un compte pour les deux, échangez vos goûts par fichier chiffré. Vous ne verrez que le résultat.'),
        btn('Envoyer mes goûts (fichier chiffré)', 'gouts-send', async () => {
          const k = await ctx.store.getMeta<CryptoKey>('share-key');
          if (!k) return say('refused', 'Choisissez d’abord la phrase secrète du couple (⋯ → Album et messages).');
          ready(asFile(await buildGoutsFile(gouts, me, k, ctx.now()), await nextShareName(ctx.store)));
          say('ready');
        }),
        btn('Ouvrir le fichier de l’autre', 'gouts-receive-btn', () => input.click(), 'share__small'), input);
      return box;
    };
    return retainedPanel({
      host, sync, refresh: ctx.refresh,
      level: () => level(),
      slOn,
      lowerLevel: async () => { st!.piment[me] = Math.min(st!.piment[me], level() - 1) as Piment; await persist(); },
    });
  }


  // ------------------------------------------------------------------ Sans limite (niveau 4)

  /** Réglage personnel « Niveau sans limite » : désactivé par défaut, activé par chacun dans SA propre app, avec confirmation. */
  function slBox(): HTMLElement {
    const me = ctx.edition;
    const o = other(me);
    const box = h('div', { class: 'couple__form', 'data-testid': 'sl-box' }, h('strong', {}, 'Niveau sans limite'));
    const on = st!.sansLimite[me];
    const cb = h('input', { type: 'checkbox', 'data-testid': 'sl-toggle', 'aria-label': 'Niveau sans limite' });
    cb.checked = on;
    let confirming = false;
    const paint = () => {
      box.replaceChildren(h('strong', {}, 'Niveau sans limite'), h('label', {}, cb, ` Activé sur mon téléphone (${playerLabel(me)})`));
      if (confirming) {
        box.append(
          h('div', { 'data-testid': 'sl-confirm' },
            h('p', {}, SL_CONFIRM),
            h('p', {}, SL_RULES),
            btn('Oui, j’active', 'sl-confirm-yes', async () => { st!.sansLimite[me] = true; await persist(); ctx.refresh(); }),
            btn('Annuler', 'sl-confirm-no', () => { confirming = false; cb.checked = false; paint(); }, 'share__small')),
        );
      }
      box.append(h('p', { class: 'share__note', 'data-testid': 'sl-status' },
        `Il ne s’ouvre que si vous l’avez activé tous les deux et que votre niveau de piment est à 3. ${slOn() ? 'Niveau 4 actif.' : 'Niveau 4 inactif.'} `
        + (st!.otherSynced ? (st!.sansLimite[o] ? 'Activé aussi chez l’autre personne (reçu par fichier chiffré).' : 'Pas activé chez l’autre personne.') : 'Réglage de l’autre personne inconnu ici : le niveau 4 reste fermé tant que son fichier chiffré n’est pas reçu (onglet Défis > « Envoyer mes réglages »).'),
        ' Désactivable à tout moment : chez vous, c’est immédiat ; chez l’autre, dès que vous lui envoyez vos réglages.'));
    };
    cb.addEventListener('change', async () => {
      if (cb.checked) { confirming = true; paint(); return; }
      st!.sansLimite[me] = false; // désactivation immédiate, sans confirmation
      confirming = false;
      await persist();
      ctx.refresh();
    });
    paint();
    return box;
  }


  /** Réglage « Lieux audacieux » : désactivé par défaut, chacun l'active chez soi, avec confirmation ; effectif seulement si les deux l'ont activé. */
  function laBox(): HTMLElement {
    const me = ctx.edition;
    const o = other(me);
    const box = h('div', { class: 'couple__form', 'data-testid': 'la-box' });
    const cb = h('input', { type: 'checkbox', 'data-testid': 'la-toggle', 'aria-label': 'Lieux audacieux' });
    cb.checked = st!.lieuxAudacieux[me];
    let confirming = false;
    const paint = () => {
      box.replaceChildren(h('strong', {}, 'Lieux audacieux'), h('label', {}, cb, ` Activé sur mon téléphone (${playerLabel(me)})`));
      if (confirming) {
        box.append(h('div', { 'data-testid': 'la-confirm' },
          h('p', {}, LA_CONFIRM),
          btn('Oui, j’active', 'la-confirm-yes', async () => { st!.lieuxAudacieux[me] = true; await persist(); ctx.refresh(); }),
          btn('Annuler', 'la-confirm-no', () => { confirming = false; cb.checked = false; paint(); }, 'share__small')));
      }
      box.append(h('p', { class: 'share__note', 'data-testid': 'la-status' },
        `Ouvert seulement si vous l’avez activé tous les deux (et que le niveau sans limite est actif). ${laOn() ? 'Lieux audacieux actifs.' : 'Lieux audacieux inactifs.'} ${st!.otherSynced ? (st!.lieuxAudacieux[o] ? 'Activé aussi chez l’autre personne.' : 'Pas activé chez l’autre personne.') : 'Réglage de l’autre personne inconnu ici : fermé tant que son fichier chiffré n’est pas reçu.'}`));
    };
    cb.addEventListener('change', async () => {
      if (cb.checked) { confirming = true; paint(); return; }
      st!.lieuxAudacieux[me] = false;
      confirming = false;
      await persist();
      ctx.refresh();
    });
    paint();
    return box;
  }

  /** Lieux privés proposés ; le choix reste à celui qui joue. */
  const LIEUX = ['Chambre', 'Salon', 'Canapé', 'Cuisine', 'Table', 'Douche', 'Bain', 'Escalier', 'Bureau', 'Entrée', 'Buanderie', 'Par terre', 'Contre un mur', 'Chambre d’hôtel', 'Location de vacances', 'Tente ou jardin clos (non visible)', 'Garage fermé'];
  const LIEU_LIBRE = 'Où tu veux, tant que personne ne peut vous voir ou vous surprendre';
  function lieuPicker(): HTMLElement {
    const sel = h('select', { 'data-testid': 'sl-lieu', 'aria-label': 'Lieu' }, h('option', { value: '' }, LIEU_LIBRE), ...LIEUX.map((l) => h('option', { value: l }, l)));
    sel.value = lieu;
    sel.addEventListener('change', () => { lieu = sel.value; });
    const rnd = btn('Lieu au hasard', 'sl-lieu-random', () => { lieu = pick(LIEUX); sel.value = lieu; }, 'share__small');
    return h('div', { 'data-testid': 'sl-lieu-box' }, h('label', {}, 'Lieu (privé) : ', sel), rnd, note('Toujours un lieu privé : jamais là où quelqu’un pourrait vous voir, vous entendre ou vous surprendre.'));
  }
  let lieu = '';

  interface SlCard extends Card { type: 'question' | 'action'; etape?: number; audacieux?: boolean }
  function slView(): HTMLElement {
    const root = h('div', { 'data-testid': 'sl' });
    const base = deck<SlCard>('qoa-sans-limite');
    const all = laOn() ? [...base, ...deck<SlCard>('qoa-lieux-audacieux')] : base;
    const actions = base.filter((c) => c.type === 'action').sort((a, b) => (a.etape ?? 0) - (b.etape ?? 0));
    let mode: 'choix' | 'parcours' | 'libre' | 'fin' = 'choix';
    let free: SlCard | null = null;
    let cycled = false;
    let empty = false;
    const stop = () => note(`Mot d’arrêt : ${SL_RULES}`, 'sl-rules');
    const paint = () => {
      root.replaceChildren(scene('demon'));
      if (mode === 'choix') {
        root.append(
          note('Deux façons de jouer. « Parcours » : les 100 actions dans l’ordre, de plus en plus intenses. « Tirage libre » : des questions et des actions au hasard, sans répétition.'),
          btn('Parcours', 'sl-mode-parcours', () => { mode = 'parcours'; paint(); }),
          btn('Tirage libre', 'sl-mode-libre', () => { mode = 'libre'; paint(); }),
          stop(),
        );
        return;
      }
      if (mode === 'parcours') {
        const n = st!.slStep;
        const c = actions[n - 1];
        root.append(
          h('p', { 'data-testid': 'sl-step' }, `Étape ${n} / ${SL_STEPS}`),
          lieuPicker(),
          fcard(h('blockquote', { class: 'jeux__card', 'data-testid': 'sl-card', 'data-id': c.id, 'data-etape': String(n) }, c.texte), 'demon', false),
          vote(c, 'Noté. Le parcours garde son ordre : votre avis compte pour le tirage libre, où cette carte ne reviendra plus. Vous pourrez changer d’avis dans « Ce que l’app a retenu ».'),
          btn('Fait · étape suivante', 'sl-done', () => step(slNext(n), n === SL_STEPS)),
          btn('Passer cette étape', 'sl-pass', () => step(slNext(n), n === SL_STEPS)),
          btn('Reculer d’une étape', 'sl-back', () => step(slPrev(n), false), 'share__small'),
          btn('Tirage libre', 'sl-to-libre', () => { mode = 'libre'; paint(); }, 'share__small'),
          note('Passer ne coûte rien : pas de gage, pas de point perdu.'),
          stop(),
        );
        (root.querySelector('[data-testid=sl-back]') as HTMLButtonElement).disabled = n <= 1;
        return;
      }
      if (mode === 'fin') {
        root.append(
          h('p', { 'data-testid': 'sl-fin' }, 'On continue à jouer, ou on recommence ?'),
          btn('Continuer avec le tirage libre', 'sl-fin-libre', () => { mode = 'libre'; paint(); }),
          btn('Recommencer le parcours', 'sl-fin-restart', () => { mode = 'parcours'; step(1, false); }),
          stop(),
        );
        return;
      }
      // tirage libre
      if (cycled) root.append(note('Tout le paquet a été joué : un nouveau tour commence.', 'sl-cycle'));
      if (empty) root.append(note(EMPTY_MSG, 'sl-empty'));
      root.append(lieuPicker());
      if (free) {
        root.append(
          h('p', {}, `${free.type === 'question' ? 'Question' : 'Action'}${free.audacieux === true ? ' · lieux audacieux' : ''}`),
          fcard(h('blockquote', { class: 'jeux__card', 'data-testid': 'sl-card', 'data-id': free.id }, free.texte), 'demon', true),
          vote(free),
          btn('Passer', 'sl-free-pass', () => take(free!.type)),
        );
      }
      root.append(
        btn('Question', 'sl-free-question', () => take('question')),
        btn('Action', 'sl-free-action', () => take('action')),
        btn('Parcours', 'sl-to-parcours', () => { mode = 'parcours'; paint(); }, 'share__small'),
        stop(),
      );
    };
    const step = (n: number, finished: boolean) => {
      st!.slStep = n;
      void persist();
      if (finished) mode = 'fin';
      paint();
    };
    const take = (type: 'question' | 'action') => {
      const r = draw(`qoa-sl|${type}`, all.filter((c) => c.type === type));
      if (!r) { empty = true; free = null; paint(); return; }
      empty = false;
      free = r.card;
      cycled = r.cycled;
      paint();
    };
    paint();
    return root;
  }

  // ------------------------------------------------------------------ Notre boîte à jouets (réglage)

  /** Inventaire opt-in : désactivé par défaut, activé par chacun chez soi avec confirmation ; désactivation immédiate. Chacun coche ses jouets possédés ou souhaités. */
  function jouetsBox(): HTMLElement {
    const me = ctx.edition;
    const box = h('div', { class: 'couple__form', 'data-testid': 'jouets-box' });
    const cb = h('input', { type: 'checkbox', 'data-testid': 'jouets-toggle', 'aria-label': 'Notre boîte à jouets' });
    cb.checked = st!.jouetsOn[me];
    let confirming = false;
    const paint = () => {
      box.replaceChildren(h('strong', {}, 'Notre boîte à jouets'), h('label', {}, cb, ` Activée sur mon téléphone (${playerLabel(me)})`));
      if (confirming) {
        box.append(h('div', { 'data-testid': 'jouets-confirm' },
          h('p', {}, JOUETS_CONFIRM),
          h('p', {}, JOUETS_RULES),
          btn('Oui, j’active', 'jouets-confirm-yes', async () => { st!.jouetsOn[me] = true; await persist(); ctx.refresh(); }),
          btn('Annuler', 'jouets-confirm-no', () => { confirming = false; cb.checked = false; paint(); }, 'share__small')));
      }
      if (st!.jouetsOn[me]) {
        const mine = new Set(st!.jouets[me]);
        // Les jouets de niveau 4 ne sont proposés qu'à qui a activé « Sans limite » chez soi.
        const shown = TOYS.filter((t) => t.niveau_min < 4 || st!.sansLimite[me]);
        box.append(h('p', { class: 'share__note' }, 'Cochez ce que vous possédez ou aimeriez essayer. Seuls les jouets cochés par vous DEUX apparaissent dans les cartes et le dé accessoire ; ce que l’autre ne coche pas ne vous est jamais montré.'));
        for (const f of FAMILLES) {
          const list = shown.filter((t) => t.famille === f);
          if (!list.length) continue;
          const fs = h('fieldset', { class: 'couple__form' }, h('legend', {}, FAMILLE_LABEL[f]));
          for (const t of list) {
            const c = h('input', { type: 'checkbox', 'data-testid': `jouet-${t.id}`, 'aria-label': t.nom });
            c.checked = mine.has(t.id);
            c.addEventListener('change', async () => {
              const ids = new Set(st!.jouets[me]);
              if (c.checked) ids.add(t.id); else ids.delete(t.id);
              st!.jouets[me] = sanitizeToyIds([...ids]);
              await persist();
            });
            fs.append(h('label', {}, c, ` ${t.nom}`));
          }
          box.append(fs);
        }
        box.append(
          btn('Tout décocher', 'jouets-clear', async () => { st!.jouets[me] = []; await persist(); ctx.refresh(); }, 'share__small'),
          h('p', { class: 'share__note', 'data-testid': 'jouets-status' }, 'Vos choix voyagent dans le fichier chiffré de vos réglages (onglet Défis > « Envoyer mes réglages »), jamais ailleurs. Désactivable à tout moment : chez vous c’est immédiat, et vos jouets ne sont plus envoyés.'));
      } else {
        box.append(h('p', { class: 'share__note', 'data-testid': 'jouets-status' }, 'Désactivée. Rien n’est envoyé à l’autre tant que vous ne l’activez pas.'));
      }
    };
    cb.addEventListener('change', async () => {
      if (cb.checked) { confirming = true; paint(); return; }
      st!.jouetsOn[me] = false; // désactivation immédiate, sans confirmation
      confirming = false;
      await persist();
      ctx.refresh();
    });
    paint();
    return box;
  }

  // ------------------------------------------------------------------ réglages (onglet Réglages)
  /** Niveau de piment des deux, puis options sensibles : tout ce qui se règle, au même endroit. */
  function settingsBox(): HTMLElement {
    const root = h('div', { 'data-testid': 'jeux-settings' });
    const sel = (p: Player) => {
      const s = h('select', { 'data-testid': `piment-${p}`, 'aria-label': `Niveau de piment de ${playerLabel(p)}` }, ...LEVELS.map((l) => h('option', { value: String(l.id) }, l.label)));
      s.value = String(st!.piment[p]);
      if (st!.otherSynced && p !== ctx.edition) s.disabled = true; // reçu de l'autre téléphone : il le choisit lui-même
      s.addEventListener('change', async () => { st!.piment[p] = Number(s.value) as Piment; await persist(); ctx.refresh(); });
      return h('label', {}, `${playerLabel(p)} : `, s);
    };
    root.append(
      h('div', { class: 'couple__form', 'data-testid': 'piment-box' }, h('strong', {}, 'Niveau de piment'), sel('madame'), sel('monsieur'),
        h('p', { class: 'share__note', 'data-testid': 'piment-eff-settings' }, `Niveau utilisé : ${level()} (le plus bas des deux). Un jeu ne sort jamais du niveau le plus prudent. ${st!.otherSynced ? 'Le niveau de l’autre personne a été reçu par fichier chiffré.' : 'Le niveau de l’autre personne est INCONNU ici (non synchronisé) : niveau 1 par défaut, à régler à la main ou à recevoir (onglet Défis > « Envoyer mes réglages »).'}`)),
      slBox(),
    );
    if (slOn()) root.append(laBox());
    root.append(jouetsBox());
    return root;
  }

  // ------------------------------------------------------------------ menu
  function menu(): HTMLElement {
    const root = h('div', { 'data-testid': 'jeux-menu' });
    const setBtn = btn('Régler', 'jeux-open-reglages', () => (ctx.openSettings ? ctx.openSettings() : undefined), 'share__small');
    root.append(h('div', { class: 'jeux__level' },
      h('span', { 'data-testid': 'piment-eff' }, `Niveau utilisé : ${level()} (le plus bas des deux)`), setBtn));
    for (const g of MENU) {
      const dieu = dieuOf(g.games[0].id);
      const tiles = h('div', { class: 'jeux__tiles' });
      for (const x of g.games) if ((x.id !== 'sl' || slOn()) && (x.id !== 'jouets' || jouetsMine())) tiles.append(btn(x.label, `jeu-open-${x.id}`, () => { current = x.id; ctx.refresh(); }, 'jeux__tile'));
      if (!tiles.childElementCount) continue;
      root.append(h('section', { class: 'jeux__group' }, h('h3', { class: 'jeux__ghead' }, emblem(dieu.embleme, 22), g.title, h('small', {}, ` · ${dieu.nom}`)), tiles));
    }
    root.append(note('Tout reste sur ce téléphone, sans connexion. Chaque carte peut être passée, sans justification.'));
    return root;
  }

  const VIEWS: Record<GameId, () => HTMLElement> = {
    qoa: qoaView, jamais: () => familyView('jamais'), preferes: () => familyView('preferes'), 'qui-de-nous': () => familyView('qui-de-nous'), quiz: () => familyView('quiz'),
    sellette: () => familyView('sellette'), 'cinq-secondes': () => familyView('cinq-secondes'), 'vingt-questions': () => familyView('vingt-questions'), roles: rolesView,
    lit: litView, exterieur: exterieurView, des: desView, jouets: jouetsView, roue: roueView, bons: bonsView, soir: soirView, jour: jourView, lettres: lettresView, signaux: signauxView,
    avent: () => calendarView('avent'), defi: () => calendarView('defi'), gouts: goutsView, sl: slView,
  };

  async function render(): Promise<HTMLElement> {
    clear();
    setNight(false);
    st ??= await loadState(ctx.store);
    gouts = await loadGouts(ctx.store);
    eventDates = ideeList(await loadIdees(ctx.store), 'event').map((e) => e.d.date);
    if (current === 'sl' && !slOn()) current = null; // l'un des deux l'a désactivé : retour au menu
    if (current === 'jouets' && !jouetsMine()) current = null; // désactivée chez moi : retour au menu
    if (!current) return menu();
    const box = h('div', { 'data-testid': 'jeux-game' }, back(), h('h3', { class: 'jeux__title' }, TITLES[current]));
    const dieu = dieuOf(current);
    box.append(godBanner(dieu, phraseOf(dieu)), VIEWS[current]());
    return box;
  }
  async function settings(): Promise<HTMLElement> {
    st = await loadState(ctx.store); // toujours l'état à jour : l'autre téléphone a pu l'enrichir (fichier reçu) depuis
    return settingsBox();
  }
  return { render, dispose, settings };
}
