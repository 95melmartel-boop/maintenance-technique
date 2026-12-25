/**
 * Test navigateur réel (Chromium headless, Playwright) — tranche 6 : album partagé + messages personnels.
 *   npx tsx tests/e2e/share.e2e.ts
 * Deux contextes de navigateur (profils et origines distincts) simulent les deux éditions : build demo/madame
 * et build demo/monsieur, servis en local. Toute requête hors origine est bloquée ET comptée (doit rester à 0).
 * 1. Madame choisit la phrase, envoie un MP4 géolocalisé d'environ 500 Mo : strip, chiffrement en flux, fichier
 *    partage-<date>-<n>.bin (téléchargement : pas de partage natif en headless).
 * 2. Inspection du .bin : nom neutre, aucun octet reconnaissable (signatures, noms, GPS, série), entropie élevée.
 * 3. Monsieur ouvre le partage : annonce d'espace, déchiffrement en flux, octets identiques à l'attendu ; aucune
 *    lecture de Blob au-delà de la taille de bloc (4 Mio + 16) dans les deux pages.
 * 4. Mauvaise phrase et fichier altéré : refus, album inchangé. Message personnel : programmé, annulé, envoyé,
 *    reçu, affiché en priorité à l'ouverture (« ♥ d'elle »), puis dans le carnet. Réception via share_target (SW).
 */
import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { GPS_TEXT, SERIAL } from '../fixtures/geo.ts';
import { INIT, SLICE, serve, writeBigMp4 } from './lib.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SCRATCH = process.env.CB_E2E_DIR ?? '/tmp/claude-0/s/774113948898/scratchpad/e2e-share';
const BLOCK = 4 * 1024 * 1024;
const PHRASE = 'notre phrase secrète 2027';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = createRequire(import.meta.url)('playwright') as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Page = any;

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

async function boot(page: Page, origin: string) {
  await page.goto(`${origin}/`);
  await page.waitForSelector('html[data-ready="1"]', { timeout: 90_000 });
  await page.waitForSelector('html[data-opening="playing"]');
  await page.mouse.click(200, 400);
  await page.waitForSelector('html[data-opening="done"]');
}
const openPanel = async (page: Page) => {
  await page.click('[data-testid=tools-btn]');
  await page.click('[data-testid=tools-share]');
  await page.waitForSelector('[data-testid=share-panel]');
};
const setPhrase = async (page: Page, phrase: string) => {
  await page.waitForSelector('[data-testid=share-phrase1]');
  await page.fill('[data-testid=share-phrase1]', phrase);
  await page.fill('[data-testid=share-phrase2]', phrase);
  await page.click('[data-testid=share-phrase-save]');
  await page.waitForSelector('[data-testid=share-tab-album]');
};
const status = (page: Page) => page.getAttribute('[data-testid=share-status]', 'data-state');
const maxRead = (page: Page): Promise<number> => page.evaluate(() => Math.max(0, ...(window as unknown as { __reads: number[] }).__reads));
const idb = (page: Page, store: string) =>
  page.evaluate(async (s: string) => {
    const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
    const all = await new Promise<Array<Record<string, unknown>>>((r) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); });
    db.close();
    return all.map((x) => ({ ...x, blob: undefined, poster: undefined, hasBlob: x.blob instanceof Blob, blobSize: (x.blob as Blob | undefined)?.size }));
  }, store);

async function download(page: Page, click: string, to: string): Promise<string> {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 300_000 }), page.click(click)]);
  await dl.saveAs(to);
  return dl.suggestedFilename();
}

/** Parcourt le fichier en tranches : signatures en clair + histogramme (entropie de Shannon). */
function inspect(path: string, needles: Buffer[]) {
  const fd = openSync(path, 'r');
  const size = statSync(path).size;
  const buf = Buffer.alloc(8 * 1024 * 1024);
  const hist = new Float64Array(256);
  const found = new Set<string>();
  const keep = Math.max(...needles.map((n) => n.length)) - 1;
  let tail: Buffer = Buffer.alloc(0);
  for (let pos = 0; pos < size; ) {
    const n = readSync(fd, buf, 0, buf.length, pos);
    if (n <= 0) break;
    const view = Buffer.concat([tail, buf.subarray(0, n)]);
    for (const x of needles) if (view.includes(x)) found.add(x.toString('latin1'));
    for (let i = 0; i < n; i++) hist[buf[i]]++;
    tail = Buffer.from(view.subarray(Math.max(0, view.length - keep)));
    pos += n;
  }
  closeSync(fd);
  const H = -Array.from(hist).reduce((s, c) => (c ? s + (c / size) * Math.log2(c / size) : s), 0);
  return { size, found: [...found], entropy: H };
}

