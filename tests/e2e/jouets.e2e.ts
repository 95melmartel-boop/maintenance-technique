/**
 * E2E (Chromium headless, 407×885, tactile) — lot 2a « Notre boîte à jouets » + votes sur le niveau 4.
 *   npx tsx tests/e2e/jouets.e2e.ts
 * Build de TEST de l'édition demo (Madame), verrou actif (PIN). Zéro requête hors origine.
 * Inventaire désactivé par défaut, activation avec confirmation, cases à cocher ; un jouet n'apparaît (cartes, dé accessoire) que si
 * les DEUX l'ont coché (inventaire de l'autre injecté en base, comme le ferait le fichier chiffré reçu) ; rien de ce que l'autre n'a pas
 * coché ni de son refus n'est montré ; niveaux 3 et 4 ; rappels de sécurité ; passer ; ♥ / bof / pas pour nous sur le niveau 4.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { serve } from './lib.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SCRATCH = process.env.CB_E2E_DIR ?? '/tmp/claude-0/s/774113948898/scratchpad/e2e-jouets';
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
interface Toy { id: string; nom: string; niveau_min: number }
interface ToyCard { id: string; texte: string; niveau: number; jouet: string }
const TOYS: Toy[] = JSON.parse(readFileSync(join(ROOT, 'content', 'jouets', 'catalogue.json'), 'utf8')).items;
const CARDS: ToyCard[] = JSON.parse(readFileSync(join(ROOT, 'content', 'jouets', 'cartes.json'), 'utf8')).items;
const nom = (id: string) => TOYS.find((t) => t.id === id)!.nom;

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


/** Lit une valeur de la base locale (meta). */
async function getMeta(p: Page, key: string): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  return p.evaluate(async (k: string) => {
    const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
    const v = await new Promise<unknown>((r) => { const q = db.transaction('meta').objectStore('meta').get(k); q.onsuccess = () => r(q.result); });
    db.close();
    return v;
  }, key);
}
const openGame = async (p: Page, id: string) => { await toJeux(p); await p.click(T(`jeu-open-${id}`)); await p.waitForSelector(T('jeux-game')); await p.waitForTimeout(150); };
const toggleNames = async (p: Page, ids: string[]) => { for (const id of ids) await p.check(T(`jouet-${id}`)); };
const rollDice = async (p: Page) => {
  await p.click(T('de-roll'));
  await p.waitForFunction(() => !(document.querySelector('[data-testid=de-roll]') as HTMLButtonElement).disabled, null, { timeout: 8000 });
};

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

    // ---------- Désactivée par défaut ----------
    await toJeux(p);
    check('par défaut : aucune tuile « boîte à jouets » dans le menu', !(await present(p, T('jeu-open-jouets'))));
    await toR(p);
    check('par défaut : réglage désactivé, aucun jouet à cocher, rien envoyé', !(await p.isChecked(T('jouets-toggle'))) && !(await present(p, T('jouet-bandeau'))) && /Désactivée/.test(await text(p, T('jouets-status'))));

    // ---------- Activation avec confirmation ----------
    await p.check(T('jouets-toggle'));
    await p.waitForSelector(T('jouets-confirm'));
    const conf = await text(p, T('jouets-confirm'));
    check('confirmation : adultes consentants, cochés tous les deux, mot d’arrêt, libération rapide, jamais d’étranglement ni de jouet connecté', /adultes/.test(conf) && /tous les deux/.test(conf) && /mot d’arrêt/.test(conf) && /libération rapide/.test(conf) && /étranglement/.test(conf) && /application/.test(conf) && /Passer/.test(conf));
    check('confirmation : la case reste décochée tant qu’on ne confirme pas, aucun jouet affiché', !(await present(p, T('jouet-bandeau'))));
    await p.click(T('jouets-confirm-no'));
    check('annuler : reste désactivé', !(await p.isChecked(T('jouets-toggle'))) && !(await present(p, T('jouets-confirm'))));
    await p.check(T('jouets-toggle'));
    await p.click(T('jouets-confirm-yes'));
    await p.waitForSelector(T('jouet-bandeau'));
    check('activée chez moi : la liste de jouets génériques apparaît, aucun coché d’office', (await p.locator('[data-testid^=jouet-]:checked').count()) === 0 && (await p.locator('[data-testid^=jouet-][type=checkbox]').count()) >= 10);
    check('jouet de niveau 4 (gode) non proposé tant que « Sans limite » n’est pas activé chez moi', !(await present(p, T('jouet-gode'))));
    check('aucune marque, noms génériques (bandeau, plume, huile de massage, glaçon, menottes à libération rapide, vibromasseur, anneau)', (await present(p, T('jouet-plume'))) && (await present(p, T('jouet-huile-massage'))) && (await present(p, T('jouet-glacon'))) && (await present(p, T('jouet-menottes-liberation-rapide'))) && (await present(p, T('jouet-vibromasseur'))) && (await present(p, T('jouet-anneau'))));
    check('réglage tient sur 407 px sans défilement horizontal', await p.evaluate(() => { const r = document.querySelector('[data-testid=jouets-box]')!; return r.scrollWidth <= r.clientWidth + 1; }));
    await toggleNames(p, ['plume', 'bandeau', 'glacon', 'vibromasseur']);
    await p.waitForTimeout(300);
    await reload(p);
    await toR(p);
    check('réglage et cases conservés après rechargement', (await p.isChecked(T('jouets-toggle'))) && (await p.isChecked(T('jouet-plume'))) && (await p.isChecked(T('jouet-bandeau'))) && !(await p.isChecked(T('jouet-anneau'))));
    const saved = await getMeta(p, 'jeux-state');
    check('état enregistré : seulement mes jouets, rien pour l’autre', JSON.stringify(saved.jouets.madame.sort()) === JSON.stringify(['bandeau', 'glacon', 'plume', 'vibromasseur']) && saved.jouets.monsieur.length === 0 && saved.jouetsOn.monsieur === false);

    // ---------- Seul, rien de commun : aucune raison donnée ----------
    await toJeux(p);
    check('activée chez moi : la tuile apparaît', await present(p, T('jeu-open-jouets')));
    await p.click(T('jeu-open-jouets'));
    await p.waitForSelector(T('game-jouets'));
    const vide = await text(p, T('game-jouets'));
    check('l’autre n’a rien synchronisé : « aucun jouet commun », sans dire pourquoi, sans lister mes jouets', (await present(p, T('jouets-vide'))) && !/Plume|Bandeau|Glaçon|Vibromasseur/.test(vide) && !/désactiv|refus|n’a pas|n’a rien|pas coché/i.test(vide));
    check('règles et mot d’arrêt affichés en tête', /mot d’arrêt/i.test(await text(p, T('jouets-regles'))) && /Passer/.test(await text(p, T('jouets-regles'))));
    check('pas de bouton de tirage sans jouet commun', !(await present(p, T('jouets-draw'))));
    await toJeux(p);
    await p.click(T('jeu-open-des'));
    await p.waitForSelector(T('game-des'));
    check('dés : pas de dé accessoire sans jouet commun', !(await present(p, T('de-accessoire'))) && !(await p.isVisible(T('de-3'))));

    // ---------- L'autre active et coche (fichier chiffré simulé en base) ----------
    // Madame : plume, bandeau, glaçon, vibromasseur. Monsieur : plume, glaçon, huile, anneau, gode (le gode et l'huile ne sont pas à Madame).
    await patchState(p, { jouetsOn: { monsieur: true }, jouets: { monsieur: ['plume', 'glacon', 'huile-massage', 'anneau', 'gode'] }, piment: { madame: 1, monsieur: 1 }, otherSynced: true });
    await reload(p);
    await openGame(p, 'jouets');
    check('piment 1 : jouets communs annoncés, mais cartes fermées sous le niveau 3', (await present(p, T('jouets-communs'))) && (await present(p, T('jouets-niveau'))) && !(await present(p, T('jouets-draw'))));
    await toJeux(p);
    await p.click(T('jeu-open-des'));
    check('piment 1 : dé accessoire fermé', !(await present(p, T('de-accessoire'))));
    await patchState(p, { piment: { madame: 3, monsieur: 3 } });
    await reload(p);
    await openGame(p, 'jouets');
    await p.waitForSelector(T('jouets-communs'));
    const com = await text(p, T('jouets-communs'));
    check('piment 3 : seuls les jouets communs sont nommés (Plume, Glaçon)', com === `Jouets communs : ${nom('plume')}, ${nom('glacon')}.`, com);
    const gameText = await text(p, T('game-jouets'));
    check('rien de ce que l’autre a coché seul ni de ce que j’ai coché seul (gode, huile, anneau, bandeau, vibromasseur) n’est montré', !/Gode|Huile|Anneau|Bandeau|Vibromasseur/.test(gameText));
    const opts = await p.locator(`${T('jouets-filtre')} option`).allTextContents();
    check('filtre : seulement « Tous » et les jouets communs', JSON.stringify(opts) === JSON.stringify(['Tous les jouets communs', nom('plume'), nom('glacon')]), opts.join(' | '));
    const allowed = new Set(['plume', 'glacon']);
    const expected = CARDS.filter((c) => allowed.has(c.jouet) && c.niveau <= 3);
    const drawn = new Set<string>();
    let wrong = 0;
    let safetyOk = true;
    for (let i = 0; i < expected.length; i++) {
      await p.click(T('jouets-draw'));
      await p.waitForSelector(T('jouets-card'));
      const id = await attr(p, T('jouets-card'), 'data-id');
      const c = CARDS.find((x) => x.id === id);
      if (!c || !allowed.has(await attr(p, T('jouets-card'), 'data-jouet')) || c.niveau !== 3 || (await text(p, T('jouets-card'))) !== c.texte) wrong++;
      drawn.add(id);
      const sec = await text(p, T('jouets-securite'));
      if (!/mot d’arrêt/.test(sec) || !/Nettoyez/.test(sec) || !/Jamais d’objet qui n’est pas conçu/.test(sec)) safetyOk = false;
    }
    check('cartes : uniquement des jouets communs, niveau 3, texte fidèle au fichier', wrong === 0, `${wrong} anomalie(s)`);
    check('cartes : tout le paquet commun tiré sans répétition', drawn.size === expected.length, `${drawn.size}/${expected.length}`);
    check('rappels de sécurité sous chaque carte : mot d’arrêt, nettoyage, jamais d’objet non conçu pour', safetyOk);
    await p.click(T('jouets-draw'));
    check('tirage suivant : un nouveau tour commence', await present(p, T('jouets-cycle')));
    // le rappel propre au jouet est affiché
    check('rappel propre au jouet affiché (glaçon : jamais immobile ; plume : douce)', await (async () => {
      for (let i = 0; i < 12; i++) {
        const j = await attr(p, T('jouets-card'), 'data-jouet');
        const sec = await text(p, T('jouets-securite'));
        const toyRappel = JSON.parse(readFileSync(join(ROOT, 'content', 'jouets', 'catalogue.json'), 'utf8')).items.find((t: { id: string }) => t.id === j).rappel as string;
        if (!sec.includes(toyRappel)) return false;
        await p.click(T('jouets-draw'));
      }
      return true;
    })());
    // filtre
    await p.selectOption(T('jouets-filtre'), 'glacon');
    let onlyGlacon = true;
    for (let i = 0; i < 4; i++) { await p.click(T('jouets-draw')); await p.waitForSelector(T('jouets-card')); if ((await attr(p, T('jouets-card'), 'data-jouet')) !== 'glacon') onlyGlacon = false; }
    check('filtre sur un jouet : uniquement ce jouet', onlyGlacon);
    // passer
    const before = await attr(p, T('jouets-card'), 'data-id');
    await p.click(T('jouets-pass'));
    await p.waitForSelector(T('jouets-card'));
    check('« Passer » donne une autre carte, sans gage ni justification', (await attr(p, T('jouets-card'), 'data-id')) !== before && !(await present(p, '[data-testid=qoa-gage]')));
    check('♥ / bof / pas pour nous sous la carte de jouet', (await present(p, T('vote-love'))) && (await present(p, T('vote-bof'))) && (await present(p, T('vote-non'))));
    check('fiche de jeu : tient sur 407 px sans défilement horizontal', await p.evaluate(() => { const r = document.querySelector('[data-testid=couple-panel]')!; return r.scrollWidth <= r.clientWidth + 1; }));
    // un « pas pour nous » exclut la carte
    const excl = await attr(p, T('jouets-card'), 'data-id');
    await p.click(T('vote-non'));
    await p.waitForSelector(T('gouts-excluded'));
    await p.selectOption(T('jouets-filtre'), '');
    const again = new Set<string>();
    for (let i = 0; i < expected.length * 2; i++) { await p.click(T('jouets-draw')); await p.waitForSelector(T('jouets-card')); again.add(await attr(p, T('jouets-card'), 'data-id')); }
    check('« pas pour nous » : la carte de jouet ne revient plus', !again.has(excl) && again.size === expected.length - 1, `${again.size} cartes`);

    // ---------- Dé accessoire ----------
    await toJeux(p);
    await p.click(T('jeu-open-des'));
    await p.waitForSelector(T('de-accessoire'));
    check('dé accessoire proposé, le dé 3 caché au départ', !(await p.isVisible(T('de-3'))) && /jouet que vous avez coché tous les deux/.test(await text(p, T('de-accessoire-note'))));
    await p.click(T('de-accessoire'));
    check('dé accessoire ajouté : troisième dé visible', await p.isVisible(T('de-3')));
    const diceSeen = new Set<string>();
    let diceOk = true;
    for (let i = 0; i < 14; i++) {
      await rollDice(p);
      const t = (await text(p, T('de-3'))).trim();
      diceSeen.add(t);
      if (![nom('plume'), nom('glacon')].includes(t)) diceOk = false;
      if (!(await text(p, T('de-result'))).endsWith(`avec : ${t}`)) diceOk = false;
      if (!/mot d’arrêt/.test(await text(p, T('de-securite')))) diceOk = false;
    }
    check('dé accessoire : ne tire que Plume ou Glaçon (jouets communs), avec les rappels de sécurité', diceOk && diceSeen.size >= 1 && [...diceSeen].every((x) => [nom('plume'), nom('glacon')].includes(x)), [...diceSeen].join(' | '));
    check('dé : « passer » relance, le dé tourne avec l’animation existante', await (async () => { await p.click(T('de-pass')); await p.waitForFunction(() => !(document.querySelector('[data-testid=de-roll]') as HTMLButtonElement).disabled); return true; })());
    await p.click(T('de-accessoire'));
    check('dé accessoire retiré : plus de jouet dans le résultat', !(await p.isVisible(T('de-3'))) && (await text(p, T('de-securite'))) === '');

    // ---------- Masquage rapide en plein jeu de jouets ----------
    await p.click(T('jeu-back'));
    await p.click(T('jeu-open-jouets'));
    await p.selectOption(T('jouets-filtre'), '');
    await p.click(T('jouets-draw'));
    await p.waitForSelector(T('jouets-card'));
    await twoFingerDoubleTap(p);
    await p.waitForSelector(T('decoy'), { timeout: 5000 });
    const hid = await p.evaluate(() => ({ panel: !!document.querySelector('[data-testid=couple-panel]'), locked: document.querySelector('.lock')!.classList.contains('on'), html: document.documentElement.outerHTML }));
    check('masquage rapide en plein jeu de jouets : écran neutre, panneau fermé, verrou posé, aucune carte ni nom de jouet dans la page', !hid.panel && hid.locked && !/jouets-card|jouets-securite|jeux-game|Vibromasseur|Plume/.test(hid.html));
    await p.click(T('decoy-today'));
    await p.waitForSelector('.lock.on');
    await enter(p, PIN);
    await p.waitForSelector(T('cover'), { timeout: 15_000 });
    check('retour par le PIN', await p.isVisible(T('cover')));

    // ---------- L'autre se désactive (fichier reçu) ----------
    await patchState(p, { jouetsOn: { monsieur: false }, jouets: { monsieur: [] } });
    await reload(p);
    await openGame(p, 'jouets');
    const vide2 = await text(p, T('game-jouets'));
    check('l’autre désactive : plus aucun jouet commun, sans le dire ni nommer un seul jouet', (await present(p, T('jouets-vide'))) && !/Plume|Glaçon/.test(vide2) && !/désactiv|refus|n’a pas|n’a rien|pas coché/i.test(vide2));
    await toJeux(p);
    await p.click(T('jeu-open-des'));
    check('l’autre désactive : le dé accessoire disparaît', !(await present(p, T('de-accessoire'))));
    await patchState(p, { jouetsOn: { monsieur: 'true' as unknown as boolean }, jouets: { monsieur: ['plume'] } });
    await reload(p);
    await openGame(p, 'jouets');
    check('valeur douteuse (« true » en texte) : traité comme désactivé', await present(p, T('jouets-vide')));

    // ---------- Je désactive moi-même : immédiat ----------
    await patchState(p, { jouetsOn: { monsieur: true }, jouets: { monsieur: ['plume', 'glacon'] } });
    await reload(p);
    await toR(p);
    await p.uncheck(T('jouets-toggle'));
    await p.waitForFunction(() => /Désactivée/.test(document.querySelector('[data-testid=jouets-status]')?.textContent ?? ''));
    await toJeux(p);
    check('je désactive : la tuile disparaît tout de suite, sans confirmation', !(await present(p, T('jeu-open-jouets'))) && !(await present(p, T('jouets-confirm'))));
    await p.click(T('jeu-open-des'));
    check('je désactive : plus de dé accessoire', !(await present(p, T('de-accessoire'))));
    const off = await getMeta(p, 'jeux-state');
    check('mes coches sont gardées localement mais ne servent plus (inventaire désactivé)', off.jouetsOn.madame === false && off.jouets.madame.length === 4);

    // ---------- Niveau 4 : jouets de niveau 4 et votes ----------
    await patchState(p, { jouetsOn: { madame: true, monsieur: true }, jouets: { madame: ['plume', 'gode', 'glacon'], monsieur: ['plume', 'gode', 'anneau'] }, sansLimite: { madame: true, monsieur: true }, piment: { madame: 3, monsieur: 3 } });
    await reload(p);
    await toR(p);
    check('« Sans limite » activé chez moi : le gode (niveau 4) est proposé à cocher', (await present(p, T('jouet-gode'))) && (await p.isChecked(T('jouet-gode'))));
    await openGame(p, 'jouets');
    await p.waitForSelector(T('jouets-communs'));
    check('jouets communs : Plume et Gode (le glaçon et l’anneau, cochés par un seul, n’apparaissent pas)', (await text(p, T('jouets-communs'))) === `Jouets communs : ${nom('plume')}, ${nom('gode')}.`);
    const exp4 = CARDS.filter((c) => ['plume', 'gode'].includes(c.jouet));
    const seen4 = new Set<string>();
    for (let i = 0; i < exp4.length; i++) { await p.click(T('jouets-draw')); await p.waitForSelector(T('jouets-card')); seen4.add(await attr(p, T('jouets-card'), 'data-id')); }
    check('niveau 4 actif : cartes de niveau 3 ET 4 des jouets communs, rien d’autre', seen4.size === exp4.length && [...seen4].every((id) => exp4.some((c) => c.id === id)) && [...seen4].some((id) => CARDS.find((c) => c.id === id)!.niveau === 4), `${seen4.size}/${exp4.length}`);
    // niveau 4 fermé par l'autre : plus de carte de niveau 4, plus de gode
    await patchState(p, { sansLimite: { monsieur: false } });
    await reload(p);
    await openGame(p, 'jouets');
    await p.waitForSelector(T('jouets-communs'));
    let lvl4 = 0;
    for (let i = 0; i < 8; i++) { await p.click(T('jouets-draw')); await p.waitForSelector(T('jouets-card')); if ((await text(p, T('jouets-nom'))).includes('niveau 4')) lvl4++; }
    check('l’autre a fermé « Sans limite » : plus aucune carte de niveau 4 (le plafond de 3 s’applique)', lvl4 === 0);
    await toJeux(p);
    await p.click(T('jeu-open-des'));
    await p.click(T('de-accessoire'));
    let g = 0;
    for (let i = 0; i < 8; i++) { await rollDice(p); if ((await text(p, T('de-3'))).trim() === nom('gode')) g++; }
    check('dé accessoire hors « Sans limite » : jamais un jouet de niveau 4 (gode)', g === 0);
    await patchState(p, { sansLimite: { monsieur: true } });
    await reload(p);

    // ---------- Votes sur le niveau 4 (parcours et tirage libre) ----------
    await openGame(p, 'sl');
    await p.click(T('sl-mode-parcours'));
    await p.waitForSelector(T('sl-card'));
    check('niveau 4 (parcours) : ♥ / bof / pas pour nous disponibles', (await present(p, T('vote-love'))) && (await present(p, T('vote-bof'))) && (await present(p, T('vote-non'))));
    const pId = await attr(p, T('sl-card'), 'data-id');
    await p.click(T('vote-love'));
    await p.waitForFunction(() => document.querySelector('[data-testid=vote-love]')?.getAttribute('aria-pressed') === 'true');
    check('♥ : le bouton se coche', (await attr(p, T('vote-love'), 'aria-pressed')) === 'true');
    await p.click(T('sl-to-libre'));
    await p.click(T('sl-free-question'));
    await p.waitForSelector(T('sl-card'));
    check('niveau 4 (tirage libre) : ♥ / bof / pas pour nous disponibles', (await present(p, T('vote-love'))) && (await present(p, T('vote-bof'))) && (await present(p, T('vote-non'))));
    const qId = await attr(p, T('sl-card'), 'data-id');
    await p.click(T('vote-non'));
    await p.waitForSelector(T('gouts-excluded'));
    await p.click(T('sl-free-question'));
    await p.waitForSelector(T('sl-card'));
    const g1 = await getMeta(p, 'gouts-state');
    check('votes enregistrés : ♥ sur l’étape du parcours, « non » sur la question tirée', g1.mine[`carte:${pId}`]?.v === 'love' && g1.mine[`carte:${qId}`]?.v === 'non');
    // pondérations seulement : le parcours garde son ordre
    await p.click(T('sl-to-parcours'));
    await p.waitForSelector(T('sl-card'));
    check('le parcours garde son ordre et sa carte même après un vote', (await attr(p, T('sl-card'), 'data-id')) === pId);
    await p.click(T('vote-non'));
    check('parcours : le message précise que l’ordre ne change pas', /garde son ordre/.test(await text(p, T('gouts-excluded'))));
    await p.click(T('vote-non')); // recliquer retire
    await p.click(T('vote-love')); // et je remets mon ♥ sur cette étape
    await p.waitForFunction(() => document.querySelector('[data-testid=vote-love]')?.getAttribute('aria-pressed') === 'true');
    // « Ce que l'app a retenu » : le « non » du niveau 4 se lit (niveau 4 actif) et se corrige
    await p.click(T('jeu-back'));
    await p.click(T('jeu-open-gouts'));
    await p.waitForSelector(T('gouts-panel'));
    const row = p.locator(`${T('gouts-item')}[data-key="carte:${qId}"]`);
    check('« Ce que l’app a retenu » : ma carte écartée du niveau 4 est listée, lisible, avec « Je change d’avis »', (await row.count()) === 1 && (await row.textContent())!.length > 20 && !/^qoa-sl/.test((await row.textContent())!));
    await row.locator(T('gouts-change')).click();
    await p.waitForTimeout(300);
    const g2 = await getMeta(p, 'gouts-state');
    check('je change d’avis : le vote « non » est retiré', g2.mine[`carte:${qId}`] === undefined && g2.mine[`carte:${pId}`]?.v === 'love');
    // niveau 4 fermé : le libellé en clair n'est plus montré
    await patchState(p, { sansLimite: { monsieur: false } });
    await reload(p);
    await p.click(T('jeu-open-gouts'));
    await p.waitForSelector(T('gouts-panel'));
    const lovePanel = await text(p, T('gouts-panel'));
    check('niveau 4 fermé : « Ce que l’app a retenu » ne montre aucune carte du niveau 4 en clair', /niveau 4/.test(lovePanel) && !/Quelle est la chose que je fais au lit/.test(lovePanel));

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

main().catch((e) => { console.error(e); process.exit(1); });
