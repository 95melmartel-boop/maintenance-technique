/**
 * Masquage rapide : un geste (double tape à deux doigts) → écran neutre (un calendrier vierge, d'apparence banale),
 * l'app est reverrouillée : le retour se fait uniquement par le code PIN (toucher « Aujourd'hui » fait apparaître le clavier).
 */
import type { Lock } from '../lock/lock.ts';

const DAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

/** Deux tapes à deux doigts, chacune brève, séparées de moins de 600 ms. */
export class DoubleTwoFingerTap {
  private start = 0;
  private max = 0;
  private last = 0;
  constructor(private readonly onTrigger: () => void) {}
  down(touches: number, t: number): void {
    if (touches === 1 && this.max === 0) this.start = t;
    this.max = Math.max(this.max, touches);
  }
  up(touches: number, t: number): void {
    if (touches > 0) return;
    const tap = this.max === 2 && t - this.start < 350;
    this.max = 0;
    if (!tap) {
      this.last = 0;
      return;
    }
    if (this.last && t - this.last < 600) {
      this.last = 0;
      this.onTrigger();
    } else this.last = t;
  }
}

export function mountQuickHide(lock: Lock | null): { hide: () => void } {
  let decoy: HTMLElement | null = null;
  const title = document.title;

  const build = (): HTMLElement => {
    const now = new Date();
    const first = (new Date(now.getFullYear(), now.getMonth(), 1).getDay() + 6) % 7;
    const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const cells = Array.from({ length: Math.ceil((first + days) / 7) * 7 }, (_, i) => (i >= first && i < first + days ? String(i - first + 1) : ''));
    const el = document.createElement('div');
    el.className = 'decoy';
    el.setAttribute('data-testid', 'decoy');
    el.innerHTML =
      `<h2 class="decoy__title">${now.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}</h2>` +
      `<table class="decoy__grid"><thead><tr>${DAYS.map((d) => `<th>${d}</th>`).join('')}</tr></thead><tbody>` +
      Array.from({ length: cells.length / 7 }, (_, r) => `<tr>${cells.slice(r * 7, r * 7 + 7).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('') +
      `</tbody></table><button type="button" class="decoy__today" data-testid="decoy-today">Aujourd’hui</button>`;
    el.querySelector('.decoy__today')!.addEventListener('click', () => reveal());
    return el;
  };

  /** Fait apparaître le clavier du code (le verrou est déjà posé dessous) ; sans verrou (build de test seulement), retire l'écran. */
  const reveal = () => {
    decoy?.remove();
    decoy = null;
    document.title = title;
  };

  const hide = () => {
    document.dispatchEvent(new Event('cb-hide')); // ferme les panneaux ouverts
    document.querySelectorAll('video').forEach((v) => v.pause());
    lock?.lock();
    if (decoy) return;
    decoy = build();
    document.body.append(decoy);
    document.title = 'Calendrier';
  };

  const g = new DoubleTwoFingerTap(hide);
  addEventListener('touchstart', (e) => g.down(e.touches.length, e.timeStamp), { passive: true, capture: true });
  addEventListener('touchend', (e) => g.up(e.touches.length, e.timeStamp), { passive: true, capture: true });
  addEventListener('touchcancel', (e) => g.up(e.touches.length, e.timeStamp), { passive: true, capture: true });
  return { hide };
}
