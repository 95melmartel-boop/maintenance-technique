/**
 * Roulette 1–3 : carrousel horizontal CSS scroll-snap (aucune librairie, aucune animation de bobine).
 *
 * Netteté immédiate : toutes les images (photos, posters) sont DÉCODÉES (img.decode()) AVANT d'être
 * insérées dans la page : aucun placeholder, aucune version floue, aucune image vide. Les couvertures des
 * mois N−1 et N+1 sont préchargées et décodées d'avance (Preloader). Les octets affichés sont les octets
 * stockés : aucune recompression (les <img>/<video> pointent sur des blob: du Blob de la base).
 */
import type { MediaRecord } from '../media/db.ts';
import { extractPoster } from '../media/poster.ts';
import type { UrlScope } from '../media/urls.ts';
import { clampIndex, counterText, indexFromScroll, startIndex } from '../reel/logic.ts';
import { fallbackMessage, watchPlayback, type FallbackReason } from '../reel/quality.ts';

/** Décode une image avant affichage. Rejette si illisible. */
export async function decoded(src: string, alt: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.className = 'media__img';
  img.alt = alt;
  img.decoding = 'sync';
  img.src = src;
  await img.decode();
  return img;
}

/** Couvertures des mois voisins : blob: + décodage d'avance. Les URL sont révoquées hors de la fenêtre N−1..N+1. */
export class Preloader {
  private map = new Map<string, { month: number; url: string; img: Promise<HTMLImageElement | null> }>();

  /** Image de couverture décodée (réutilisée si déjà préchargée). */
  cover(r: MediaRecord, alt: string): { url: string; img: Promise<HTMLImageElement | null> } | null {
    const blob = r.kind === 'photo' ? r.blob : r.poster;
    if (!blob) return null;
    let e = this.map.get(r.id);
    if (!e) {
      const url = URL.createObjectURL(blob);
      e = { month: r.month, url, img: decoded(url, alt).catch(() => null) };
      this.map.set(r.id, e);
    }
    return e;
  }

  /** Ne garde que les mois demandés ; révoque le reste. */
  retain(months: Set<number>): void {
    for (const [id, e] of this.map) {
      if (!months.has(e.month)) {
        URL.revokeObjectURL(e.url);
        this.map.delete(id);
      }
    }
  }

  months(): number[] {
    return [...new Set([...this.map.values()].map((e) => e.month))].sort((a, b) => a - b);
  }
}

export interface ReelResult {
  zone: HTMLElement;
  /** Index affiché (pour le remplacement, la couverture, etc.). */
  current: () => number;
  /** À appeler juste après l'insertion dans la page, avant la première peinture. */
  afterAttach: () => void;
  /** Autorise la lecture (muette) des vidéos visibles : appelé APRÈS la fin de l'animation de dévoilement. */
  startPlayback: () => void;
  stop: () => void;
}

export interface ReelActions {
  onCover: (id: string) => void;
  onMove: (id: string, delta: -1 | 1) => void;
  onRemove: (id: string) => void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...c: Array<Node | string>) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...c);
  return e;
}

