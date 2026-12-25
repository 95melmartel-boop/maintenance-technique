/**
 * E2E (Chromium headless, 407×885, tactile) — niveau 4 « Sans limite ».
 *   npx tsx tests/e2e/sanslimite.e2e.ts
 * Build de TEST de l'édition demo (Madame), verrou actif (PIN). Zéro requête hors origine.
 * Invisible par défaut ; activation personnelle avec confirmation ; ouvert seulement si les DEUX l'ont activé (réglage de l'autre
 * injecté en base, comme le ferait le fichier chiffré reçu) ; parcours ordonné avec passer / reculer ; tirage libre sans répétition ;
 * niveau 4 absent des cartes du jour et de l'extérieur ; désactivation immédiate ; masquage rapide.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { serve } from './lib.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SCRATCH = process.env.CB_E2E_DIR ?? '/tmp/claude-0/s/774113948898/scratchpad/e2e-sl';
const PIN = JSON.parse(readFileSync(join(ROOT, 'client.config.json'), 'utf8')).pin as string;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = createRequire(import.meta.url)('playwright') as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Page = any;

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const T = (id: string) => `[data-testid=${id}]`;
interface CardJson { id: string; texte: string; niveau: number; type?: string; etape?: number }
const content = (f: string): CardJson[] => JSON.parse(readFileSync(join(ROOT, 'content', 'jeux', `${f}.json`), 'utf8')).items;
const SL = content('qoa-sans-limite');
const LA = content('qoa-lieux-audacieux');
const SL_IDS = new Set([...SL, ...LA].map((c) => c.id));
const LA_IDS = new Set(LA.map((c) => c.id));
const NQ = SL.filter((c) => c.type === 'question').length;
const ACTIONS = SL.filter((c) => c.type === 'action');

async function enter(page: Page, code: string) {
  for (const d of code) await page.click(`[data-testid=key-${d}]`);
}
async function boot(page: Page, origin: string) {
  await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.lock.on', { timeout: 45_000 });
  await page.waitForSelector('html[data-ready="1"]', { timeout: 90_000 });
  await enter(page, PIN);
  await page.waitForSelector('html[data-opening="playing"]', { timeout: 10_000 });
  await page.mouse.click(200, 400);
  await page.waitForSelector('html[data-opening="done"]', { timeout: 15_000 });
  await page.waitForSelector(T('cover'));
}
const toJeux = async (p: Page) => {
  if (!(await p.isVisible(T('couple-panel')))) await p.click(T('open-couple'));
  await p.waitForSelector(T('couple-tab-jeux'));
  await p.click(T('couple-tab-jeux'));
  await p.waitForSelector(`${T('jeux-menu')}, ${T('jeux-game')}`);
  if (await p.isVisible(T('jeux-game'))) await p.click(T('jeu-back'));
  await p.waitForSelector(T('jeux-menu'));
};
const toR = async (p: Page) => {
  if (!(await p.isVisible(T('couple-panel')))) await p.click(T('open-couple'));
  await p.waitForSelector(T('couple-tab-reglages'));
  await p.click(T('couple-tab-reglages'));
  await p.waitForSelector(T('sl-box'));
};
async function reload(p: Page) {
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForSelector('.lock.on', { timeout: 45_000 });
  await p.waitForSelector('html[data-ready="1"]', { timeout: 90_000 });
  await enter(p, PIN);
  await p.waitForSelector(T('cover'), { timeout: 15_000 });
  await toJeux(p);
}
/** Modifie l'état des jeux en base (équivalent de ce que la réception du fichier chiffré de l'autre écrit). */
async function patchState(p: Page, patch: Record<string, unknown>) {
  await p.evaluate(async (pt: Record<string, unknown>) => {
    const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
    const cur = await new Promise<Record<string, any>>((r) => { const q = db.transaction('meta').objectStore('meta').get('jeux-state'); q.onsuccess = () => r((q.result ?? {}) as Record<string, any>); }); // eslint-disable-line @typescript-eslint/no-explicit-any
    const next = { ...cur };
    for (const [k, v] of Object.entries(pt)) next[k] = typeof v === 'object' && v !== null && !Array.isArray(v) ? { ...(cur[k] ?? {}), ...v } : v;
    await new Promise<void>((r) => { const t = db.transaction('meta', 'readwrite'); t.objectStore('meta').put(next, 'jeux-state'); t.oncomplete = () => r(); });
    db.close();
  }, patch);
}
const text = async (p: Page, sel: string): Promise<string> => (await p.textContent(sel)) ?? '';
const attr = (p: Page, sel: string, a: string): Promise<string> => p.getAttribute(sel, a);
const present = async (p: Page, sel: string) => (await p.locator(sel).count()) > 0;
async function twoFingerDoubleTap(p: Page) {
  const cdp = await p.context().newCDPSession(p);
  const pts = [{ x: 120, y: 300, id: 1 }, { x: 280, y: 320, id: 2 }];
  for (let i = 0; i < 2; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts });
    await p.waitForTimeout(60);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await p.waitForTimeout(120);
  }
}

