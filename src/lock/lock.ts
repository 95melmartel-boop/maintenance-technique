import { afterFailure, makeRecord, remainingMs, shouldRelock, verifyPin, type AttemptState, type LockRecord, type LockSettings } from './logic.ts';
import { loadAttempts, loadRecord, saveAttempts, saveRecord } from './store.ts';

/** Même logo que l'écran d'ouverture (index.html), avec des identifiants de dégradés propres à chaque copie. */
function logoSvg(id: string, cls: string): string {
  return `<svg class="${cls}" viewBox="0 0 512 512" width="96" height="96" aria-hidden="true"><defs>
<radialGradient id="${id}-bg" cx="50%" cy="40%" r="75%"><stop offset="0" stop-color="#2a1218"/><stop offset="1" stop-color="#0e0709"/></radialGradient>
<linearGradient id="${id}-pg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbf4ee"/><stop offset="1" stop-color="#efe2d8"/></linearGradient>
<radialGradient id="${id}-ht" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#ff4b5c"/><stop offset=".6" stop-color="#d90f2b"/><stop offset="1" stop-color="#8e0618"/></radialGradient></defs>
<g><rect width="512" height="512" fill="url(#${id}-bg)"/><rect x="136" y="150" width="240" height="226" rx="26" fill="url(#${id}-pg)"/>
<path d="M136 176a26 26 0 0 1 26-26h188a26 26 0 0 1 26 26v28H136z" fill="#b30c25"/>
<rect x="186" y="128" width="18" height="48" rx="9" fill="#e9d9cc" stroke="#0e0709" stroke-width="4"/><rect x="308" y="128" width="18" height="48" rx="9" fill="#e9d9cc" stroke="#0e0709" stroke-width="4"/></g>
<g class="lk__beat"><path d="M256 352c-6 0-60-36-80-66-16-24-12-56 14-66 20-8 44 0 66 26 22-26 46-34 66-26 26 10 30 42 14 66-20 30-74 66-80 66z" fill="url(#${id}-ht)"/>
<ellipse cx="214" cy="246" rx="14" ry="9" fill="#fff" opacity=".35" transform="rotate(-30 214 246)"/></g></svg>`;
}

interface CheckResult {
  ok: boolean;
  msg?: string;
  /** Attente imposée (ms) avant le prochain essai. */
  wait?: number;
}
interface AskOptions {
  title: string;
  /** Nombre de chiffres attendu (validation automatique à la dernière touche) ; null = 4 à 6, bouton « OK ». */
  length: number | null;
  cancelable: boolean;
  check: (code: string) => Promise<CheckResult>;
  initialWait?: () => number;
}

const MAX_VARIABLE = 6;
const MIN_VARIABLE = 4;

export class Lock {
  readonly el: HTMLElement;
  readonly privacy: HTMLElement;
  private panel: HTMLElement;
  private record: LockRecord;
  private attempts: AttemptState;
  private locked = false;
  private hiddenAt: number | null = null;
  private waiters: Array<() => void> = [];
  private abort: (() => void) | null = null;

  constructor(private readonly settings: LockSettings) {
    this.record = loadRecord(settings.record);
    this.attempts = loadAttempts();

    this.privacy = document.createElement('div');
    this.privacy.className = 'privacy';
    this.privacy.setAttribute('data-testid', 'privacy');
    this.privacy.setAttribute('aria-hidden', 'true');
    this.privacy.innerHTML = logoSvg('pv', 'privacy__logo');

    this.el = document.createElement('div');
    this.el.className = 'lock';
    this.el.setAttribute('data-testid', 'lock');
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');
    this.el.setAttribute('aria-label', 'Code de verrouillage');
    this.panel = document.createElement('div');
    this.panel.className = 'lock__panel';
    this.el.append(this.panel);
    document.body.append(this.el, this.privacy);

    // Écran neutre IMMÉDIAT dès que la page passe en arrière-plan (avant la miniature du sélecteur d'applications).
    const away = () => {
      this.privacy.classList.add('on');
      this.hiddenAt ??= Date.now();
    };
    const back = () => {
      const t = this.hiddenAt;
      this.hiddenAt = null;
      if (t !== null && shouldRelock(t, Date.now(), this.settings.delaySeconds)) this.lock();
      this.privacy.classList.remove('on');
    };
    document.addEventListener('visibilitychange', () => (document.visibilityState === 'hidden' ? away() : back()));
    addEventListener('pagehide', away);
    addEventListener('freeze', away);
    addEventListener('pageshow', (e) => {
      if ((e as PageTransitionEvent).persisted) back();
    });
    if (document.visibilityState === 'hidden') this.privacy.classList.add('on');
    this.lock();
  }

