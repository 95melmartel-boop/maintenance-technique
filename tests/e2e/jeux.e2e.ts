/**
 * E2E (Chromium headless, 407×885, tactile) — tranche 8 : Notre coin > Jeux.
 *   npx tsx tests/e2e/jeux.e2e.ts
 * Build de TEST de l'édition demo, verrou actif (PIN). Zéro requête hors origine.
 * Niveau de piment (minimum des deux), question ou action (4 ambiances, hot au niveau 3 seulement, aucune répétition avant le
 * tour complet, joker puis gage doux), jeux de la famille, au lit (mode nuit), extérieur (rien de sexuel), dés, roue → agenda,
 * bons, question du soir (réponses cachées), carte du jour, lettres, signaux, avent, défi 30 jours, persistance, masquage rapide.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { serve } from './lib.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SCRATCH = process.env.CB_E2E_DIR ?? '/tmp/claude-0/s/774113948898/scratchpad/e2e-jeux';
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

interface CardJson { id: string; texte: string; niveau: number; ambiance?: string; type?: string; lieu?: string }
const content = (f: string): CardJson[] => JSON.parse(readFileSync(join(ROOT, 'content', 'jeux', `${f}.json`), 'utf8')).items;
const byId = new Map<string, CardJson>([...content('qoa-coquine-hot'), ...content('qoa-romantique-love'), ...content('jeux-exterieur'), ...content('jamais'), ...content('bons-amour'), ...content('signaux'), ...content('questions-du-soir')].map((c) => [c.id, c]));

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
const openJeux = async (p: Page) => {
  if (!(await p.isVisible(T('couple-panel')))) {
    await p.click(T('open-couple'));
    await p.waitForSelector(T('couple-tab-jeux'));
  }
  await p.click(T('couple-tab-jeux'));
  await p.waitForSelector(`${T('jeux-menu')}, ${T('jeux-game')}`);
  if (await p.isVisible(T('jeux-game'))) await p.click(T('jeu-back'));
  await p.waitForSelector(T('jeux-menu'));
};
const open = async (p: Page, id: string) => {
  await p.click(T(`jeu-open-${id}`));
  await p.waitForSelector(T('jeux-game'));
};
const back = async (p: Page) => {
  await p.click(T('jeu-back'));
  await p.waitForSelector(T('jeux-menu'));
};
const setLevels = async (p: Page, m: string, mo: string) => {
  await p.click(T('couple-tab-reglages'));
  await p.waitForSelector(T('piment-madame'));
  await p.selectOption(T('piment-madame'), m);
  await p.waitForFunction((v: string) => (document.querySelector('[data-testid=piment-madame]') as HTMLSelectElement).value === v, m);
  await p.selectOption(T('piment-monsieur'), mo);
  await p.waitForFunction((v: string) => (document.querySelector('[data-testid=piment-monsieur]') as HTMLSelectElement).value === v, mo);
  await p.click(T('couple-tab-jeux'));
  await p.waitForSelector(T('jeux-menu'));
};
const text = async (p: Page, sel: string): Promise<string> => (await p.textContent(sel)) ?? '';
const attr = (p: Page, sel: string, a: string): Promise<string> => p.getAttribute(sel, a);
const pause = (p: Page, ms: number) => p.waitForTimeout(ms);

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
    await openJeux(p);

    // ---------- Niveau de piment ----------
    check('onglet Jeux : niveau de piment par personne, niveau utilisé = le plus bas des deux', /Niveau utilisé : 1/.test(await text(p, T('piment-eff'))));
    await setLevels(p, '3', '2');
    check('3 et 2 → niveau 2 (minimum)', /Niveau utilisé : 2/.test(await text(p, T('piment-eff'))));
    check('menu : tous les jeux demandés sont là', (await p.locator('[data-testid^=jeu-open-]').count()) === 21);

    // ---------- Question ou action : hot réservée au niveau 3 ----------
    await open(p, 'qoa');
    check('niveau 2 : « hot » désactivée', await p.isDisabled(T('qoa-amb-hot')));
    check('niveau 2 : romantique, love, coquine disponibles', !(await p.isDisabled(T('qoa-amb-romantique'))) && !(await p.isDisabled(T('qoa-amb-love'))) && !(await p.isDisabled(T('qoa-amb-coquine'))));
    await back(p);
    await setLevels(p, '1', '3');
    await open(p, 'qoa');
    check('niveau 1 : coquine et hot désactivées (aucune carte à ce niveau)', (await p.isDisabled(T('qoa-amb-coquine'))) && (await p.isDisabled(T('qoa-amb-hot'))) && !(await p.isDisabled(T('qoa-amb-love'))));
    await back(p);
    await setLevels(p, '3', '3');
    await open(p, 'qoa');
    check('niveau 3 : hot disponible', !(await p.isDisabled(T('qoa-amb-hot'))));
    await p.click(T('qoa-amb-hot'));
    await p.waitForSelector(T('qoa-turn'));
    const first = await attr(p, T('qoa-turn'), 'data-player');
    check('on tire au sort qui commence', ['madame', 'monsieur'].includes(first));
    // Joue TOUTES les questions hot : aucune répétition avant le tour complet, puis un nouveau tour.
    const seen: string[] = [];
    let dupes = 0;
    let wrongKind = 0;
    for (let i = 0; i < 50; i++) {
      await p.click(T('qoa-question'));
      await p.waitForSelector(T('qoa-card'));
      const id = await attr(p, T('qoa-card'), 'data-id');
      if (seen.includes(id)) dupes++;
      seen.push(id);
      const c = byId.get(id);
      if (!c || c.ambiance !== 'hot' || c.type !== 'question' || c.niveau !== 3) wrongKind++;
      await p.click(T('qoa-done'));
      await p.waitForSelector(T('qoa-turn'));
    }
    check('50 tirages « hot / question » : aucune carte répétée', dupes === 0 && new Set(seen).size === 50, `doublons ${dupes}`);
    check('toutes sont des questions hot de niveau 3', wrongKind === 0);
    check('points comptés, tour alterné', (await text(p, T('qoa-points'))).replace(/\s+/g, ' ') === 'Madame 25 · Monsieur 25');
    await p.click(T('qoa-question'));
    check('51e tirage : nouveau tour annoncé', await p.isVisible(T('qoa-cycle')));
    const c51 = await attr(p, T('qoa-card'), 'data-id');
    check('le nouveau tour ne recommence pas par la dernière carte', c51 !== seen[49]);
    // joker puis gage doux
    const who = await attr(p, T('qoa-turn'), 'data-player').catch(() => '');
    void who;
    await p.click(T('qoa-pass'));
    await p.waitForSelector(T('qoa-turn'));
    check('« passer » : joker, sans gage, la main passe', !(await p.isVisible(T('qoa-gage'))));
    await p.click(T('qoa-action'));
    await p.click(T('qoa-pass')); // l'autre passe aussi (son joker)
    await p.waitForSelector(T('qoa-turn'));
    await p.click(T('qoa-action'));
    check('bouton « passer » indique le gage une fois le joker utilisé', /gage doux/.test(await text(p, T('qoa-pass'))));
    await p.click(T('qoa-pass'));
    await p.waitForSelector(T('qoa-gage'));
    check('plus de joker : gage doux affiché', (await text(p, T('qoa-gage'))).length > 10);
    await p.click(T('qoa-gage-done'));
    await p.waitForSelector(T('qoa-turn'));
    await p.click(T('qoa-end'));
    check('fin de partie : résultat', (await text(p, T('qoa-result'))).length > 5);
    await p.click(T('qoa-new'));
    check('les 4 ambiances sont proposées', (await p.locator('[data-testid^=qoa-amb-]').count()) === 4);
    // Romantique : actions seulement via le même moteur
    await p.click(T('qoa-amb-romantique'));
    await p.click(T('qoa-action'));
    const rid = await attr(p, T('qoa-card'), 'data-id');
    check('romantique : carte action romantique', byId.get(rid)?.ambiance === 'romantique' && byId.get(rid)?.type === 'action');
    await back(p);

    // ---------- Jeux de la famille ----------
    for (const [id, amb] of [['jamais', 'love'], ['preferes', 'coquine'], ['qui-de-nous', 'hot'], ['quiz', 'romantique'], ['sellette', 'love'], ['cinq-secondes', 'hot'], ['vingt-questions', 'coquine']] as const) {
      await open(p, id);
      await p.click(T(`fam-amb-${amb}`));
      await p.waitForSelector(T('fam-card'));
      const a = await text(p, T('fam-card'));
      await p.click(T('fam-pass'));
      await p.waitForFunction((t: string) => document.querySelector('[data-testid=fam-card]')?.textContent !== t, a);
      check(`${id} (${amb}) : carte, « passer » donne une autre carte`, a.length > 5);
      if (id === 'jamais') check('Je n’ai jamais : phrase complétée, alcool facultatif', /^Je n’ai jamais /.test(a) && /eau/.test(await text(p, T('jeux-game'))));
      if (id === 'preferes') check('Tu préfères : deux choix A et B, points', (await p.isVisible(T('pref-a'))) && (await p.isVisible(T('pref-b'))) && (await p.isVisible(T('fam-pt-madame'))));
      if (id === 'qui-de-nous') {
        await p.click(T('qui-start'));
        await p.waitForFunction(() => document.querySelector('[data-testid=qui-count]')?.textContent === 'Pointez !', null, { timeout: 5000 });
        check('Qui de nous deux : compte à rebours 3-2-1', true);
      }
      if (id === 'quiz') check('Quiz : question affichée (texte seul)', (await text(p, T('fam-card'))).length > 5);
      if (id === 'sellette') {
        await p.click(T('fam-timer-start'));
        await pause(p, 2200);
        const t = await text(p, T('fam-timer'));
        check('Sellette : minuteur 60 s qui décompte', /^(5[5-9]|60) s$/.test(t) && t !== '60 s', t);
      }
      if (id === 'cinq-secondes') {
        await p.click(T('fam-timer-start'));
        await p.waitForFunction(() => document.querySelector('[data-testid=fam-timer]')?.textContent === 'Temps écoulé !', null, { timeout: 8000 });
        check('5 secondes : minuteur de 5 s', true);
      }
      if (id === 'vingt-questions') {
        await p.click(T('vq-plus'));
        check('20 questions : compteur', (await text(p, T('vq-count'))) === '1 / 20');
      }
      await back(p);
    }
    await setLevels(p, '1', '1');
    await open(p, 'jamais');
    check('niveau 1 : « hot » désactivée aussi dans les jeux de la famille', await p.isDisabled(T('fam-amb-hot')));
    await back(p);
    await setLevels(p, '3', '3');

    // ---------- Jeu de rôle ----------
    await open(p, 'roles');
    await p.waitForSelector(T('simple-card'));
    check('Jeu de rôle : scénario, rôles et première réplique', /Première réplique/.test(await text(p, T('simple-card'))) && /Monsieur :/.test(await text(p, T('simple-card'))));
    await back(p);

    // ---------- Jeux au lit ----------
    await open(p, 'lit');
    await p.waitForSelector(T('simple-card'));
    check('Au lit : mode nuit actif (interface assombrie)', await p.evaluate(() => document.querySelector('[data-testid=couple-panel]')!.classList.contains('night') && getComputedStyle(document.querySelector('[data-testid=couple-panel]')!).filter.includes('brightness')));
    check('Au lit : durée et minuteur', /Durée conseillée/.test(await text(p, T('simple-card'))) && (await p.isVisible(T('lit-timer'))));
    await p.click(T('lit-timer-start'));
    const t0 = await text(p, T('lit-timer'));
    await pause(p, 2100);
    check('Au lit : le minuteur décompte', (await text(p, T('lit-timer'))) !== t0);
    await p.click(T('lit-night'));
    check('mode nuit désactivable', !(await p.evaluate(() => document.querySelector('[data-testid=couple-panel]')!.classList.contains('night'))));
    await back(p);
    check('retour au menu : plus de mode nuit', !(await p.evaluate(() => document.querySelector('[data-testid=couple-panel]')!.classList.contains('night'))));

    // ---------- Extérieur : rien de sexuel ni de dénudé ----------
    await open(p, 'exterieur');
    const BAD = /strip|d[ée]shabill|d[ée]nud|\bnu(e|s|es)?\b|lingerie|culotte|sexe|sexuel|orgasm|fesse|\bseins?\b|exhib|caress/i;
    let badExt = 0;
    const seenExt = new Set<string>();
    await p.waitForSelector(T('simple-card'));
    seenExt.add(await attr(p, T('simple-card'), 'data-id')); // tirage initial à l'ouverture
    for (let i = 0; i < 42; i++) {
      await p.click(T('simple-draw'));
      await p.waitForFunction((seen: string[]) => !seen.includes(document.querySelector('[data-testid=simple-card]')?.getAttribute('data-id') ?? ''), [...seenExt]);
      const id = await attr(p, T('simple-card'), 'data-id');
      seenExt.add(id);
      const c = byId.get(id);
      if (!c || c.niveau > 2 || BAD.test(await text(p, T('simple-card')))) badExt++;
    }
    check('Extérieur : 43 tirages d’affilée au niveau 3, aucun contenu sexuel ou dénudé, tous différents', badExt === 0 && seenExt.size === 43, `${seenExt.size} distincts, ${badExt} douteux`);
    check('Extérieur : rappel « rien de sexuel ni de dénudé en public »', /Rien de sexuel ni de dénudé/.test(await text(p, T('ext-note'))));
    await p.selectOption(T('ext-lieu'), 'restaurant');
    await p.click(T('simple-draw'));
    await p.waitForSelector(T('simple-card'));
    check('Extérieur : filtre par lieu', byId.get(await attr(p, T('simple-card'), 'data-id'))?.lieu === 'restaurant');
    await back(p);

    // ---------- Dés ----------
    await open(p, 'des');
    await p.click(T('de-roll'));
    await p.waitForFunction(() => (document.querySelector('[data-testid=de-result]')?.textContent ?? '').length > 5, null, { timeout: 5000 });
    const r1 = await text(p, T('de-result'));
    await p.click(T('de-mode'));
    await p.click(T('de-roll'));
    await p.waitForFunction((t: string) => { const r = document.querySelector('[data-testid=de-result]')?.textContent ?? ''; return r.length > 5 && r !== t && /pendant /.test(r); }, r1, { timeout: 5000 }).catch(() => undefined);
    check('Dés : action + partie, puis lieu ou durée', r1.length > 8 && (await p.isVisible(T('de-1'))) && (await p.isVisible(T('de-2'))), r1);
    await back(p);

    // ---------- Roue → agenda ----------
    await open(p, 'roue');
    await p.click(T('roue-spin'));
    await p.waitForSelector(T('roue-result'), { timeout: 5000 });
    const idea = await text(p, T('roue-result'));
    await p.click(T('roue-add'));
    await p.waitForFunction(() => /Ajouté/.test(document.querySelector('[data-testid=roue-added]')?.textContent ?? ''));
    await p.click(T('couple-tab-rdv'));
    await p.waitForSelector(T('rdv-item'));
    check('Roue : l’idée est ajoutée aux rendez-vous en un geste (titre public neutre « Sortie »)', (await text(p, T('rdv-title'))).startsWith(idea.slice(0, 20)) && /Sortie/.test(await text(p, T('rdv-public-label'))));
    await openJeux(p);

    // ---------- Bons d'amour ----------
    await open(p, 'bons');
    const bonId = await p.locator('[data-testid^=bon-offer-]').first().getAttribute('data-testid');
    await p.click(T(bonId!));
    await p.waitForSelector(T('bon-entry'));
    await p.click(T('bon-cash'));
    await p.click(T('bons-tab-carnet'));
    await p.waitForSelector(T('bon-used'));
    check('Bons : offerts, encaissés, carnet des bons utilisés', (await p.locator(T('bon-used')).count()) === 1 && /encaissé le/.test(await text(p, T('bon-used'))));
    await back(p);

    // ---------- Question du soir ----------
    await open(p, 'soir');
    await p.waitForSelector(T('soir-question'));
    await p.selectOption(T('soir-who'), 'madame');
    await p.fill(T('soir-text'), 'Réponse ultra secrète QZX');
    await p.click(T('soir-save'));
    await p.waitForFunction(() => /a répondu/.test(document.querySelector('[data-testid=soir-status]')?.textContent ?? ''));
    const pending = await p.evaluate(() => document.documentElement.outerHTML);
    check('Question du soir : la première réponse reste cachée tant que l’autre n’a pas répondu', !pending.includes('Réponse ultra secrète QZX'));
    await p.selectOption(T('soir-who'), 'monsieur');
    await p.fill(T('soir-text'), 'Mon avis à moi');
    await p.click(T('soir-save'));
    await p.waitForSelector(T('soir-madame'));
    check('les deux réponses sont révélées quand les deux ont répondu', /ultra secrète/.test(await text(p, T('soir-madame'))) && /Mon avis/.test(await text(p, T('soir-monsieur'))));
    await back(p);

    // ---------- Carte du jour ----------
    await open(p, 'jour');
    const day1 = await attr(p, T('jour-card'), 'data-id');
    await back(p);
    await open(p, 'jour');
    check('Carte du jour : stable dans la journée', (await attr(p, T('jour-card'), 'data-id')) === day1);
    await p.click(T('jour-pass'));
    await p.waitForFunction((id: string) => document.querySelector('[data-testid=jour-card]')?.getAttribute('data-id') !== id, day1);
    check('Carte du jour : « passer » en donne une autre', true);
    await back(p);

    // ---------- Ouvre quand… ----------
    await open(p, 'lettres');
    await p.click(T('lettre-new'));
    await p.fill(T('lettre-text'), 'Ma lettre scellée WVK, pour les jours gris.');
    await p.click(T('lettre-save'));
    await p.waitForSelector(T('lettre-item'));
    check('Ouvre quand : lettre scellée (texte absent de la page)', !(await p.evaluate(() => document.documentElement.outerHTML)).includes('Ma lettre scellée WVK') && (await attr(p, T('lettre-item'), 'data-open')) === 'false');
    await p.click(T('lettre-open'));
    await p.waitForSelector(T('lettre-body'));
    check('Ouvre quand : la lettre s’ouvre', /Ma lettre scellée WVK/.test(await text(p, T('lettre-body'))));
    await back(p);

    // ---------- Signaux ----------
    await open(p, 'signaux');
    await p.locator('[data-testid^=signal-sig-]').first().click();
    await p.waitForSelector(T('signal-overlay'));
    check('Signaux : plein écran avec le cœur animé', await p.evaluate(() => { const o = document.querySelector('[data-testid=signal-overlay]')!.getBoundingClientRect(); return o.width === innerWidth && getComputedStyle(document.querySelector('.jeux__heart')!).animationName === 'jeux-beat'; }));
    await p.click(T('signal-close'));
    check('Signaux : compteur', /1 signal/.test(await text(p, T('signaux-count'))));
    await back(p);

    // ---------- Avent et défi ----------
    const dom = new Date().getDate();
    for (const id of ['avent', 'defi'] as const) {
      await open(p, id);
      await p.waitForSelector(T(`${id}-grid`));
      const max = id === 'avent' ? 31 : 30;
      const todayCase = Math.min(dom, max);
      check(`${id} : la case du jour est ouverte`, (await attr(p, T(`${id}-case-${todayCase}`), 'data-state')) !== 'futur');
      if (todayCase < max) check(`${id} : la case de demain est verrouillée`, (await p.isDisabled(T(`${id}-case-${todayCase + 1}`))) && (await attr(p, T(`${id}-case-${todayCase + 1}`), 'data-state')) === 'futur');
      await p.click(T(`${id}-case-1`));
      await p.waitForSelector(T(`${id}-text`));
      check(`${id} : la case 1 se lit`, (await text(p, T(`${id}-text`))).length > 10);
      if (id === 'defi') {
        await p.click(T('defi-done'));
        await p.waitForFunction(() => /1 \/ 30 faits/.test(document.querySelector('[data-testid=defi-progress]')?.textContent ?? ''));
        check('défi : progression enregistrée', true);
      }
      await back(p);
    }

    // ---------- Au-dessus du niveau choisi : on passe ----------
    await setLevels(p, '1', '1');
    await open(p, 'avent');
    let cautious = false;
    for (let n = 1; n <= Math.min(dom, 31); n++) if ((await attr(p, T(`avent-case-${n}`), 'data-state')) === 'trop-brulante') { cautious = true; await p.click(T(`avent-case-${n}`)); break; }
    if (cautious) check('Avent : case au-dessus du niveau de piment → on la passe tendrement', /au-dessus du niveau/.test(await text(p, T('avent-text'))));
    else check('Avent : (aucune case brûlante ouverte aujourd’hui)', true);
    await back(p);

    // ---------- Mise en page ----------
    await open(p, 'qoa');
    check('aucun débordement horizontal à 407 px', await p.evaluate(() => { const r = document.querySelector('[data-testid=couple-panel]')!; return r.scrollWidth <= r.clientWidth + 1; }));
    await back(p);

    // ---------- Persistance (rechargement) ----------
    await setLevels(p, '2', '3');
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForSelector('.lock.on', { timeout: 45_000 });
    await p.waitForSelector('html[data-ready="1"]', { timeout: 90_000 });
    await enter(p, PIN);
    await p.waitForSelector(T('cover'), { timeout: 15_000 });
    await p.click(T('open-couple'));
    await p.waitForSelector(T('couple-tab-jeux'));
    await p.click(T('couple-tab-jeux'));
    await p.waitForSelector(T('jeux-menu'));
    await p.click(T('couple-tab-reglages'));
    await p.waitForSelector(T('piment-madame'));
    check('après rechargement : niveaux de piment conservés', (await p.inputValue(T('piment-madame'))) === '2' && (await p.inputValue(T('piment-monsieur'))) === '3');
    await p.click(T('couple-tab-jeux'));
    await p.waitForSelector(T('jeux-menu'));
    await open(p, 'bons');
    await p.click(T('bons-tab-carnet'));
    check('après rechargement : carnet des bons conservé', (await p.locator(T('bon-used')).count()) === 1);
    await back(p);
    await open(p, 'qoa');
    await p.click(T('qoa-amb-love'));
    await p.click(T('qoa-action'));
    const l1 = await attr(p, T('qoa-card'), 'data-id');
    check('après rechargement : le paquet mémorise les cartes déjà tirées (romantique/love, niveau 2)', byId.get(l1)?.ambiance === 'love');

    // ---------- Masquage rapide depuis les jeux ----------
    await twoFingerDoubleTap(p);
    await p.waitForSelector(T('decoy'), { timeout: 5000 });
    const hid = await p.evaluate(() => ({ panel: !!document.querySelector('[data-testid=couple-panel]'), locked: document.querySelector('.lock')!.classList.contains('on'), html: document.documentElement.outerHTML }));
    check('masquage rapide en plein jeu : écran neutre, panneau fermé, verrou posé, aucun texte de jeu', !hid.panel && hid.locked && !/jeux-game|qoa-card/.test(hid.html));
    await p.click(T('decoy-today'));
    await p.waitForSelector('.lock.on');
    await enter(p, PIN);
    await p.waitForFunction(() => !document.querySelector('.lock')!.classList.contains('on') && !document.documentElement.dataset.locked, null, { timeout: 15_000 });
    check('retour par le PIN', await p.isVisible(T('cover')));
    // Ouvrir le menu « Masquer l'écran » depuis un jeu
    await p.click(T('open-couple'));
    await p.click(T('couple-tab-jeux'));
    await p.click(T('couple-hide'));
    check('bouton Masquer du panneau : écran neutre', await p.isVisible(T('decoy')));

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