async function main() {
  rmSync(SCRATCH, { recursive: true, force: true });
  mkdirSync(SCRATCH, { recursive: true });
  const b = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/build.ts'), '--couple=demo', '--edition=madame'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CB_TEST: '1', CB_BUILD_DIR: join(SCRATCH, 'build') } });
  if (b.status !== 0) throw new Error(`build : ${b.stdout}${b.stderr}`);
  const s = await serve(join(SCRATCH, 'build', 'demo-madame'));
  const origin = `http://127.0.0.1:${s.port}`;
  const browser = await chromium.launch();
  const outbound: string[] = [];
  const ctx = await browser.newContext({ viewport: { width: 407, height: 885 }, deviceScaleFactor: 1, hasTouch: true, serviceWorkers: 'block' });
  await ctx.route('**/*', (route: { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => {
    const u = route.request().url();
    if (u.startsWith(origin) || u.startsWith('blob:') || u.startsWith('data:')) return route.continue();
    outbound.push(u);
    return route.abort();
  });
  await ctx.addInitScript(() => {
    (globalThis as unknown as { __name: (f: unknown) => unknown }).__name = (f: unknown) => f;
    localStorage.setItem('cb-test-lock', '1');
  });
  const p = await ctx.newPage();
  const errors: string[] = [];
  p.on('pageerror', (e: Error) => { errors.push(e.message); console.log('pageerror:', e.message); });
  try {
    await boot(p, origin);
    await toJeux(p);

    // ---------- Invisible par défaut ----------
    check('par défaut : aucun jeu « Sans limite » dans le menu', !(await present(p, T('jeu-open-sl'))));
    await toR(p);
    check('par défaut : réglage « Niveau sans limite » désactivé', !(await p.isChecked(T('sl-toggle'))));
    await p.selectOption(T('piment-madame'), '3');
    await p.selectOption(T('piment-monsieur'), '3');
    await p.waitForFunction(() => (document.querySelector('[data-testid=piment-monsieur]') as HTMLSelectElement).value === '3');
    await toJeux(p);
    check('piment 3 des deux : toujours pas de niveau 4', !(await present(p, T('jeu-open-sl'))) && /Niveau utilisé : 3/.test(await text(p, T('piment-eff'))));
    await toR(p);

    // ---------- Activation personnelle avec confirmation ----------
    await p.check(T('sl-toggle'));
    await p.waitForSelector(T('sl-confirm'));
    const conf = await text(p, T('sl-confirm'));
    check('confirmation : adultes consentants, mot d’arrêt, on peut passer', /adultes/.test(conf) && /consentants/.test(conf) && /mot d’arrêt/.test(conf) && /passer/.test(conf));
    await p.click(T('sl-confirm-no'));
    check('annuler : reste désactivé', !(await p.isChecked(T('sl-toggle'))) && !(await present(p, T('sl-confirm'))));
    await p.check(T('sl-toggle'));
    await p.click(T('sl-confirm-yes'));
    await p.waitForFunction(() => (document.querySelector('[data-testid=sl-toggle]') as HTMLInputElement)?.checked === true && !document.querySelector('[data-testid=sl-confirm]'));
    check('activé chez moi seulement : niveau 4 toujours fermé (l’autre n’a rien activé)', /Niveau 4 inactif/.test(await text(p, T('sl-status'))));
    await toJeux(p);
    check('niveau 4 fermé dans le menu des jeux', !(await present(p, T('jeu-open-sl'))));
    await reload(p);
    await toR(p);
    check('réglage conservé après rechargement', await p.isChecked(T('sl-toggle')));
    await toJeux(p);
    check('niveau 4 toujours fermé après rechargement', !(await present(p, T('jeu-open-sl'))));

    // ---------- Les deux l'ont activé (réglage de l'autre reçu par canal chiffré, simulé en base) ----------
    await patchState(p, { sansLimite: { monsieur: true }, piment: { monsieur: 3, madame: 3 }, otherSynced: true, slStep: 98 });
    await reload(p);
    check('les deux activés : le jeu « Sans limite » apparaît', await present(p, T('jeu-open-sl')));
    await toR(p);
    check('niveau 4 actif annoncé', /Niveau 4 actif/.test(await text(p, T('sl-status'))));
    await toJeux(p);
    await p.click(T('jeu-open-sl'));
    await p.waitForSelector(T('sl'));
    check('modes Parcours et Tirage libre proposés', (await present(p, T('sl-mode-parcours'))) && (await present(p, T('sl-mode-libre'))));
    check('mot d’arrêt et « passer » rappelés', /mot d’arrêt/i.test(await text(p, T('sl-rules'))) && /passer/i.test(await text(p, T('sl-rules'))));
    await p.click(T('sl-mode-parcours'));
    await p.waitForSelector(T('sl-card'));
    check('parcours : reprend à l’étape enregistrée (98)', (await attr(p, T('sl-card'), 'data-etape')) === '98' && /Étape 98 \/ 100/.test(await text(p, T('sl-step'))));
    check('parcours : l’étape 98 est bien l’action 98 du fichier', (await attr(p, T('sl-card'), 'data-id')) === ACTIONS[97].id && (await text(p, T('sl-card'))) === ACTIONS[97].texte);
    await p.click(T('sl-back'));
    check('reculer : étape 97', (await attr(p, T('sl-card'), 'data-etape')) === '97' && (await attr(p, T('sl-card'), 'data-id')) === ACTIONS[96].id);
    await p.click(T('sl-pass'));
    check('passer : étape suivante, sans pénalité ni gage', (await attr(p, T('sl-card'), 'data-etape')) === '98' && !(await present(p, '[data-testid=qoa-gage]')));
    await p.click(T('sl-done'));
    check('fait : étape 99', (await attr(p, T('sl-card'), 'data-etape')) === '99');
    await p.click(T('sl-done'));
    check('étape 100 : « on continue à jouer ou on recommence ? »', (await attr(p, T('sl-card'), 'data-etape')) === '100' && /On continue à jouer, ou on recommence/.test(await text(p, T('sl-card'))));
    await p.click(T('sl-done'));
    await p.waitForSelector(T('sl-fin'));
    check('fin du parcours : continuer ou recommencer', /On continue à jouer, ou on recommence \?/.test(await text(p, T('sl-fin'))) && (await present(p, T('sl-fin-libre'))) && (await present(p, T('sl-fin-restart'))));
    await p.click(T('sl-fin-restart'));
    await p.waitForSelector(T('sl-card'));
    check('recommencer : étape 1', (await attr(p, T('sl-card'), 'data-etape')) === '1' && (await p.isDisabled(T('sl-back'))));

    // Ordre du parcours : 12 étapes consécutives
    let ordered = true;
    for (let i = 1; i <= 12; i++) {
      if ((await attr(p, T('sl-card'), 'data-id')) !== ACTIONS[i - 1].id) ordered = false;
      if (i < 12) await p.click(i % 2 ? T('sl-done') : T('sl-pass'));
    }
    check('parcours : les étapes 1 à 12 sortent dans l’ordre (fait ou passé)', ordered);
    check('étape enregistrée après rechargement', await (async () => { await p.waitForTimeout(400); await reload(p); await p.click(T('jeu-open-sl')); await p.click(T('sl-mode-parcours')); await p.waitForSelector(T('sl-card')); return (await attr(p, T('sl-card'), 'data-etape')) === '12'; })());
    check('aucun débordement horizontal à 407 px', await p.evaluate(() => { const r = document.querySelector('[data-testid=couple-panel]')!; return r.scrollWidth <= r.clientWidth + 1; }));

    // ---------- Tirage libre : questions sans répétition ----------
    await p.click(T('sl-to-libre'));
    await p.waitForSelector(T('sl-free-question'));
    const seen = new Set<string>();
    let dup = 0;
    for (let i = 0; i < NQ; i++) {
      await p.click(T('sl-free-question'));
      await p.waitForSelector(T('sl-card'));
      const id = await attr(p, T('sl-card'), 'data-id');
      if (seen.has(id) || !SL_IDS.has(id)) dup++;
      seen.add(id);
    }
    check('tirage libre : toutes les questions du fichier tirées, toutes différentes', seen.size === NQ && dup === 0, `${seen.size} distinctes, ${dup} doublon(s)`);
    await p.click(T('sl-free-question'));
    check('tirage suivant : un nouveau tour commence', await present(p, T('sl-cycle')));
    await p.click(T('sl-free-action'));
    check('tirage libre : action possible, passer en donne une autre', await (async () => { const a = await attr(p, T('sl-card'), 'data-id'); await p.click(T('sl-free-pass')); return (await attr(p, T('sl-card'), 'data-id')) !== a; })());

    // ---------- Niveau 4 absent des autres jeux ----------
    check('tirage libre : sélecteur de lieu privé, au choix', (await present(p, T('sl-lieu'))) && /personne ne peut vous voir/.test(await text(p, T('sl-lieu-box'))));
    await p.click(T('sl-lieu-random'));
    check('lieu au hasard : un lieu privé de la liste', (await p.inputValue(T('sl-lieu'))) !== '');

    // ---------- Lieux audacieux : réglage personnel, effectif seulement si les deux l'ont activé ----------
    await p.click(T('jeu-back'));
    await toR(p);
    check('lieux audacieux : désactivé par défaut', !(await p.isChecked(T('la-toggle'))) && /inactifs/.test(await text(p, T('la-status'))));
    await p.check(T('la-toggle'));
    await p.waitForSelector(T('la-confirm'));
    check('confirmation lieux audacieux : paroles seulement, lieux privés', /seulement/.test(await text(p, T('la-confirm'))) && /privés/.test(await text(p, T('la-confirm'))));
    await p.click(T('la-confirm-no'));
    check('annuler : reste désactivé', !(await p.isChecked(T('la-toggle'))));
    await p.check(T('la-toggle'));
    await p.click(T('la-confirm-yes'));
    await p.waitForFunction(() => (document.querySelector('[data-testid=la-toggle]') as HTMLInputElement)?.checked === true && !document.querySelector('[data-testid=la-confirm]'));
    check('activé chez moi seulement : toujours inactif', /inactifs/.test(await text(p, T('la-status'))));
    await patchState(p, { lieuxAudacieux: { monsieur: true } });
    await reload(p);
    await toR(p);
    check('les deux ont activé : lieux audacieux actifs', /actifs/.test(await text(p, T('la-status'))) && !/inactifs/.test(await text(p, T('la-status'))));
    await toJeux(p);
    await p.click(T('jeu-open-sl'));
    await p.click(T('sl-mode-libre'));
    const laSeen = new Set<string>();
    for (let i = 0; i < NQ + LA.filter((c) => c.type === 'question').length; i++) {
      await p.click(T('sl-free-question'));
      await p.waitForSelector(T('sl-card'));
      laSeen.add(await attr(p, T('sl-card'), 'data-id'));
    }
    check('lieux audacieux actifs : les questions de fantasme de lieux entrent dans le tirage', [...laSeen].some((id) => LA_IDS.has(id)));
    const laAct = new Set<string>();
    for (let i = 0; i < 12; i++) {
      await p.click(T('sl-free-action'));
      await p.waitForSelector(T('sl-card'));
      laAct.add(await text(p, T('sl-card')));
    }
    check('actions tirées : jamais de lieu public', ![...laAct].some((t) => /plage|parking|ascenseur|toilettes publiques|restaurant|cin[ée]ma/i.test(t)));
    await p.click(T('jeu-back'));
    await toR(p);
    await p.uncheck(T('la-toggle'));
    await p.waitForFunction(() => /inactifs/.test(document.querySelector('[data-testid=la-status]')?.textContent ?? ''));
    check('je désactive : lieux audacieux inactifs tout de suite', true);

    await toJeux(p);
    await p.click(T('jeu-open-jour'));
    await p.waitForSelector(T('jour-card'));
    check('carte du jour : jamais une carte du niveau 4', !SL_IDS.has(await attr(p, T('jour-card'), 'data-id')) && /niveau 3/.test(await text(p, T('game-jour')).catch(() => '') || await text(p, T('jeux-game'))));
    await p.click(T('jeu-back'));
    await p.click(T('jeu-open-exterieur'));
    await p.waitForSelector(T('simple-card'));
    let extBad = 0;
    for (let i = 0; i < 12; i++) {
      if (SL_IDS.has(await attr(p, T('simple-card'), 'data-id'))) extBad++;
      await p.click(T('simple-draw'));
    }
    check('extérieur : jamais une carte du niveau 4', extBad === 0);
    await p.click(T('jeu-back'));
    await p.click(T('jeu-open-qoa'));
    check('question ou action classique : toujours 4 ambiances, « hot » au niveau 3, sans carte du niveau 4', !(await p.isDisabled(T('qoa-amb-hot'))));
    await p.click(T('qoa-amb-hot'));
    let qoaBad = 0;
    for (let i = 0; i < 8; i++) {
      await p.click(T(i % 2 ? 'qoa-question' : 'qoa-action'));
      if (SL_IDS.has(await attr(p, T('qoa-card'), 'data-id'))) qoaBad++;
      await p.click(T('qoa-done'));
    }
    check('question ou action « hot » : aucune carte du niveau 4', qoaBad === 0);

    // ---------- Masquage rapide depuis le jeu ----------
    await p.click(T('jeu-back'));
    await p.click(T('jeu-open-sl'));
    await p.click(T('sl-mode-libre'));
    await p.click(T('sl-free-action'));
    await p.waitForSelector(T('sl-card'));
    await twoFingerDoubleTap(p);
    await p.waitForSelector(T('decoy'), { timeout: 5000 });
    const hid = await p.evaluate(() => ({ panel: !!document.querySelector('[data-testid=couple-panel]'), locked: document.querySelector('.lock')!.classList.contains('on'), html: document.documentElement.outerHTML }));
    check('masquage rapide en plein jeu niveau 4 : écran neutre, panneau fermé, verrou posé, aucune carte dans la page', !hid.panel && hid.locked && !/sl-card|jeux-game|sans-limite/.test(hid.html));
    await p.click(T('decoy-today'));
    await p.waitForSelector('.lock.on');
    await enter(p, PIN);
    await p.waitForSelector(T('cover'), { timeout: 15_000 });
    check('retour par le PIN', await p.isVisible(T('cover')));

    // ---------- Désactivation immédiate (moi) puis (l'autre) ----------
    await toR(p);
    await p.uncheck(T('sl-toggle'));
    await p.waitForFunction(() => /Niveau 4 inactif/.test(document.querySelector('[data-testid=sl-status]')?.textContent ?? ''));
    await toJeux(p);
    check('je désactive : le niveau 4 se ferme tout de suite, sans confirmation', !(await present(p, T('jeu-open-sl'))) && !(await present(p, T('sl-confirm'))));
    await toR(p);
    await p.check(T('sl-toggle'));
    await p.click(T('sl-confirm-yes'));
    await p.waitForFunction(() => /Niveau 4 actif/.test(document.querySelector('[data-testid=sl-status]')?.textContent ?? ''));
    await toJeux(p);
    await p.waitForSelector(T('jeu-open-sl'));
    await patchState(p, { sansLimite: { monsieur: false } });
    await reload(p);
    check('l’autre désactive (fichier reçu) : le niveau 4 se ferme chez moi aussi', !(await present(p, T('jeu-open-sl'))));
    await toR(p);
    check('… et le réglage annonce « Niveau 4 inactif »', /Niveau 4 inactif/.test(await text(p, T('sl-status'))));
    await toJeux(p);
    await patchState(p, { sansLimite: { monsieur: true }, piment: { monsieur: 2 } });
    await reload(p);
    check('l’autre à piment 2 : niveau 4 fermé (plus bas des deux)', !(await present(p, T('jeu-open-sl'))));

    check('zéro requête réseau hors origine', outbound.length === 0, outbound.join(' '));
    check('aucune erreur JavaScript', errors.length === 0, errors.join(' | '));
  } finally {
    await ctx.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
    s.server.close();
  }
  console.log(failures ? `\n${failures} ÉCHEC(S)` : '\nTOUT PASSE');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