  get isLocked(): boolean {
    return this.locked;
  }

  /** Résolu quand l'app est déverrouillée (tout de suite si elle l'est déjà). */
  unlocked(): Promise<void> {
    return this.locked ? new Promise((r) => this.waiters.push(r)) : Promise.resolve();
  }

  /** Remet le verrou (retour d'arrière-plan, bouton « Verrouiller maintenant »). */
  lock(): void {
    this.abort?.();
    this.locked = true;
    this.el.classList.add('on');
    document.documentElement.dataset.locked = '1';
    void this.runUnlock();
  }

  private async runUnlock(): Promise<void> {
    const code = await this.ask({
      title: 'Entrez votre code',
      length: this.record.length,
      cancelable: false,
      check: (c) => this.checkPin(c),
      initialWait: () => remainingMs(this.attempts, Date.now()),
    });
    if (code === null) return; // interrompu par un nouveau verrouillage : celui-ci reprend la main
    this.locked = false;
    this.el.classList.remove('on');
    delete document.documentElement.dataset.locked;
    this.panel.replaceChildren();
    for (const w of this.waiters.splice(0)) w();
  }

  private async checkPin(code: string): Promise<CheckResult> {
    const wait = remainingMs(this.attempts, Date.now());
    if (wait > 0) return { ok: false, wait };
    if (await verifyPin(code, this.record)) {
      this.attempts = { fails: 0, until: 0 };
      saveAttempts(this.attempts);
      return { ok: true };
    }
    this.attempts = afterFailure(this.attempts, Date.now());
    saveAttempts(this.attempts);
    const w = remainingMs(this.attempts, Date.now());
    return w ? { ok: false, wait: w } : { ok: false, msg: 'Code incorrect' };
  }

  /** Changer le code depuis l'app : ancien code, nouveau, confirmation. Résout 'ok' ou 'cancel'. */
  async changeCode(): Promise<'ok' | 'cancel'> {
    if (this.locked) return 'cancel';
    this.el.classList.add('on');
    try {
      const old = await this.ask({
        title: 'Code actuel',
        length: this.record.length,
        cancelable: true,
        check: (c) => this.checkPin(c),
        initialWait: () => remainingMs(this.attempts, Date.now()),
      });
      if (old === null) return 'cancel';
      const next = await this.ask({ title: 'Nouveau code (4 à 6 chiffres)', length: null, cancelable: true, check: async () => ({ ok: true }) });
      if (next === null) return 'cancel';
      const again = await this.ask({
        title: 'Confirmez le nouveau code',
        length: next.length,
        cancelable: true,
        check: async (c) => (c === next ? { ok: true } : { ok: false, msg: 'Les deux codes sont différents' }),
      });
      if (again === null) return 'cancel';
      this.record = await makeRecord(next);
      saveRecord(this.record);
      return 'ok';
    } finally {
      if (!this.locked) {
        this.el.classList.remove('on');
        this.panel.replaceChildren();
      }
    }
  }

  /** Affiche un clavier numérique ; résout avec le code accepté, ou null (annulé / remplacé). */
  private ask(o: AskOptions): Promise<string | null> {
    this.abort?.();
    const max = o.length ?? MAX_VARIABLE;
    const dots = Array.from({ length: max }, () => '<i class="lk__dot"></i>').join('');
    const key = (k: string, label: string, cls = '', aria = '') =>
      `<button type="button" class="lk__key ${cls}" data-key="${k}" data-testid="key-${k}"${aria ? ` aria-label="${aria}"` : ''}>${label}</button>`;
    const left = o.length === null ? key('ok', 'OK', 'lk__key--txt', 'Valider') : o.cancelable ? key('cancel', 'Annuler', 'lk__key--txt') : '<span></span>';
    this.panel.innerHTML =
      `<div class="lk__logo" aria-hidden="true">${logoSvg('lk', 'lk__svg')}</div>` +
      `<p class="lk__title" data-testid="lock-title">${o.title}</p>` +
      `<div class="lk__dots" data-testid="lock-dots" role="img" aria-label="Chiffres saisis">${dots}</div>` +
      `<p class="lk__msg" data-testid="lock-msg" role="status" aria-live="polite"></p>` +
      `<div class="lk__pad">` +
      ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => key(d, d)).join('') +
      left +
      key('0', '0') +
      key('back', '⌫', 'lk__key--txt', 'Effacer') +
      `</div>` +
      (o.length === null && o.cancelable ? `<button type="button" class="lk__cancel" data-key="cancel" data-testid="key-cancel">Annuler</button>` : '');