async function main() {
  const free = statfsSync('/tmp').bavail * statfsSync('/tmp').bsize;
  console.log(`Espace libre avant : ${(free / 1e9).toFixed(1)} Go`);
  if (free < 3.5e9) throw new Error('Moins de 3,5 Go libres : test annulé.');
  rmSync(SCRATCH, { recursive: true, force: true });
  mkdirSync(SCRATCH, { recursive: true });

  for (const ed of ['madame', 'monsieur']) {
    const b = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/build.ts'), '--couple=demo', `--edition=${ed}`], {
      cwd: ROOT, encoding: 'utf8', env: { ...process.env, CB_TEST: '1', CB_BUILD_DIR: join(SCRATCH, 'build') },
    });
    if (b.status !== 0) throw new Error(`build ${ed} : ${b.stderr}`);
  }
  const sM = await serve(join(SCRATCH, 'build', 'demo-madame'));
  const sN = await serve(join(SCRATCH, 'build', 'demo-monsieur'));
  const oM = `http://127.0.0.1:${sM.port}`;
  const oN = `http://127.0.0.1:${sN.port}`;

  const big = join(SCRATCH, 'video-geo-500mo.mp4');
  const { size: bigSize, expectedSlices } = writeBigMp4(big);
  const binPath = join(SCRATCH, 'recu-1.bin');

  const outbound: string[] = [];
  const mk = async (name: string, origin: string, sw: 'allow' | 'block') => {
    const ctx = await chromium.launchPersistentContext(join(SCRATCH, `profile-${name}`), { headless: true, serviceWorkers: sw, acceptDownloads: true });
    await ctx.route('**/*', (route: { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => {
      const u = route.request().url();
      if (u.startsWith(origin) || u.startsWith('blob:') || u.startsWith('data:')) return route.continue();
      outbound.push(u);
      return route.abort();
    });
    await ctx.addInitScript(INIT);
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    page.on('pageerror', (e: Error) => console.log(`pageerror ${name}:`, e.message));
    return { ctx, page };
  };
  const M = await mk('madame', oM, 'block');
  const N = await mk('monsieur', oN, 'allow');
  try {
    // ---------- Madame : phrase, envoi du gros MP4 ----------
    await boot(M.page, oM);
    await openPanel(M.page);
    await setPhrase(M.page, PHRASE);
    const t0 = Date.now();
    await M.page.setInputFiles('[data-testid=share-send-input]', big);
    await M.page.waitForSelector('[data-testid=share-ready]', { timeout: 300_000 });
    const readyText = await M.page.textContent('[data-testid=share-ready]');
    const name = await download(M.page, '[data-testid=share-download]', binPath);
    console.log(`Chiffrement 500 Mo : ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    check('nom neutre partage-<date>-<n>.bin', /^partage-\d{4}-\d{2}-\d{2}-1\.bin$/.test(name), name);
    check('#27 chiffrement en flux : aucune lecture de Blob > 4 Mio + 16 (côté expéditeur)', (await maxRead(M.page)) <= BLOCK + 16, `plus grosse lecture : ${await maxRead(M.page)} o`);
    check('fichier prêt annoncé sans nom d’origine', !/video-geo|\.mp4/.test(readyText ?? ''), readyText ?? '');

    // ---------- Inspection du .bin ----------
    const needles = ['ftypisom', 'ftypmp42', 'Exif\0\0', GPS_TEXT, SERIAL, 'video/mp4', '"type":"album"', '"from":"', 'madame', 'monsieur', 'video-geo', 'partage-'].map((s) => Buffer.from(s, 'latin1'));
    const ins = inspect(binPath, needles);
    check('#26 aucun octet reconnaissable en clair (signatures, noms, GPS, série, type)', ins.found.length === 0, ins.found.join(',') || 'aucun');
    check('#26 entropie ≥ 7,999 bit/octet', ins.entropy >= 7.999, ins.entropy.toFixed(5));
    const blocks = Math.ceil((bigSize + 400) / BLOCK);
    check('#26 taille arrondie au bloc (4 Mio) : fichier = en-tête + n blocs pleins', ins.size === 30 + blocks * (BLOCK + 16), `${ins.size} o, ${blocks} blocs`);
    const head = readFileSync(binPath).subarray(0, 30);
    check('#26 en-tête minimal (version 1, blocs 2^22, ≥ 600 000 itérations)', head[0] === 1 && head[1] === 22 && head.readUInt32BE(2) >= 600_000);

    // ---------- Monsieur : mauvaise phrase, puis bonne phrase ----------
    await boot(N.page, oN);
    await openPanel(N.page);
    await setPhrase(N.page, 'une toute autre phrase secrète');
    await N.page.setInputFiles('[data-testid=share-receive-input]', binPath);
    await N.page.waitForFunction(() => ['refused', 'confirm'].includes(document.querySelector('[data-testid=share-status]')?.getAttribute('data-state') ?? ''), null, { timeout: 120_000 });
    const wrongTxt = (await N.page.textContent('[data-testid=share-status]')) ?? '';
    check('#28 mauvaise phrase : refus net, message clair en français', (await status(N.page)) === 'refused' && /phrase secrète.*Rien n'a été ajouté\./.test(wrongTxt), wrongTxt);
    check('#28 mauvaise phrase : album et base intacts', (await idb(N.page, 'album')).length === 0);

    await N.page.click('[data-testid=share-phrase-change]');
    await setPhrase(N.page, PHRASE);
    await N.page.evaluate(() => ((window as unknown as { __reads: number[] }).__reads = []));
    const t1 = Date.now();
    await N.page.setInputFiles('[data-testid=share-receive-input]', binPath);
    await N.page.waitForSelector('[data-testid=share-status][data-state=confirm], [data-testid=share-status][data-state=refused]', { timeout: 300_000 });
    const announce = (await N.page.textContent('[data-testid=share-status]')) ?? '';
    console.log(`Déchiffrement 500 Mo : ${((Date.now() - t1) / 1000).toFixed(1)} s`);
    check('estimation annoncée avant import', /va occuper 500(,\d)? Mo.*il restera .+ autorisés par le navigateur/.test(announce), announce);
    check('#27 déchiffrement en flux : aucune lecture de Blob > 4 Mio + 16 (côté destinataire)', (await maxRead(N.page)) <= BLOCK + 16, `plus grosse lecture : ${await maxRead(N.page)} o`);
    check('rien n’est écrit avant confirmation', (await idb(N.page, 'album')).length === 0);
    await N.page.click('[data-testid=share-confirm]');
    await N.page.waitForSelector('[data-testid=share-status][data-state=done]', { timeout: 120_000 });
    const rec = await N.page.evaluate(async ({ slice }: { slice: number }) => {
      const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('calendrier-boudoir'); q.onsuccess = () => r(q.result); });
      const all = await new Promise<Array<{ origin: string; kind: string; from: string; size: number; blob: Blob }>>((r) => { const q = db.transaction('album').objectStore('album').getAll(); q.onsuccess = () => r(q.result); });
      db.close();
      const v = all[0];
      const hashes: string[] = [];
      for (let o = 0; o < v.blob.size; o += slice) {
        const d = await crypto.subtle.digest('SHA-256', await v.blob.slice(o, o + slice).arrayBuffer());
        hashes.push([...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join(''));
      }
      const head = new TextDecoder('latin1').decode(await v.blob.slice(0, 4096).arrayBuffer());
      return { n: all.length, origin: v.origin, kind: v.kind, from: v.from, size: v.size, blobSize: v.blob.size, hashes, head };
    }, { slice: SLICE });
    check('album : 1 média, origine « album », de madame, vidéo', rec.n === 1 && rec.origin === 'album' && rec.from === 'madame' && rec.kind === 'video');
    check('#27 octets identiques à l’attendu après chiffrement puis déchiffrement (strip GPS inclus)', rec.blobSize === bigSize && rec.hashes.length === expectedSlices.length && rec.hashes.every((x: string, i: number) => x === expectedSlices[i]), `${rec.hashes.length} tranches de 16 Mio comparées`);
    check('GPS et numéro de série absents du média reçu', !rec.head.includes(GPS_TEXT) && !rec.head.includes(SERIAL));
    const used = Number(await N.page.getAttribute('[data-testid=storage]', 'data-used'));
    check('budget : l’album compte dans l’espace utilisé (20 Go)', used >= bigSize, `${used} o`);
    check('calendrier de monsieur inchangé (album = espace distinct)', (await idb(N.page, 'media')).every((m: Record<string, unknown>) => m.origin === 'seance'));
    check('2e ouverture du même fichier : pas de doublon', await (async () => {
      await N.page.setInputFiles('[data-testid=share-receive-input]', binPath);
      await N.page.waitForSelector('[data-testid=share-status][data-state=refused]', { timeout: 300_000 });
      return /déjà dans l'album/.test((await N.page.textContent('[data-testid=share-status]')) ?? '') && (await idb(N.page, 'album')).length === 1;
    })());
    check('fichier de sa propre édition refusé', await (async () => {
      // le .bin de madame, ouvert chez madame
      await M.page.setInputFiles('[data-testid=share-receive-input]', binPath);
      await M.page.waitForSelector('[data-testid=share-status][data-state=refused]', { timeout: 300_000 });
      return /votre propre téléphone/.test((await M.page.textContent('[data-testid=share-status]')) ?? '');
    })());
    rmSync(big);

    // ---------- Messages personnels : madame écrit, programme, annule, envoie ----------
    await M.page.click('[data-testid=share-tab-message]');
    await M.page.waitForSelector('[data-testid=share-tab-message][aria-pressed=true]');
    await M.page.fill('[data-testid=msg-text]', 'Ce message sera annulé');
    await M.page.click('[data-testid=msg-schedule]');
    await M.page.waitForSelector('[data-testid=outbox-item]');
    check('message programmé visible, « pas encore envoyé », annulation non garantie après envoi dite', /pas encore envoyé/.test((await M.page.textContent('[data-testid=outbox]')) ?? '') && /n’est pas garantie/.test((await M.page.textContent('[data-testid=cancel-note]')) ?? ''));
    await M.page.click('[data-testid=outbox-cancel]');
    await M.page.waitForSelector('[data-testid=share-status][data-state=done]');
    check('annulation tant que non envoyé', (await idb(M.page, 'outbox')).length === 0);
    const now = new Date();
    const past = new Date(now.getTime() - 86_400_000);
    const iso = `${past.getFullYear()}-${String(past.getMonth() + 1).padStart(2, '0')}-${String(past.getDate()).padStart(2, '0')}`;
    await M.page.fill('[data-testid=msg-text]', 'Je pense à toi ce soir');
    await M.page.click('[data-testid=msg-when-date]');
    await M.page.fill('[data-testid=msg-date]', iso);
    await M.page.click('[data-testid=msg-preview]');
    await M.page.waitForSelector('[data-testid=share-preview]');
    check('aperçu animé avant envoi', /Je pense à toi ce soir/.test((await M.page.textContent('[data-testid=share-preview]')) ?? '') && /de lui|d’elle/.test((await M.page.textContent('[data-testid=share-preview]')) ?? ''));
    await M.page.mouse.click(10, 10);
    await M.page.click('[data-testid=msg-schedule]');
    await M.page.waitForSelector('[data-testid=outbox-item]');
    const msgBin = join(SCRATCH, 'recu-2.bin');
    await M.page.click('[data-testid=outbox-send]');
    await M.page.waitForSelector('[data-testid=share-ready]');
    const n2 = await download(M.page, '[data-testid=share-download]', msgBin);
    check('message : fichier chiffré au nom neutre (n° 2)', /^partage-\d{4}-\d{2}-\d{2}-2\.bin$/.test(n2), n2);
    await M.page.waitForSelector('[data-testid=outbox-item][data-state=sent]');
    check('message envoyé : plus annulable', (await M.page.$$('[data-testid=outbox-cancel]')).length === 0);
    const mb = inspect(msgBin, ['Je pense', 'message', 'madame'].map((s) => Buffer.from(s)));
    check('#33 message chiffré : texte absent du fichier, taille arrondie', mb.found.length === 0 && mb.size === 30 + 16384 + 16, `${mb.size} o`);

    // ---------- Monsieur reçoit le message (fichier altéré d'abord) ----------
    const bad = readFileSync(msgBin);
    bad[bad.length - 5] ^= 1;
    const badPath = join(SCRATCH, 'altere.bin');
    writeFileSync(badPath, bad);
    await N.page.setInputFiles('[data-testid=share-receive-input]', badPath);
    await N.page.waitForSelector('[data-testid=share-status][data-state=refused]');
    check('#28 fichier altéré : refus, rien importé', (await idb(N.page, 'inbox')).length === 0 && (await idb(N.page, 'album')).length === 1);
    await N.page.setInputFiles('[data-testid=share-receive-input]', msgBin);
    await N.page.waitForSelector('[data-testid=share-status][data-state=done]');
    check('#32 message reçu (en attente, non affiché)', (await idb(N.page, 'inbox')).length === 1 && (await idb(N.page, 'inbox'))[0].state === 'pending');
    await N.page.click('[data-testid=share-close]');
    await N.page.reload();
    await N.page.waitForSelector('html[data-ready="1"]', { timeout: 90_000 });
    await N.page.waitForSelector('html[data-opening="playing"]');
    await N.page.waitForSelector('.sp__msg .sp__sign[data-personal="1"]');
    const shown = (await N.page.textContent('.sp__msg')) ?? '';
    check('#32 message personnel affiché à l’ouverture, avant la rotation, avec « ♥ d’elle »', /Je pense à toi ce soir/.test(shown) && /♥ d’elle/.test(shown), shown);
    await N.page.mouse.click(200, 400);
    await N.page.waitForSelector('html[data-opening="done"]');
    await N.page.reload();
    await N.page.waitForSelector('html[data-ready="1"]', { timeout: 90_000 });
    await N.page.waitForSelector('html[data-opening="playing"]');
    await N.page.waitForSelector('.sp__msg');
    const second = (await N.page.textContent('.sp__msg')) ?? '';
    check('#32 affiché une seule fois (2e ouverture = rotation)', !/Je pense à toi/.test(second) && !(await N.page.$('.sp__sign[data-personal="1"]')), second);
    await N.page.mouse.click(200, 400);
    await N.page.waitForSelector('html[data-opening="done"]');
    await openPanel(N.page);
    await N.page.click('[data-testid=share-tab-carnet]');
    check('#32 message rangé dans le carnet, relisible', /Je pense à toi ce soir/.test((await N.page.textContent('[data-testid=carnet]')) ?? ''));
    await N.page.click('[data-testid=share-close]');

    // ---------- share_target : le service worker reçoit le POST multipart et passe le fichier à l'app ----------
    const msg3 = join(SCRATCH, 'recu-3.bin');
    await M.page.fill('[data-testid=msg-text]', 'Reçu par le partage Android');
    await M.page.click('[data-testid=msg-schedule]');
    await M.page.waitForSelector('[data-testid=outbox-send]');
    await M.page.click('[data-testid=outbox-send]');
    await M.page.waitForSelector('[data-testid=share-ready]');
    await download(M.page, '[data-testid=share-download]', msg3);
    await N.page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30_000 }).catch(() => undefined);
    const b64 = readFileSync(msg3).toString('base64');
    const posted = await N.page.evaluate(async (data: string) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const f = new FormData();
      f.append('partage', new File([bytes], 'partage-2027-01-01-1.bin', { type: 'application/octet-stream' }));
      const r = await fetch('./share-target', { method: 'POST', body: f });
      return { ok: r.ok, url: r.url, controlled: !!navigator.serviceWorker.controller };
    }, b64);
    check('share_target : le service worker intercepte le POST et redirige vers l’app', posted.controlled && posted.ok && /\?share=1/.test(posted.url), JSON.stringify(posted));
    await N.page.goto(`${oN}/?share=1`);
    await N.page.waitForSelector('html[data-ready="1"]', { timeout: 90_000 });
    await N.page.waitForSelector('html[data-opening="playing"]');
    await N.page.mouse.click(200, 400);
    await N.page.waitForSelector('[data-testid=share-panel]');
    await N.page.waitForSelector('[data-testid=share-status][data-state=done]', { timeout: 30_000 });
    const inbox = await idb(N.page, 'inbox');
    check('share_target : fichier ouvert automatiquement, message reçu, cache vidé', inbox.length === 2 && (await N.page.evaluate(async () => (await (await caches.open('cb-share-inbox')).keys()).length)) === 0, `${inbox.length} messages`);
    check('manifeste : share_target POST multipart déclaré', await N.page.evaluate(async () => { const m = await (await fetch('./manifest.webmanifest')).json(); return m.share_target?.method === 'POST' && m.share_target.enctype === 'multipart/form-data' && m.share_target.params.files[0].name === 'partage'; }));

    check('#25/#33 zéro requête réseau hors origine (deux éditions)', outbound.length === 0, outbound.join(' '));
    check('#6 lectures de Blob ≤ bloc dans les deux pages', (await maxRead(M.page)) <= BLOCK + 16 && (await maxRead(N.page)) <= BLOCK + 16);
  } finally {
    await M.ctx.close().catch(() => undefined);
    await N.ctx.close().catch(() => undefined);
    sM.server.close();
    sN.server.close();
    rmSync(big, { force: true });
    rmSync(binPath, { force: true });
  }
  console.log(failures ? `\n${failures} ÉCHEC(S)` : '\nTOUT PASSE');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
