import type { Lock } from '../lock/lock.ts';

interface InstallEvent extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** Menu ⋯ (en haut à droite) : des rubriques claires, un libellé par action. */
export interface ExtraItem {
  label: string;
  testid: string;
  run: () => void | Promise<void>;
}
export interface ToolGroup {
  title: string;
  items: ExtraItem[];
  /** Entrées du verrou à ajouter à cette rubrique. */
  lock?: Array<'change' | 'lock'>;
  /** Entrée d'installation (Chrome Android) : n'apparaît que si Chrome la propose. */
  install?: boolean;
}

export function mountTools(lock: Lock | null, flash: (text: string) => void, groups: ToolGroup[] = []): { el: HTMLElement } {
  const wrap = document.createElement('div');
  wrap.className = 'tools';
  wrap.setAttribute('data-testid', 'tools');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tools__btn';
  btn.setAttribute('aria-label', 'Menu et réglages');
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('data-testid', 'tools-btn');
  btn.textContent = '⋯';
  const menu = document.createElement('div');
  menu.className = 'tools__menu';
  menu.hidden = true;
  menu.setAttribute('data-testid', 'tools-menu');
  wrap.append(btn, menu);

  const close = () => {
    menu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  };
  const item = (parent: HTMLElement, label: string, testid: string, run: () => void | Promise<void>) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.setAttribute('data-testid', testid);
    b.addEventListener('click', () => {
      close();
      void run();
    });
    parent.append(b);
    return b;
  };
  btn.addEventListener('click', () => {
    menu.hidden = !menu.hidden;
    btn.setAttribute('aria-expanded', String(!menu.hidden));
  });
  document.addEventListener('pointerdown', (e) => {
    if (!wrap.contains(e.target as Node)) close();
  });

  // Installation (Chrome Android) : le bouton n'apparaît que si Chrome propose l'installation.
  let deferred: InstallEvent | null = null;
  let install: HTMLButtonElement | null = null;

  for (const g of groups) {
    const sec = document.createElement('div');
    sec.className = 'tools__group';
    sec.setAttribute('role', 'group');
    const t = document.createElement('p');
    t.className = 'tools__title';
    t.textContent = g.title;
    sec.setAttribute('aria-label', g.title);
    sec.append(t);
    for (const x of g.items) item(sec, x.label, x.testid, x.run);
    if (lock) {
      for (const k of g.lock ?? []) {
        if (k === 'change') {
          item(sec, 'Changer le code', 'tools-change-pin', async () => {
            if ((await lock.changeCode()) === 'ok') flash('Votre nouveau code est enregistré.');
          });
        } else item(sec, 'Verrouiller maintenant', 'tools-lock-now', () => lock.lock());
      }
    }
    if (g.install) {
      install = item(sec, 'Installer l’app', 'tools-install', async () => {
        const ev = deferred;
        deferred = null;
        if (install) install.hidden = true;
        if (ev) await ev.prompt();
      });
      install.hidden = true;
    }
    menu.append(sec);
  }
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallEvent;
    if (install) install.hidden = false;
  });
  addEventListener('appinstalled', () => {
    deferred = null;
    if (install) install.hidden = true;
  });
  return { el: wrap };
}

/** Bandeau « Nouvelle version disponible » : la mise à jour est appliquée à la demande, sans toucher aux médias. */
export function showUpdateBanner(apply: () => void): void {
  if (document.querySelector('[data-testid=update-banner]')) return;
  const b = document.createElement('div');
  b.className = 'update';
  b.setAttribute('role', 'status');
  b.setAttribute('data-testid', 'update-banner');
  const t = document.createElement('span');
  t.textContent = 'Nouvelle version disponible.';
  const go = document.createElement('button');
  go.type = 'button';
  go.textContent = 'Mettre à jour';
  go.setAttribute('data-testid', 'update-apply');
  go.addEventListener('click', () => {
    go.disabled = true;
    apply();
  });
  const later = document.createElement('button');
  later.type = 'button';
  later.textContent = 'Plus tard';
  later.addEventListener('click', () => b.remove());
  b.append(t, go, later);
  document.body.append(b);
}

/** Message bref (confirmations), même style que les autres notes. */
export function flashNote(text: string): void {
  const n = document.createElement('p');
  n.className = 'notice';
  n.setAttribute('role', 'status');
  n.setAttribute('data-testid', 'flash-note');
  n.textContent = text;
  n.addEventListener('click', () => n.remove());
  document.body.append(n);
  setTimeout(() => n.remove(), 4000);
}