    const dotEls = Array.from(this.panel.querySelectorAll<HTMLElement>('.lk__dot'));
    const msg = this.panel.querySelector<HTMLElement>('.lk__msg')!;
    const keys = Array.from(this.panel.querySelectorAll<HTMLButtonElement>('button'));
    const dotsBox = this.panel.querySelector<HTMLElement>('.lk__dots')!;
    const ok = this.panel.querySelector<HTMLButtonElement>('[data-key=ok]');
    let digits = '';
    let busy = false;
    let ticking: ReturnType<typeof setInterval> | null = null;

    const paint = () => {
      dotEls.forEach((d, i) => d.classList.toggle('on', i < digits.length));
      dotsBox.dataset.count = String(digits.length);
      if (ok) ok.disabled = digits.length < MIN_VARIABLE || busy;
    };
    const setDisabled = (v: boolean) => keys.forEach((b) => b.dataset.key !== 'cancel' && (b.disabled = v));
    const stopTick = () => {
      if (ticking) clearInterval(ticking);
      ticking = null;
    };
    const countdown = (wait: number) => {
      stopTick();
      const end = Date.now() + wait;
      const show = () => {
        const left = Math.ceil((end - Date.now()) / 1000);
        if (left <= 0) {
          stopTick();
          msg.textContent = '';
          setDisabled(false);
          paint();
          return;
        }
        const t = left >= 60 ? `${Math.floor(left / 60)} min ${String(left % 60).padStart(2, '0')} s` : `${left} s`;
        msg.textContent = `Trop d’essais. Réessayez dans ${t}.`;
      };
      setDisabled(true);
      show();
      ticking = setInterval(show, 250);
    };

    return new Promise<string | null>((resolve) => {
      const finish = (v: string | null) => {
        stopTick();
        removeEventListener('keydown', onKey);
        if (this.abort === cancel) this.abort = null;
        resolve(v);
      };
      const cancel = () => finish(null);
      this.abort = cancel;

      const submit = async () => {
        if (busy || (o.length !== null && digits.length !== o.length) || digits.length < MIN_VARIABLE) return;
        busy = true;
        setDisabled(true);
        msg.textContent = '…';
        const code = digits;
        let r: CheckResult;
        try {
          r = await o.check(code);
        } catch {
          r = { ok: false, msg: 'Vérification impossible sur cet appareil.' };
        }
        if (this.abort !== cancel) return; // remplacé pendant la vérification
        busy = false;
        if (r.ok) return finish(code);
        digits = '';
        dotsBox.classList.remove('shake');
        void dotsBox.offsetWidth;
        dotsBox.classList.add('shake');
        navigator.vibrate?.([30, 40, 30]);
        msg.textContent = r.msg ?? '';
        if (r.wait) countdown(r.wait);
        else setDisabled(false);
        paint();
      };
      const press = (k: string) => {
        if (busy) return;
        if (k === 'cancel') return o.cancelable ? finish(null) : undefined;
        if (k === 'back') digits = digits.slice(0, -1);
        else if (k === 'ok') return void submit();
        else if (/^\d$/.test(k) && digits.length < max) {
          digits += k;
          navigator.vibrate?.(8);
        } else return;
        msg.textContent = msg.textContent === 'Code incorrect' ? '' : msg.textContent;
        paint();
        if (o.length !== null && digits.length === o.length) void submit();
      };
      const onKey = (e: KeyboardEvent) => {
        if (!this.el.classList.contains('on') || e.ctrlKey || e.metaKey || e.altKey) return;
        if (/^\d$/.test(e.key)) press(e.key);
        else if (e.key === 'Backspace') press('back');
        else if (e.key === 'Enter') press('ok');
        else if (e.key === 'Escape') press('cancel');
        else return;
        e.preventDefault();
      };
      addEventListener('keydown', onKey);
      for (const b of keys) b.addEventListener('click', () => press(b.dataset.key!));
      paint();
      const w = o.initialWait?.() ?? 0;
      if (w > 0) countdown(w);
    });
  }
}