export async function buildReel(records: MediaRecord[], label: string, urls: UrlScope, pre: Preloader, focusId: string | null, actions: ReelActions): Promise<ReelResult> {
  const zone = el('section', { class: 'media', 'aria-label': `Médias — ${label}` });
  if (records.length === 0) {
    zone.append(el('div', { class: 'media__empty' }, 'Aucun média'));
    return { zone, current: () => 0, afterAttach: () => {}, startPlayback: () => {}, stop: () => {} };
  }
  const stops: Array<() => void> = [];
  const cover = records.findIndex((r) => r.cover);
  const reel = el('div', { class: 'reel', 'data-testid': 'reel', tabindex: '0', role: 'group', 'aria-roledescription': 'carrousel', 'aria-label': 'Médias du mois' });
  const slides: HTMLElement[] = [];
  const videos: Array<HTMLVideoElement | null> = [];
  const notice = el('p', { class: 'reel__notice', role: 'status', 'data-testid': 'reel-notice', hidden: '' });

  // Décodage de TOUTES les images du mois avant la moindre insertion.
  const built = await Promise.all(
    records.map(async (r, i) => {
      const alt = r.caption || `${label} — média ${i + 1}`;
      const slide = el('div', { class: 'reel__slide', 'data-id': r.id, 'data-kind': r.kind });
      const p = i === cover || (cover < 0 && i === 0) ? pre.cover(r, alt) : null;
      const still = async (blob: Blob): Promise<HTMLImageElement | null> => {
        if (p && (r.kind === 'photo' ? r.blob : r.poster) === blob) return (await p.img) ?? (await decoded(p.url, alt).catch(() => null));
        return decoded(urls.url(blob), alt).catch(() => null);
      };
      if (r.kind === 'photo') {
        const img = await still(r.blob);
        slide.append(img ?? el('div', { class: 'media__empty' }, 'Cette image n’a pas pu être lue.'));
        videos.push(null);
      } else {
        let poster = r.poster;
        if (!poster) poster = await extractPoster(r.blob).catch(() => null); // média de séance : poster en mémoire seulement
        const v = el('video', { class: 'reel__video', muted: '', playsinline: '', loop: '', preload: 'metadata', 'aria-label': alt, 'data-testid': 'reel-video' });
        v.muted = true;
        v.defaultMuted = true;
        v.playsInline = true;
        v.controls = false;
        if (poster) {
          const purl = poster === r.poster ? (p?.url ?? urls.url(poster)) : urls.url(poster);
          // Le poster est décodé avant affichage ; l'élément <video> le reprend (même URL, déjà en cache).
          await (p && purl === p.url ? p.img : decoded(purl, alt).catch(() => null));
          v.poster = purl;
        }
        v.src = urls.url(r.blob);
        const stop = watchPlayback(v, (why: FallbackReason) => fallback(v, why, poster, urls));
        stops.push(stop);
        v.addEventListener('click', () => (v.paused ? void v.play().catch(() => {}) : v.pause()));
        slide.append(v);
        videos.push(v);
      }
      return slide;
    }),
  );
  slides.push(...built);
  reel.append(...slides);

  function fallback(v: HTMLVideoElement, why: FallbackReason, poster: Blob | null, scope: UrlScope) {
    v.pause();
    if (poster) {
      const img = el('img', { class: 'media__img', alt: v.getAttribute('aria-label') ?? '', src: scope.url(poster), 'data-fallback': why });
      v.replaceWith(img);
    }
    notice.hidden = false;
    notice.textContent = fallbackMessage(why);
  }

  const n = records.length;
  const counter = el('div', { class: 'reel__counter media__badge', 'data-testid': 'reel-counter', 'aria-live': 'polite' }, counterText(startIndex(records, focusId), n));
  let cur = startIndex(records, focusId);
  const tools = el('div', { class: 'reel__tools' });
  const mk = (txt: string, aria: string, tid: string, fn: () => void) => {
    const b = el('button', { type: 'button', class: 'tool', 'aria-label': aria, 'data-testid': tid }, txt);
    b.addEventListener('click', fn);
    return b;
  };
  const coverBtn = mk('☆', 'Définir comme couverture', 'tool-cover', () => actions.onCover(records[cur].id));
  const left = mk('←', 'Déplacer vers la gauche', 'tool-left', () => actions.onMove(records[cur].id, -1));
  const right = mk('→', 'Déplacer vers la droite', 'tool-right', () => actions.onMove(records[cur].id, 1));
  let armed = false;
  const del = mk('Retirer', 'Retirer ce média', 'tool-remove', () => {
    if (!armed) {
      armed = true;
      del.textContent = 'Confirmer ?';
      setTimeout(() => ((armed = false), (del.textContent = 'Retirer')), 4000);
      return;
    }
    actions.onRemove(records[cur].id);
  });
  tools.append(coverBtn, left, right, del);

  const sync = () => {
    counter.textContent = counterText(cur, n);
    caption.textContent = records[cur].caption;
    caption.hidden = !records[cur].caption;
    const r = records[cur];
    coverBtn.textContent = r.cover ? '★' : '☆';
    coverBtn.setAttribute('aria-pressed', String(r.cover));
    coverBtn.setAttribute('aria-label', r.cover ? 'Couverture du mois' : 'Définir comme couverture');
    left.disabled = cur === 0;
    right.disabled = cur === n - 1;
    reel.dataset.index = String(cur);
  };

  // Vidéos : autoplay MUET, seulement si visible (IntersectionObserver), jamais de son.
  // Pas de lecture pendant le dévoilement : on montre le poster, la lecture démarre à la fin (startPlayback).
  let allowPlay = false;
  const visible = new Set<HTMLVideoElement>();
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const v = e.target as HTMLVideoElement;
        if (e.isIntersecting && e.intersectionRatio >= 0.6) {
          visible.add(v);
          if (allowPlay) void v.play().catch(() => {});
        } else {
          visible.delete(v);
          v.pause();
        }
      }
    },
    { root: reel, threshold: [0, 0.6] },
  );
  for (const v of videos) if (v) io.observe(v);
  stops.push(() => io.disconnect());

  let ready = false;
  reel.addEventListener(
    'scroll',
    () => {
      if (!ready) return;
      const i = indexFromScroll(reel.scrollLeft, reel.clientWidth, n);
      if (i === cur) return;
      cur = i;
      sync();
      if (n > 1 && (i === 0 || i === n - 1)) navigator.vibrate?.(12); // fin de course : un tic court
    },
    { passive: true },
  );

  const caption = el('p', { class: 'media__caption', 'data-testid': 'reel-caption' });
  zone.append(reel, counter, notice, tools);
  zone.append(caption);
  sync();
  return {
    zone,
    current: () => clampIndex(cur, n),
    afterAttach: () => {
      reel.style.scrollBehavior = 'auto';
      reel.scrollLeft = cur * reel.clientWidth;
      ready = true;
    },
    startPlayback: () => {
      allowPlay = true;
      for (const v of visible) void v.play().catch(() => {});
    },
    stop: () => stops.forEach((s) => s()),
  };
}
