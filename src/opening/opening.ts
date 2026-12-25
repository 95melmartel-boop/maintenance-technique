/**
 * Ouverture « le cœur qui explose » (§2 quater). SVG + CSS (WAAPI), transform et opacity uniquement, sans son.
 *
 * Chronologie (ms depuis le début de l'animation ; total ≤ 5 000) :
 *    0 – 350   la page du logo s'efface, le cœur reste seul
 *    0 – 800   2 pulsations
 *  800 – 1 700 le cœur gonfle (tension)
 * 1 700        explosion : éclats de cœurs et de paillettes, flash bref, vibration forte
 * 1 850 – 4 300 message (fondu 300 ms, ~2,5 s affiché)
 * 4 300 – 4 800 l'écran d'annonce se retire : la couverture (déjà décodée dessous) se dévoile
 * Touchable à tout moment pour passer. prefers-reduced-motion : cœur + message en fondu, sans explosion.
 */
export const EASE = 'cubic-bezier(.22,.61,.36,1)';
export const TIMELINE = { fadePage: 350, pulses: 800, swell: 900, burst: 1700, messageIn: 1850, messageOut: 4300, reveal: 500 } as const;
export const TOTAL_MS = TIMELINE.messageOut + TIMELINE.reveal;
const REDUCED = { message: 3000, fade: 250 };

const HEART = 'M256 352c-6 0-60-36-80-66-16-24-12-56 14-66 20-8 44 0 66 26 22-26 46-34 66-26 26 10 30 42 14 66-20 30-74 66-80 66z';
const SMALL_HEART = 'M12 21s-7.5-4.6-9.5-9.2C1 8 3 4.5 6.5 4.5c2 0 4 1.2 5.5 3.1 1.5-1.9 3.5-3.1 5.5-3.1 3.5 0 5.5 3.5 4 7.3C19.5 16.4 12 21 12 21z';
const STAR = 'M12 0l2 10 10 2-10 2-2 10-2-10L0 12l10-2z';

export type OpeningState = 'loading' | 'playing' | 'done';

export interface Hooks {
  /** La couverture se dévoile : `ms` = durée du retrait de l'écran d'annonce. */
  onReveal: (ms: number) => void;
}

export interface PlayOptions {
  /** Mention sous le message (« ♥ de lui » / « ♥ d'elle ») pour un message personnel du partenaire. */
  sign?: string;
  /** Rejeu depuis la couverture : l'écran d'annonce apparaît d'abord en fondu. */
  replay?: boolean;
}

const prefersReduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Opening {
  private skipped = false;
  private wake: (() => void) | null = null;
  private anims: Animation[] = [];
  private extra: HTMLElement[] = [];
  state: OpeningState = 'loading';

  constructor(private readonly el: HTMLElement) {
    this.set('loading');
    el.addEventListener('pointerdown', () => this.skip());
    addEventListener('keydown', (e) => {
      if (this.state === 'playing' && (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape')) this.skip();
    });
  }

  private set(s: OpeningState) {
    this.state = s;
    document.documentElement.dataset.opening = s;
  }

  /** Touché pour passer : tout s'arrête, l'écran d'annonce se retire vite. */
  skip(): void {
    if (this.state !== 'playing' || this.skipped) return;
    this.skipped = true;
    this.wake?.();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((res) => {
      const t = setTimeout(done, ms);
      const self = this;
      function done() {
        clearTimeout(t);
        self.wake = null;
        res();
      }
      this.wake = done;
    });
  }

  private anim(target: Element, frames: Keyframe[], opts: KeyframeAnimationOptions): Animation {
    const a = target.animate(frames, { fill: 'both', easing: EASE, ...opts });
    this.anims.push(a);
    return a;
  }

  private reset() {
    for (const a of this.anims) a.cancel();
    this.anims = [];
    for (const e of this.extra) e.remove();
    this.extra = [];
    this.el.querySelector<HTMLElement>('.sp__beat')?.removeAttribute('hidden');
    this.el.style.opacity = '';
  }

  private build(tag: 'div' | 'p', cls: string): HTMLElement {
    const e = document.createElement(tag);
    e.className = cls;
    this.el.append(e);
    this.extra.push(e);
    return e;
  }

  async play(message: string, hooks: Hooks, opts: PlayOptions = {}): Promise<void> {
    const el = this.el;
    this.reset();
    this.skipped = false;
    el.hidden = false;
    this.set('playing');
    const reduced = prefersReduced();
    let revealed = false;
    const reveal = (ms: number) => {
      if (revealed) return;
      revealed = true;
      hooks.onReveal(ms);
    };

    const logo = el.querySelector<SVGElement>('.sp__logo')!;
    const page = el.querySelector<SVGElement>('.sp__pagegrp')!;
    const beat = el.querySelector<SVGElement>('.sp__beat')!;
    if (opts.replay) {
      await this.anim(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 180 }).finished;
      el.style.opacity = '1';
    }

    // --- Le cœur du logo : même position, même taille ; copie agrandie (nette) qui prend le relais du cœur de l'image ---
    const r = logo.getBoundingClientRect();
    const vw = innerWidth;
    const W = Math.min(vw * 1.5, 760);
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const s0 = r.width / W;
    const sMax = (vw * 1.5) / (0.3125 * W);
    const box = this.build('div', 'sp__heart');
    box.style.cssText = `width:${W}px;height:${W}px;left:${cx - W / 2}px;top:${cy - W / 2}px;transform:scale(${s0})`;
    box.innerHTML = `<svg viewBox="0 0 512 512" width="100%" height="100%"><defs><radialGradient id="sp-h2" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#ff4b5c"/><stop offset=".6" stop-color="#d90f2b"/><stop offset="1" stop-color="#8e0618"/></radialGradient></defs><path d="${HEART}" fill="url(#sp-h2)"/><ellipse cx="214" cy="246" rx="14" ry="9" fill="#fff" opacity=".35" transform="rotate(-30 214 246)"/></svg>`;
    beat.setAttribute('hidden', '');
    beat.style.display = 'none';

    const msg = this.build('p', 'sp__msg');
    msg.textContent = message;
    msg.style.opacity = '0';
    const sign = document.createElement('span');
    sign.className = 'sp__sign';
    sign.textContent = opts.sign ?? '♥';
    if (opts.sign) sign.dataset.personal = '1';
    msg.append(sign);

    const finishNow = async () => {
      reveal(200);
      await this.anim(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'linear' }).finished;
    };

    if (reduced) {
      this.anim(page, [{ opacity: 1 }, { opacity: 0 }], { duration: REDUCED.fade });
      box.style.transform = `scale(${s0})`;
      await this.sleep(REDUCED.fade);
      if (!this.skipped) {
        this.anim(msg, [{ opacity: 0 }, { opacity: 1 }], { duration: REDUCED.fade });
        await this.sleep(REDUCED.message);
      }
      if (this.skipped) await finishNow();
      else {
        reveal(REDUCED.fade);
        await this.anim(el, [{ opacity: 1 }, { opacity: 0 }], { duration: REDUCED.fade, easing: 'linear' }).finished;
      }
    } else {
      this.anim(page, [{ opacity: 1 }, { opacity: 0 }], { duration: TIMELINE.fadePage });
      // 2 pulsations
      const k = (s: number) => `scale(${s0 * s})`;
      this.anim(
        box,
        [
          { transform: k(1), offset: 0 },
          { transform: k(1.2), offset: 0.12 },
          { transform: k(1), offset: 0.26 },
          { transform: k(1.12), offset: 0.38 },
          { transform: k(1), offset: 0.5 },
          { transform: k(1.22), offset: 0.62 },
          { transform: k(1), offset: 0.76 },
          { transform: k(1.14), offset: 0.88 },
          { transform: k(1), offset: 1 },
        ],
        { duration: TIMELINE.pulses, easing: 'ease-in-out' },
      );
      await this.sleep(TIMELINE.pulses);
      if (!this.skipped) {
        // Gonflement en tension : accélération + léger tremblement.
        this.anim(
          box,
          [
            { transform: k(1), offset: 0 },
            { transform: `scale(${s0 + (sMax - s0) * 0.35}) rotate(-0.8deg)`, offset: 0.5 },
            { transform: `scale(${s0 + (sMax - s0) * 0.7}) rotate(0.8deg)`, offset: 0.8 },
            { transform: `scale(${sMax}) rotate(-0.4deg)`, offset: 1 },
          ],
          { duration: TIMELINE.burst - TIMELINE.pulses, easing: 'cubic-bezier(.55,0,.9,.45)' },
        );
        await this.sleep(TIMELINE.burst - TIMELINE.pulses);
      }
      if (!this.skipped) {
        // Explosion.
        navigator.vibrate?.([60, 30, 110]);
        this.anim(box, [{ opacity: 1 }, { opacity: 0 }], { duration: 90, easing: 'linear' });
        const flash = this.build('div', 'sp__flash');
        this.anim(flash, [{ opacity: 0 }, { opacity: 0.9, offset: 0.25 }, { opacity: 0 }], { duration: 260, easing: 'linear' });
        this.shards(cx, cy + r.width * (34 / 512));
        this.anim(msg, [{ opacity: 0, transform: 'translateY(8px) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 300, delay: TIMELINE.messageIn - TIMELINE.burst });
        await this.sleep(TIMELINE.messageOut - TIMELINE.burst - 300);
      }
      if (!this.skipped) {
        this.anim(msg, [{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: 'linear' });
        await this.sleep(300);
      }
      if (this.skipped) await finishNow();
      else {
        reveal(TIMELINE.reveal);
        await this.anim(el, [{ opacity: 1 }, { opacity: 0 }], { duration: TIMELINE.reveal, easing: 'cubic-bezier(.4,0,.6,1)' }).finished;
      }
    }

    this.reset();
    beat.style.display = '';
    el.hidden = true;
    this.set('done');
  }

  /** Éclats : petits cœurs et paillettes projetés depuis le centre du cœur (transform + opacity). */
  private shards(x: number, y: number) {
    const holder = this.build('div', 'sp__shards');
    holder.style.cssText = `left:${x}px;top:${y}px`;
    const reach = Math.max(innerWidth, innerHeight) * 0.62;
    const colors = ['#ff4b5c', '#d90f2b', '#ff8fa3', '#ffd6dc', '#e9c46a', '#f4ede4'];
    const mk = (path: string, i: number, heart: boolean) => {
      const s = document.createElement('span');
      s.className = 'sp__shard';
      const size = heart ? 14 + Math.random() * 26 : 8 + Math.random() * 14;
      s.style.cssText = `width:${size}px;height:${size}px;margin:${-size / 2}px 0 0 ${-size / 2}px`;
      s.innerHTML = `<svg viewBox="0 0 24 24"><path d="${path}" fill="${heart ? colors[i % 4] : colors[3 + (i % 3)]}"/></svg>`;
      holder.append(s);
      const ang = (i / (heart ? 26 : 18)) * Math.PI * 2 + Math.random() * 0.5;
      const d = reach * (0.35 + Math.random() * 0.65);
      const tx = Math.cos(ang) * d;
      const ty = Math.sin(ang) * d;
      const rot = (Math.random() - 0.5) * 540;
      const dur = 750 + Math.random() * 450;
      this.anim(
        s,
        [
          { transform: 'translate(0,0) scale(.2) rotate(0deg)', opacity: 1 },
          { transform: `translate(${tx * 0.75}px,${ty * 0.75}px) scale(1) rotate(${rot * 0.6}deg)`, opacity: 1, offset: 0.55 },
          { transform: `translate(${tx}px,${ty + 60}px) scale(${heart ? 0.7 : 0.1}) rotate(${rot}deg)`, opacity: 0 },
        ],
        { duration: dur, easing: 'cubic-bezier(.15,.7,.3,1)' },
      );
    };
    for (let i = 0; i < 26; i++) mk(SMALL_HEART, i, true);
    for (let i = 0; i < 18; i++) mk(STAR, i, false);
  }
}
