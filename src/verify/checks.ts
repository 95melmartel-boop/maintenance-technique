/**
 * Contrôles du vérificateur (tranche 1). Lecture seule sur assets/ et build/.
 * Usage : npx tsx src/verify/checks.ts --couple=<id>
 * Prérequis : build/<couple>-madame et build/<couple>-monsieur déjà construits.
 * Sortie non nulle si un contrôle échoue.
 */
import { createHash } from 'node:crypto';
import { existsSync, openAsBlob, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { frenchHolidays } from '../calendar/holidays.ts';
import { buildMonthGrid } from '../calendar/grid.ts';
import { stripMetadata } from '../media/strip/index.ts';
import { IDBFactory } from 'fake-indexeddb';
import { buildIcs } from '../couple/ics.ts';
import { mergeItems } from '../couple/merge.ts';
import { create, edit, emptyNote, emptyRdv, resolve as resolveConflict, startOf, tombstone, type Item, type RdvData } from '../couple/model.ts';
import { CoupleRepo } from '../couple/repo.ts';
import { DB_VERSION, MediaStore } from '../media/db.ts';
import { openShare } from '../share/channel.ts';
import { checkPhrase, makeBaseKey, normalizePhrase } from '../share/crypto.ts';
import { hasValidShareHeader } from '../share/incoming.ts';
import { ambianceAvailable, cardOfDay, eligible, effectiveLevel, soirAnswer, soirVisible } from '../jeux/engine.ts';
import { validateAll, type Card } from '../jeux/schema.ts';
import { validateDefisAll, type Pair } from '../defis/schema.ts';
import { applyOffer, applyState, buildLaunch, buildStateBody, effectiveLevel as defisLevel, eligiblePairs, emptyState as emptyDefis, parseOffer, reveal, viewOf, type DefisState } from '../defis/engine.ts';
import { buildOfferFile } from '../defis/store.ts';
import { applyBody, buildBody, clearVote, emptyGouts, isExcluded, isFavorite, recordPass, setVote as setGout, shouldSuggestLower } from '../gouts/engine.ts';
import { buildReport, browserOf, noteError, lastErrorCode, safeCode, safeScreen } from '../support/report.ts';
import { validateNews } from '../support/news-schema.ts';
import { drawNext } from '../jeux/engine.ts';
import { ownLevel, capLevel } from '../jeux/engine.ts';
import { emptyState as emptyJeux, sanitize as sanitizeJeux } from '../jeux/state.ts';
import { parseStateBody } from '../defis/engine.ts';
import { validateDieux } from '../dieux/schema.ts';
import { accordMatch, capsuleOpen, emptyIdees, envieState, makeEscape, openCases, put, safeLink, setVote, tryEscape, type IdeesState } from '../idees/model.ts';

/** Empreinte de la version sans métadonnées (celle que le build copie), ou null si refusée. */
async function strippedSha(p: string): Promise<string | null> {
  try {
    const { blob } = await stripMetadata(await openAsBlob(p));
    const h = createHash('sha256');
    for await (const c of blob.stream() as unknown as AsyncIterable<Uint8Array>) h.update(c);
    return h.digest('hex');
  } catch {
    return null;
  }
}

const ROOT = resolve(import.meta.dirname, '..', '..');
const couple = process.argv.find((a) => a.startsWith('--couple='))?.slice(9) ?? 'demo';
const results: Array<{ id: string; ok: boolean; detail: string }> = [];
const check = (id: string, ok: boolean, detail: string) => results.push({ id, ok, detail });
/** Point mineur : signalé (WARN) sans faire échouer le contrôle. */
const warns: Array<{ id: string; detail: string }> = [];
const warn = (id: string, ok: boolean, detail: string) => (ok ? check(id, true, detail) : void warns.push({ id, detail }));

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');
const isText = (p: string) => /\.(js|css|html|webmanifest|json|txt|svg)$/i.test(p);

const config = JSON.parse(readFileSync(join(ROOT, 'client.config.json'), 'utf8')) as { pin: string; instance: string };
const assetsDir = join(ROOT, 'assets', couple);
// Médias « duo » (deux personnes, voulus dans les deux éditions : choix explicite du couple) : exemptés de #12.
const duoNames = new Set<string>();
try {
  const mf = JSON.parse(readFileSync(join(assetsDir, 'manifest.json'), 'utf8')) as { madame: { months: { media: { file: string; duo?: boolean }[] }[] }; monsieur: { months: { media: { file: string; duo?: boolean }[] }[] } };
  for (const p of [mf.madame, mf.monsieur]) for (const m of p.months) for (const md of m.media) if (md.duo === true) duoNames.add(md.file);
} catch {
  /* pas de manifeste lisible : aucune exemption */
}
const both = async (dir: string) => {
  const files = walk(dir);
  const raw = files.map(sha);
  const stripped = (await Promise.all(files.map(strippedSha))).filter((h): h is string => h !== null);
  return new Set([...raw, ...stripped]);
};
// Brut ET version sans métadonnées (le build retire EXIF/GPS à la copie depuis la tranche 2).
const srcHashesAll = { madame: await both(join(assetsDir, 'madame')), monsieur: await both(join(assetsDir, 'monsieur')) };

// Les hachages « duo » sont retirés du contrôle de fuite (#12 étanchéité) mais gardés pour la provenance.
const duoHashes = new Set<string>();
for (const person of ['madame', 'monsieur'] as const) {
  for (const f of walk(join(assetsDir, person))) {
    if (duoNames.has(f.split('/').pop() ?? '')) {
      duoHashes.add(sha(f));
      const st = await strippedSha(f);
      if (st) duoHashes.add(st);
    }
  }
}
const srcHashes = {
  madame: new Set([...srcHashesAll.madame].filter((h) => !duoHashes.has(h))),
  monsieur: new Set([...srcHashesAll.monsieur].filter((h) => !duoHashes.has(h))),
};

for (const edition of ['madame', 'monsieur'] as const) {
  const out = join(ROOT, 'build', `${couple}-${edition}`);
  if (!existsSync(out)) {
    check(`build-${edition}`, false, `${out} absent`);
    continue;
  }
  const files = walk(out);
  const own = edition; // l'édition X ne doit PAS contenir les médias de X
  const other = edition === 'madame' ? 'monsieur' : 'madame';
  const hashes = files.map((f) => [f, sha(f)] as const);
  const leaks = hashes.filter(([, h]) => srcHashes[own].has(h)).map(([f]) => relative(ROOT, f));
  check(`#12 étanchéité ${edition}`, leaks.length === 0, leaks.length ? `médias de ${own} trouvés : ${leaks.join(', ')}` : `0 média de ${own}`);
  const present = new Set(hashes.map(([, h]) => h));
  const mediaFiles = files.filter((f) => relative(out, f).startsWith('media'));
  const unknown = mediaFiles.filter((f) => !srcHashesAll[other].has(sha(f))).map((f) => relative(out, f));
  check(`#12 provenance ${edition}`, unknown.length === 0 && mediaFiles.length > 0, unknown.length ? `médias d'origine inconnue : ${unknown.join(', ')}` : `${mediaFiles.length} médias, tous issus de ${other} (brut ou sans métadonnées)`);
  void present;

  const named = files.map((f) => relative(out, f)).filter((f) => [couple, config.instance].some((s) => f.toLowerCase().includes(s.toLowerCase())));
  check(`#21 noms anonymes ${edition}`, named.length === 0, named.length ? named.join(', ') : 'aucun identifiant client dans les noms');

  const text = files.filter(isText).map((f) => [relative(out, f), readFileSync(f, 'utf8')] as const);
  const pinHits = text.filter(([, t]) => t.includes(config.pin)).map(([f]) => f);
  check(`PIN absent ${edition}`, pinHits.length === 0, pinHits.length ? pinHits.join(', ') : 'PIN absent du build');
  // Tranche 6 : aucun crochet de test dans le build ; share_target déclaré ; script du service worker présent.
  const hooks = text.filter(([, t]) => /__cbPosterOverride|cb-test-lock|__CB_TEST__|__cb[A-Z]\w*|CB_TEST/.test(t)).map(([f]) => f);
  check(`#27 aucun crochet de test ${edition}`, hooks.length === 0, hooks.length ? hooks.join(', ') : 'aucun crochet de test dans le build');
  const wm = text.find(([f]) => f === 'manifest.webmanifest');
  const st = wm ? (JSON.parse(wm[1]) as { share_target?: { method?: string; enctype?: string } }).share_target : undefined;
  check(`#26 share_target ${edition}`, st?.method === 'POST' && st.enctype === 'multipart/form-data' && files.some((f) => relative(out, f) === 'share-target-sw.js'), st ? 'POST multipart + share-target-sw.js' : 'share_target absent');
  // Un espace de noms XML (xmlns="http://www.w3.org/2000/svg") est un identifiant, jamais chargé : exclu.
  const stripNs = (t: string) => t.replace(/xmlns(?::[\w-]+)?\s*=\s*(["'])[^"']*\1/g, '');
  // Tranche 6 (mineurs) : le service worker de réception n'accepte qu'un en-tête de partage chiffré valide.
  const swt = text.find(([f]) => f === 'share-target-sw.js')?.[1] ?? '';
  check(`#26 réception : en-tête validé par le service worker ${edition}`, /600000/.test(swt) && /10000000/.test(swt), 'bornes d’itérations présentes dans share-target-sw.js');
  const urls = text.flatMap(([f, t]) => [...stripNs(t).matchAll(/(?:https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}[^\s"'`)]*/gi)].map((m) => `${f}: ${m[0]}`));
  // Workbox embarque un lien de documentation dans un message console.warn : non chargé.
  const realUrls = urls.filter((u) => !/workbox-[^:]+\.js: https:\/\/bit\.ly\/wb-precache/.test(u));
  check(`#1 aucune URL externe ${edition}`, realUrls.length === 0, realUrls.length ? realUrls.join(' | ') : 'aucune URL externe hors message workbox');
}

const hol = frenchHolidays(2027).map((h) => h.iso);
const expected = ['2027-01-01', '2027-03-29', '2027-05-01', '2027-05-06', '2027-05-08', '2027-05-17', '2027-07-14', '2027-08-15', '2027-11-01', '2027-11-11', '2027-12-25'];
check('fériés 2027', JSON.stringify(hol) === JSON.stringify(expected), hol.join(','));
const mondayFirst = Array.from({ length: 12 }, (_, i) => buildMonthGrid(2027, i + 1)).every((g) => g.weeks.every((w) => w.days[0].weekday === 1));
check('semaine commençant lundi', mondayFirst, '12 mois');

// ----------------------------------------------------------------------------- tranche 7 : coin du couple
const T0 = new Date(2027, 2, 4, 12, 0).getTime();
const mk = (o: Partial<RdvData> = {}): RdvData => ({ ...emptyRdv('madame'), publicTitle: 'Dîner', date: '2027-03-06', time: '20:00', ...o });
const apply = (l: Item[], r: Item[]): Item[] => {
  const m = new Map(l.map((i) => [i.id, i]));
  for (const c of mergeItems(l, r).changed) m.set(c.id, c);
  return [...m.values()];
};
const visibleOf = (l: Item[]) => JSON.stringify(l.filter((i) => !i.deleted).map((i) => [i.id, i.d]).sort());
{
  // #35 fusion : rejeu, ancien fichier, pierre tombale, conflit, convergence
  const base = create('rdv', mk(), 'madame', T0);
  const a = edit(base, mk({ place: 'A' }), 'madame', T0 + 10);
  const b = edit(base, mk({ place: 'B' }), 'monsieur', T0 + 20);
  const same = apply([a], [a]);
  check('#35 rejeu du même fichier : rien ne change', same[0] === a && mergeItems([a], [a]).changed.length === 0, 'fusion idempotente');
  const dead = tombstone(a, 'madame', T0 + 30);
  const afterOld = apply([dead], [base, a]);
  check('#35 pierre tombale : un ancien fichier ne ressuscite pas l’élément', afterOld[0].deleted && afterOld[0].rev === dead.rev, 'supprimé reste supprimé');
  const prop = apply([a], [dead]);
  check('#35 suppression propagée', prop[0].deleted === true, 'pierre tombale reçue');
  const c1 = apply([a], [b]);
  check('#35 conflit : les deux versions conservées, rejeu stable', c1[0].conflicts.length === 1 && apply(c1, [b])[0] === c1[0] && apply(c1, [a])[0] === c1[0], `affichée « ${(c1[0].d as RdvData).place} », autre conservée`);
  const res = resolveConflict(c1[0], c1[0].conflicts[0], 'madame', T0 + 100);
  const afterRes = apply(apply([res], [a]), [b]);
  check('#35 conflit tranché : les versions écartées rejouées ne rouvrent pas le conflit', afterRes[0].conflicts.length === 0 && afterRes[0].rev === res.rev, 'pas de conflit fantôme');
  const x = edit(base, mk({ place: 'X' }), 'madame', T0 + 50);
  const y = edit(base, mk({ place: 'Y' }), 'monsieur', T0 + 50);
  check('#35 deux éditions simultanées (même milliseconde) : même version affichée des deux côtés', (apply([x], [y])[0].d as RdvData).place === (apply([y], [x])[0].d as RdvData).place, 'départage déterministe');
  const n1 = create('note', { ...emptyNote(), title: 'Cadeaux' }, 'monsieur', T0);
  const M = apply([a, n1], []);
  const N = apply(apply([], [a, n1]), [tombstone(n1, 'monsieur', T0 + 5)]);
  check('#35 convergence : après échange dans les deux sens, mêmes éléments visibles', visibleOf(apply(M, N)) === visibleOf(apply(N, M)), 'état identique');
  // Ancêtre trop ancien (historique borné à 100) : faux conflit, sans perte
  let cur = base;
  for (let i = 0; i < 150; i++) cur = edit(cur, mk({ place: 'p' + i }), 'madame', T0 + 1000 + i);
  warn('#35 historique borné : un très ancien fichier rejoué ne crée pas de conflit', apply([cur], [base])[0].conflicts.length === 0, '150 modifications puis rejeu de la version d’origine : faux conflit (rien de perdu)');

  // #34 .ics : jamais de titre secret, de lieu, de note, de tenue ni de catégorie
  const bad: string[] = [];
  for (const d of [mk({ discreet: true, secretTitle: 'SECRETXYZ', place: 'LIEUXYZ', note: 'NOTEXYZ', cat: 'coquine' }), mk({ cat: 'surprise', place: 'LIEUXYZ', outfit: 'TENUEXYZ', note: 'NOTEXYZ', secretTitle: 'SECRETXYZ' }), mk({ cat: 'coquine', discreet: false, place: 'LIEUXYZ', note: 'NOTEXYZ' }), mk({ cat: 'sortie', discreet: false, place: 'LIEUXYZ', note: 'NOTEXYZ' })]) {
    const ics = buildIcs('id1', d, { alarmMin: 60, now: T0 });
    for (const w of ['SECRETXYZ', 'LIEUXYZ', 'NOTEXYZ', 'TENUEXYZ', 'LOCATION', 'DESCRIPTION:NOTE', 'CATEGORIES']) if (ics.includes(w)) bad.push(`${d.cat}/${d.discreet ? 'discret' : 'non discret'}:${w}`);
  }
  check('#34 .ics : titre public seulement (ni lieu, ni note, ni tenue, ni titre secret)', bad.length === 0, bad.length ? `fuites : ${bad.join(', ')}` : 'aucune fuite');
  const icsEmoji = buildIcs('id2', mk({ publicTitle: 'a'.repeat(65) + '🔥é' }), { alarmMin: 60, now: T0 });
  warn('#34 .ics : pliage des lignes sans couper un caractère', !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(icsEmoji), 'une paire de substitution (émoji) coupée par le pliage devient « � »');

  // #39 surprise : le lieu secret n'entre jamais dans un fichier de synchronisation avant dévoilement
  const mem = new Map<string, Item>();
  const meta = new Map<string, unknown>();
  const store = { listCouple: async () => [...mem.values()], putCouple: async (l: Item[]) => void l.forEach((i) => mem.set(i.id, i)), getMeta: async <T>(k: string) => meta.get(k) as T | undefined, setMeta: async (k: string, v: unknown) => void meta.set(k, v) };
  let now = T0;
  const repo = new CoupleRepo(store, 'madame', () => now);
  const sp = create('rdv', mk({ cat: 'surprise', discreet: true, secretTitle: 'SURPRISE', outfit: 'chic', placeHidden: true }), 'madame', T0);
  await repo.save(sp);
  await repo.setPlace(sp.id, 'HOTELSECRET');
  const key = await makeBaseKey('une phrase de contrôle assez longue');
  const body = await (await openShare(await repo.buildSync(key, { blockLog2: 12 }), key, 'monsieur')).body.text();
  check('#39 surprise : le lieu secret n’est pas dans le fichier de synchronisation avant l’heure', !body.includes('HOTELSECRET') && !JSON.stringify([...mem.values()]).includes('HOTELSECRET'), 'fichier déchiffré et éléments stockés inspectés');
  let refused = false;
  try { await repo.revealPlace(sp); } catch { refused = true; }
  check('#39 surprise : dévoilement refusé avant l’heure', refused, 'revealPlace avant l’heure');
  now = startOf(sp.d) + 1;
  await repo.revealPlace(sp);
  const body2 = await (await openShare(await repo.buildSync(key, { blockLog2: 12 }), key, 'monsieur')).body.text();
  check('#39 surprise : le lieu voyage seulement après dévoilement', body2.includes('HOTELSECRET'), 'présent après l’heure et le dévoilement');
  const del = await repo.remove((await repo.list())[0]);
  check('#35 suppression : la pierre tombale ne garde ni titre secret ni lieu', del.deleted && !JSON.stringify(del).includes('SURPRISE') && !JSON.stringify(del).includes('HOTELSECRET'), 'contenu vidé');

  // Migration IndexedDB v3 → v5 sur base remplie (la base v3 passe par v4 puis v5 en une ouverture)
  const factory = new IDBFactory();
  await new Promise<void>((ok, ko) => {
    const q = factory.open('calendrier-boudoir', 3);
    q.onupgradeneeded = () => {
      const db = q.result;
      db.createObjectStore('media', { keyPath: 'id' }).createIndex('month', 'month');
      db.createObjectStore('meta');
      db.createObjectStore('blur', { keyPath: 'month' });
      for (const n of ['album', 'inbox', 'outbox']) db.createObjectStore(n, { keyPath: 'id' });
    };
    q.onsuccess = () => {
      const db = q.result;
      const t = db.transaction(['media', 'meta', 'album', 'inbox', 'outbox'], 'readwrite');
      for (let m = 1; m <= 12; m++) t.objectStore('media').put({ id: 'm' + m, month: m, order: 0, cover: true, origin: 'client', kind: 'photo', mime: 'image/png', size: 2, blob: new Blob(['p' + m % 10]), poster: null, caption: 'c' + m, crop: null, addedAt: m });
      t.objectStore('meta').put({ k: 1 }, 'share-key-test');
      t.objectStore('album').put({ id: 'a1', origin: 'album', from: 'madame', kind: 'photo', mime: 'image/png', size: 3, blob: new Blob(['xyz']), poster: null, modified: 1, receivedAt: 1 });
      t.objectStore('inbox').put({ id: 'i1', from: 'madame', text: 'bonjour', notBefore: null, modified: 1, receivedAt: 1, state: 'pending' });
      t.objectStore('outbox').put({ id: 'o1', text: 'coucou', notBefore: null, modified: 1, state: 'scheduled' });
      t.oncomplete = () => (db.close(), ok());
      t.onerror = () => ko(t.error);
    };
  });
  const s4 = await MediaStore.open({ factory });
  const media = await s4.listAll();
  const okBlobs = (await Promise.all(media.map(async (r) => (await r.blob.text()) === 'p' + (r.month % 10)))).every(Boolean);
  check('migration IndexedDB v3→v5 : base remplie intacte, magasins « couple » et « defimedia » créés', DB_VERSION === 5 && s4.storeNames().includes('defimedia') && media.length === 12 && okBlobs && (await s4.listAlbum()).length === 1 && (await s4.listInbox()).length === 1 && (await s4.listOutbox()).length === 1 && (await s4.getMeta('share-key-test')) !== undefined && (await s4.listCouple()).length === 0, '12 médias (octets), album, carnet, messages programmés, meta');
  s4.close();

  // Migration IndexedDB v4 → v5 : vraie base v4 (magasins de la tranche 7, éléments du coin du couple) remplie
  const f4 = new IDBFactory();
  const coupleItem = create('rdv', mk({ discreet: true, secretTitle: 'SECRETV4', place: 'LIEUV4' }), 'madame', T0);
  await new Promise<void>((ok, ko) => {
    const q = f4.open('calendrier-boudoir', 4);
    q.onupgradeneeded = () => {
      const db = q.result;
      db.createObjectStore('media', { keyPath: 'id' }).createIndex('month', 'month');
      db.createObjectStore('meta');
      db.createObjectStore('blur', { keyPath: 'month' });
      for (const n of ['album', 'inbox', 'outbox', 'couple']) db.createObjectStore(n, { keyPath: 'id' });
    };
    q.onsuccess = () => {
      const db = q.result;
      const t = db.transaction(['media', 'meta', 'album', 'couple', 'outbox'], 'readwrite');
      for (let m = 1; m <= 12; m++) t.objectStore('media').put({ id: 'm' + m, month: m, order: 0, cover: true, origin: 'client', kind: 'photo', mime: 'image/png', size: 2, blob: new Blob(['p' + (m % 10)]), poster: null, caption: 'c' + m, crop: null, addedAt: m });
      t.objectStore('meta').put({ k: 1 }, 'jeux-state');
      t.objectStore('album').put({ id: 'a1', origin: 'album', from: 'madame', kind: 'photo', mime: 'image/png', size: 3, blob: new Blob(['xyz']), poster: null, modified: 1, receivedAt: 1 });
      t.objectStore('outbox').put({ id: 'o1', text: 'coucou', notBefore: null, modified: 1, state: 'scheduled' });
      t.objectStore('couple').put(coupleItem);
      t.oncomplete = () => (db.close(), ok());
      t.onerror = () => ko(t.error);
    };
  });
  const s5 = await MediaStore.open({ factory: f4 });
  const m5 = await s5.listAll();
  const couple5 = await s5.listCouple();
  const blobs5 = (await Promise.all(m5.map(async (r) => (await r.blob.text()) === 'p' + (r.month % 10)))).every(Boolean);
  await s5.putDefiMedia({ id: 'd1', entryId: 'e1', kind: 'photo', size: 3, blob: new Blob(['abc']), createdAt: 1 });
  check('migration IndexedDB v4→v5 : base v4 remplie intacte (médias, album, couple, meta), magasin « defimedia » utilisable', m5.length === 12 && blobs5 && (await s5.listAlbum()).length === 1 && (await s5.listOutbox()).length === 1 && couple5.length === 1 && JSON.stringify(couple5[0]) === JSON.stringify(coupleItem) && (await s5.getMeta('jeux-state')) !== undefined && (await s5.listDefiMedia()).length === 1 && (await s5.usage()) >= 3 + 3 + 24, 'tout intact ; usage() compte defimedia');
  s5.close();
}

// ----------------------------------------------------------------------------- tranche 6 : mineurs reportés
check('#25 phrase secrète : 20 caractères minimum (après normalisation)', checkPhrase('a'.repeat(19)) !== null && checkPhrase('a'.repeat(20)) === null && checkPhrase(' '.repeat(5) + 'a'.repeat(19) + ' '.repeat(5)) !== null, 'refus à 19, accepté à 20, espaces non comptés');
check('#25 phrase : comparaison NFKC (é composé = décomposé ; espace insécable = espace)', normalizePhrase('cafe\u0301   du  matin') === normalizePhrase('caf\u00e9 du\u00a0matin'), 'même normalisation que la clé');
{
  const head = (v: number, log2: number, it: number) => {
    const h = new Uint8Array(30);
    h[0] = v; h[1] = log2;
    new DataView(h.buffer).setUint32(2, it);
    return h;
  };
  check('#26 réception : seuls les fichiers à en-tête chiffré valide sont gardés', hasValidShareHeader(head(1, 22, 600_000), 100) && !hasValidShareHeader(head(2, 22, 600_000), 100) && !hasValidShareHeader(head(1, 22, 1000), 100) && !hasValidShareHeader(head(1, 30, 600_000), 100) && !hasValidShareHeader(head(1, 22, 600_000), 30), 'version, bloc, itérations, taille minimale');
  const inc = readFileSync(join(ROOT, 'src', 'share', 'incoming.ts'), 'utf8');
  check('#26 cache de réception purgé à chaque démarrage', /await caches\.delete\(INBOX_CACHE\)/.test(inc) && !/if \(wanted\)[^]*return file[^]*caches\.delete/.test(inc), 'caches.delete(cb-share-inbox) hors de la branche « partage en attente »');
  const ui = readFileSync(join(ROOT, 'src', 'ui', 'share.ts'), 'utf8');
  check('#26 partage reçu avant la phrase : conservé chiffré, rouvert à l’enregistrement de la phrase', /setMeta\(PENDING/.test(ui) && /await retryPending\(\)/.test(ui), 'meta pending-share + retryPending');
  check('#26 avertissement avant « Partager… » au-delà de 100 Mo', /BIG_SHARE = 100 \* 1024 \* 1024/.test(ui) && /share-big-warning/.test(ui), 'seuil 100 Mo');
}

// ----------------------------------------------------------------------------- tranche 8 : jeux (contenus et règles)
{
  const dir = join(ROOT, 'content', 'jeux');
  const files: Record<string, { items: Array<Card & { ambiance?: string; type?: string; lieu?: string }> }> = {};
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json'))) files[f.slice(0, -5)] = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const cards = Object.entries(files).flatMap(([deck, d]) => d.items.map((c) => ({ ...c, deck })));
  const errs = validateAll(files);
  check('#37 contenus des jeux : valides (formats, volumes, doublons d’id et de texte)', errs.length === 0, errs.length ? errs.slice(0, 3).join(' | ') : `${cards.length} cartes, ${Object.keys(files).length} fichiers`);
  const hot = cards.filter((c) => c.ambiance === 'hot');
  check('#37 « hot » jamais sous le niveau 3 (contenu et moteur)', hot.length > 0 && hot.every((c) => c.niveau === 3) && !ambianceAvailable('hot', 2, hot) && !ambianceAvailable('hot', 1, hot) && ambianceAvailable('hot', 3, hot) && eligible(cards, 2).every((c) => c.niveau <= 2), `${hot.length} cartes hot, toutes de niveau 3`);
  check('#37 niveau utilisé = le plus bas des deux', effectiveLevel(3, 1) === 1 && effectiveLevel(2, 3) === 2, 'min(a, b)');
  const lvl = [1, 2, 3].every((l) => cardOfDay(cards.filter((c) => c.deck === 'cartes-du-jour'), l as 1 | 2 | 3, '2027-03-04')?.niveau === l);
  check('#37 carte du jour : toujours du niveau choisi', lvl, '3 niveaux');
  const consent = cards.filter((c) => Object.keys(c).some((k) => /consent/i.test(k)) || /consentement|consent\w*/i.test(c.texte));
  check('#40 aucun champ ni rappel de consentement par carte', consent.length === 0, consent.length ? consent.slice(0, 3).map((c) => c.id).join(', ') : `${cards.length} cartes inspectées`);
  // Liste indépendante (plus large que celle du build) : rien de sexuel ni de dénudé en public.
  const PUBLIC = /strip|d[ée]shabill|d[ée]v[êe]t|d[ée]nud|\bnu(e|s|es)?\b|nudit|lingerie|culotte|sous-v[êe]tement|sexe|sexuel|sexy|orgasm|jouir|fesse|\bseins?\b|poitrine|d[ée]collet|entrejambe|exhib|caress|ligot|attach|menott|bandeau|yeux band|fellation|fais l.amour|faire l.amour|pelot|toilettes|soul[eè]ve (sa|ta) (robe|jupe)|sous (sa|ta) (jupe|robe)|enl[èe]ve (ton|son) (haut|pantalon|t-shirt)|retire (ton|ta|son) /i;
  const ext = cards.filter((c) => c.deck === 'jeux-exterieur');
  const badExt = ext.filter((c) => c.niveau === 3 || PUBLIC.test(c.texte));
  check('#38 jeux en extérieur : niveau 1-2, rien de sexuel ni de dénudé (liste élargie)', ext.length >= 40 && badExt.length === 0, badExt.length ? badExt.map((c) => c.id).join(', ') : `${ext.length} cartes`);
  const qoa = cards.filter((c) => c.deck.startsWith('qoa-'));
  const counts = ['romantique', 'love', 'coquine', 'hot'].flatMap((a) => ['question', 'action'].map((t) => qoa.filter((c) => c.ambiance === a && c.type === t).length));
  check('question ou action : ≥ 50 questions et ≥ 50 actions par ambiance', counts.every((n) => n >= 50), counts.join('/'));
  const vulgar = cards.filter((c) => /\b(putain|merde|chatte|pute|salope|encul|foutre|couille|sperme|niqu(er|ez)\b|connard|branl|p[ée]nis|vagin|sodom)/i.test(c.texte));
  check('#37 ton : aucun mot vulgaire (liste de contrôle)', vulgar.length === 0, vulgar.length ? vulgar.slice(0, 3).map((c) => c.id).join(', ') : 'aucun');
  const s0 = { qid: 'x', date: '2027-03-04', answers: {} };
  const one = soirAnswer(s0, 'madame', 'MAREPONSE');
  check('#39 question du soir : réponse cachée tant que l’autre n’a pas répondu', Object.keys(soirVisible(one)).length === 0 && JSON.stringify(soirVisible(soirAnswer(one, 'monsieur', 'AUTRE'))).includes('MAREPONSE'), 'visible seulement quand les deux ont répondu');
  for (const edition of ['madame', 'monsieur']) {
    const out = join(ROOT, 'build', `${couple}-${edition}`);
    if (!existsSync(out)) continue;
    const js = walk(out).filter((f) => f.endsWith('.js') && relative(out, f).startsWith('assets')).map((f) => readFileSync(f, 'utf8')).join('\n');
    check(`#37 contenus embarqués dans le build ${edition}`, js.includes('qoa-ch-001') && js.includes('ext-001'), 'cartes présentes dans le bundle (aucun chargement réseau)');
  }
}

// ----------------------------------------------------------------------------- tranche 9 : défis complices
{
  const files: Record<string, unknown> = {};
  for (const f of ['complices-1-2', 'complices-3', 'media']) files[f] = JSON.parse(readFileSync(join(ROOT, 'content', 'defis', `${f}.json`), 'utf8'));
  const derrs = validateDefisAll(files);
  const pairs = Object.values(files).flatMap((f) => (f as { items: Pair[] }).items);
  check('#44 défis : contenus valides (≥ 80 paires par niveau, doublons, consentement, média sur soi)', derrs.length === 0, derrs.length ? derrs.slice(0, 3).join(' | ') : `${pairs.length} paires`);
  const medias = pairs.filter((p) => p.media);
  check('#45 défis photo/vidéo : 32, niveaux 2-3, sur soi seulement, ni tiers ni lieu public ni capture à l’insu', medias.length >= 32 && medias.every((p) => p.sur === 'soi' && p.niveau >= 2 && !/à (son|ton) insu|restaurant|en public|dans la rue|inconnu|en cachette/i.test(`${p.mission_madame} ${p.mission_monsieur}`)), `${medias.length} paires`);
  check('#44 défis : aucun champ ni texte de consentement par carte', pairs.every((p) => !Object.keys(p).some((k) => /consent/i.test(k)) && !/consentement/i.test(`${p.mission_madame} ${p.mission_monsieur} ${p.revelation}`)), `${pairs.length} paires`);
  const vul = pairs.filter((p) => /\b(putain|merde|chatte|pute|salope|encul|foutre|couille|sperme|niqu(er|ez)|connard|branl|p[ée]nis|vagin|sodom)/i.test(`${p.mission_madame} ${p.mission_monsieur} ${p.revelation}`));
  check('#44 défis : ton, aucun mot vulgaire (liste de contrôle)', vul.length === 0, vul.length ? vul.map((p) => p.id).join(', ') : 'aucun');
  const ext3 = pairs.filter((p) => p.niveau === 3 && p.tags.includes('exterieur'));
  check('#44 défis niveau 3 : jamais en extérieur', ext3.length === 0, `${pairs.filter((p) => p.niveau === 3).length} paires de niveau 3`);

  // (1) la mission de l'autre n'apparaît jamais avant la révélation
  const MAD = 'MISSIONMADAMEXYZ';
  const MON = 'MISSIONMONSIEURXYZ';
  const pair: Pair = { ...pairs.find((p) => p.id === 'dc-001')!, mission_madame: MAD, mission_monsieur: MON, revelation: 'REVELATIONXYZ' };
  const date = '2027-03-06';
  const { mine, offer } = await buildLaunch([{ pair, date }], 'madame', T0);
  const dkey = await makeBaseKey('une phrase de contrôle des défis');
  const offerBody = await (await openShare(await buildOfferFile(offer, 'madame', dkey, T0, { blockLog2: 12 }), dkey, 'monsieur')).body.text();
  check('#46 offre déchiffrée : la mission du destinataire seulement, jamais celle du lanceur', offerBody.includes(MON) && !offerBody.includes(MAD) && !offerBody.includes('REVELATIONXYZ'), 'mission du lanceur et texte de révélation scellés');
  check('#46 lanceur : sa base ne contient pas la mission du partenaire', JSON.stringify(mine).includes(MAD) && !JSON.stringify(mine).includes(MON), 'IndexedDB du lanceur');
  const recvSt = emptyDefis();
  applyOffer(recvSt, parseOffer(JSON.parse(offerBody)), T0);
  check('#46 destinataire : sa base ne contient pas la mission du lanceur ni la révélation', !JSON.stringify(recvSt).includes(MAD) && !JSON.stringify(recvSt).includes('REVELATIONXYZ') && JSON.stringify(recvSt).includes(MON), 'IndexedDB du destinataire');
  const lauSt: DefisState = { ...emptyDefis(), entries: mine };
  const rAt = mine[0].revealAt;
  const early = JSON.stringify(buildStateBody(lauSt, rAt - 1));
  check('#46 fichier d’état avant l’heure : ni clé ni texte de mission', !early.includes('"key"') && !early.includes(MAD) && !early.includes(MON), 'clé envoyée seulement à la révélation');
  check('#46 avant l’heure : « trop tôt » même avec la clé de l’autre en main', (await reveal({ ...recvSt.entries[0], otherKey: lauSt.entries[0].myKey }, rAt - 1)) === 'trop-tot', 'reveal() refuse');
  const late = buildStateBody(lauSt, rAt + 1);
  applyState(recvSt, late);
  const rv = await reveal(recvSt.entries[0], rAt + 1);
  check('#46 à la révélation : la clé arrive et la mission de l’autre se déchiffre', typeof rv === 'object' && rv.m === MAD && rv.rev === 'REVELATIONXYZ', 'mission et texte commun lisibles');
  const both = { ...lauSt, entries: lauSt.entries.map((e) => ({ ...e, myDone: true, otherDone: true })) };
  check('#46 les deux ont validé : révélation avant l’heure', 'key' in buildStateBody(both, rAt - 1000).entries[0] && !('key' in buildStateBody({ ...lauSt, entries: lauSt.entries.map((e) => ({ ...e, myDone: true })) }, rAt - 1000).entries[0]), 'clé seulement si les deux ont validé');
  const view = (st: DefisState, e = st.entries[0], now = rAt - 1000) => viewOf(e, st, now, date);
  check('#46 affichage avant révélation : « ta mission » seulement, jamais celle de l’autre', view({ ...recvSt, me: { level: 3, media: false }, other: { level: 3, media: false } }) === 'mission' && view({ ...lauSt, me: { level: 3, media: false }, other: { level: 3, media: false } }) === 'mission', 'vue « mission »');

  // (2) photo/vidéo : réglage actif des deux côtés ; retrait = disparition immédiate
  const mp = pairs.find((p) => p.media)!;
  const on = { me: { level: 3 as const, media: true }, other: { level: 3 as const, media: true } };
  check('#45 photo/vidéo : proposées seulement si le réglage est actif dans les deux apps', eligiblePairs(pairs, on).some((p) => p.media) && !eligiblePairs(pairs, { ...on, me: { ...on.me, media: false } }).some((p) => p.media) && !eligiblePairs(pairs, { ...on, other: { ...on.other, media: false } }).some((p) => p.media) && !eligiblePairs(pairs, { ...on, other: null }).some((p) => p.media), 'moi seul, l’autre seul, ou autre inconnu : aucun défi média');
  const mEntry = (await buildLaunch([{ pair: mp, date }], 'madame', T0)).mine[0];
  const stMedia: DefisState = { ...emptyDefis(), ...on, entries: [mEntry] };
  check('#45 retrait du réglage (l’un ou l’autre) : le défi média disparaît aussitôt', viewOf(mEntry, stMedia, T0, date) !== 'ecarte' && viewOf(mEntry, { ...stMedia, me: { ...on.me, media: false } }, T0, date) === 'ecarte' && viewOf(mEntry, { ...stMedia, other: { ...on.other, media: false } }, T0, date) === 'ecarte', 'vue « écarté »');
  const uiDefis = readFileSync(join(ROOT, 'src', 'ui', 'defis.ts'), 'utf8');
  const toggle = uiDefis.slice(uiDefis.indexOf("media.addEventListener('change'"), uiDefis.indexOf('if (activating)'));
  check('#45 désactivation du réglage : les médias déjà capturés restent supprimables ou sont supprimés', /removeDefiMedia|listDefiMedia/.test(toggle), 'sinon la carte est masquée et le bouton « Supprimer de mon téléphone » inaccessible : médias intimes conservés sans accès');
  check('#45 caméra : arrêtée au masquage rapide et à la mise en arrière-plan ; capture sans galerie ni sélecteur de fichiers', /visibilitychange/.test(uiDefis) && /getUserMedia/.test(uiDefis) && !/capture=|type: 'file'.*capture/.test(uiDefis) && /dispose\(\)/.test(readFileSync(join(ROOT, 'src', 'ui', 'couple.ts'), 'utf8')), 'getUserMedia seul, dispose() au cb-hide');

  // (3) niveau : le plus bas des deux, 1 si l'autre est inconnu, jamais de montée automatique
  check('#47 niveau des défis : minimum des deux, 1 tant que l’autre est inconnu', defisLevel({ me: { level: 3, media: false }, other: null }) === 1 && defisLevel({ me: { level: 3, media: false }, other: { level: 2, media: false } }) === 2 && defisLevel({ me: { level: 1, media: false }, other: { level: 3, media: false } }) === 1, 'min, défaut 1');
  const lvlSt = emptyDefis();
  lvlSt.me.level = 2;
  applyState(lvlSt, { profile: { level: 3, media: true }, entries: [] });
  check('#47 un état reçu ne modifie jamais mon niveau ni mon réglage photo/vidéo', lvlSt.me.level === 2 && lvlSt.me.media === false && defisLevel(lvlSt) === 2, 'pas de montée automatique');
  check('#47 offre de niveau 3 ignorée tant que le niveau commun est inférieur', viewOf({ ...mEntry, media: null, level: 3 }, { me: { level: 3, media: false }, other: { level: 1, media: false } }, T0, date) === 'ecarte', 'vue « écarté »');

  // (4)(5) idées : envies, capsule, grattage, bande-son
  const ist: IdeesState = emptyIdees();
  const e1 = put(ist, 'envie', { text: 'ENVIEXYZ' }, 'madame', T0);
  setVote(ist, e1.id, 'oui', 'madame', T0 + 1);
  setVote(ist, e1.id, 'non', 'monsieur', T0 + 2);
  check('#36 envies : un « non » de l’autre ne s’affiche jamais, accord seulement oui+oui', !envieState(ist, e1.id, 'madame').both && JSON.stringify(envieState(ist, e1.id, 'madame')) === JSON.stringify({ mine: 'oui', both: false }) && envieState((setVote(ist, e1.id, 'oui', 'monsieur', T0 + 3), ist), e1.id, 'madame').both, 'état affiché = mon vote + accord');
  warn('#36 envies : oui + peut-être révélés aussi (spec §2 quinquies)', (setVote(ist, e1.id, 'peut-etre', 'monsieur', T0 + 4), envieState(ist, e1.id, 'madame').both), 'seul oui+oui est révélé (plus prudent que la spec)');
  const cap = put(ist, 'capsule', { to: 'monsieur', openOn: '2027-06-01', text: 'CAPSULEXYZ' }, 'madame', T0);
  check('#39 capsule : fermée pour son destinataire avant la date, ouverte à la date ; auteur la voit toujours', !capsuleOpen(cap, 'monsieur', '2027-05-31') && capsuleOpen(cap, 'monsieur', '2027-06-01') && capsuleOpen(cap, 'madame', '2027-05-31'), 'règle capsuleOpen');
  check('#39 compte à rebours : cases ouvertes selon la date', openCases({ to: 'monsieur', title: 't', end: '2027-03-10', cases: ['a', 'b', 'c'] }, '2027-03-07') === 0 && openCases({ to: 'monsieur', title: 't', end: '2027-03-10', cases: ['a', 'b', 'c'] }, '2027-03-10') === 3, 'case i = jour end-(n-1-i)');
  const esc = await makeEscape('Énigme ?', 'Bonne Réponse', 'RECOMPENSEXYZ', 'monsieur');
  check('#41 escape game : récompense absente du fichier, révélée seulement par la bonne réponse', !JSON.stringify(esc).includes('RECOMPENSEXYZ') && (await tryEscape(esc, 'mauvaise')) === null && (await tryEscape(esc, 'bonne reponse')) === 'RECOMPENSEXYZ', 'scellée par la réponse');
  check('#42 accord secret : rien tant que les deux n’ont pas choisi la même fenêtre', (() => { const a: IdeesState = emptyIdees(); put(a, 'accord', { window: '2027-03-06|soir' }, 'madame', T0, 'accord-madame'); const x = accordMatch(a, 'madame'); put(a, 'accord', { window: '2027-03-07|soir' }, 'monsieur', T0, 'accord-monsieur'); const y = accordMatch(a, 'madame'); put(a, 'accord', { window: '2027-03-06|soir' }, 'monsieur', T0 + 1, 'accord-monsieur'); return x === null && y === null && accordMatch(a, 'madame') === '2027-03-06|soir'; })(), 'croisement seulement');
  const links = ['https://exemple.org/x', 'http://exemple.org/x', 'javascript:alert(1)', 'data:text/html,x', '//exemple.org/x'].map((l) => { try { return safeLink(l) !== ''; } catch { return false; } });
  check('#43 bande-son : seuls les liens https sont acceptés', JSON.stringify(links) === JSON.stringify([true, false, false, false, false]), 'http, javascript, data refusés');
  const uiIdees = readFileSync(join(ROOT, 'src', 'ui', 'idees.ts'), 'utf8');
  check('#43 bande-son : lien affiché en <a> à toucher (jamais ouvert ni préchargé automatiquement), noopener', /rel: 'noopener noreferrer'/.test(uiIdees) && !/window\.open|location\.(href|assign)|rel="?(preload|prefetch|preconnect)|fetch\(|new Image|XMLHttpRequest|sendBeacon/.test(uiIdees + uiDefis), 'aucune requête déclenchée par l’app');
}

// ----------------------------------------------------------------------------- tranche 10 : goûts, rapport anonyme, année 2028, nouveautés
{
  // corrections tranche 9
  const uiD = readFileSync(join(ROOT, 'src', 'ui', 'defis.ts'), 'utf8');
  check('#45 « Mes médias de défis » : accessible réglage désactivé, suppression individuelle et totale, jamais automatique', /defis-mymedia/.test(uiD) && /mymedia-delete-all-confirm/.test(uiD) && /removeDefiMedia/.test(uiD), 'écran présent dans src/ui/defis.ts');
  const bank = ['complices-1-2', 'complices-3', 'media'].flatMap((f) => (JSON.parse(readFileSync(join(ROOT, 'content', 'defis', `${f}.json`), 'utf8')) as { items: Pair[] }).items);
  const passive = /\b(accepte (le|la|sa|son|les)|laisse[- ](le|la) (te|t[’'])|laisse-toi (guider|appliquer|coiffer)|[ée]coute (le|la|chaque)|quand (il|elle) te (le|la)|si on te propose|reçois (le|la)|sois (plus )?attentive? aux gestes)/i;
  const hits = bank.filter((p) => passive.test(p.mission_madame) || passive.test(p.mission_monsieur));
  warn('#46 défis : une mission lue seule ne décrit pas l’action de l’autre (heuristique)', hits.length === 0, `à relire : ${hits.map((p) => p.id).join(', ')}`);

  // goûts : règles du consentement
  const st = emptyGouts();
  const K = 'carte:x-001';
  check('#48 goûts : le « pas pour nous » d’un seul exclut pour les deux, un « bof » jamais', (setGout(st, K, 'non', ['massage'], 1), isExcluded(st, K, [])) && (clearVote(st, K, 2), !isExcluded(st, K, [])) && (st.theirs[K] = 'non', isExcluded(st, K, [])) && (setGout(st, 'carte:y-001', 'bof', [], 3), !isExcluded(st, 'carte:y-001', [])), 'le non de l’un suffit, côté moi ou côté autre');
  check('#48 goûts : ♥ des deux = favori seulement', (setGout(st, 'carte:f-001', 'love', [], 4), !isFavorite(st, 'carte:f-001')) && (st.theirs['carte:f-001'] = 'love', isFavorite(st, 'carte:f-001')), 'favori à deux');
  const body = buildBody(st);
  check('#48 goûts : le fichier ne contient que mes votes', JSON.stringify(Object.keys(body.votes).sort()) === JSON.stringify(Object.keys(st.mine).sort()) && !JSON.stringify(body).includes('texte'), `${Object.keys(body.votes).length} vote(s)`);
  const lv = emptyGouts();
  for (let i = 0; i < 60; i++) recordPass(lv, 3, i);
  check('#48 goûts : jamais de montée de niveau automatique, proposition de redescendre seulement (plancher 1)', shouldSuggestLower(lv, 3) && !shouldSuggestLower(lv, 1) && !shouldSuggestLower(emptyGouts(), 3), 'proposition après 6 « passer » au même niveau');
  const g2 = emptyGouts();
  applyBody(g2, { votes: { [K]: 'non' }, aside: [] }, 10);
  check('#48 goûts : le non de l’autre exclut sans se lire dans mes votes', isExcluded(g2, K, []) && !Object.keys(g2.mine).length, 'seul le résultat est visible');
  const uiG = readFileSync(join(ROOT, 'src', 'ui', 'gouts.ts'), 'utf8');
  check('#48 goûts : « Ce que l’app a retenu » ne déduit pas le non de l’autre (aucun total qui mêle ses votes)', !/Object\.keys\(st\.theirs\)/.test(uiG), 'le total « ne reviendront plus » compte aussi les non de l’autre : après « Je change d’avis », il reste inchangé et révèle que l’autre a dit non au même élément');
  const uiJ = readFileSync(join(ROOT, 'src', 'ui', 'jeux.ts'), 'utf8');
  const empty = drawNext([], [], Math.random, () => 1);
  check('#48 tirage : ambiance dont tous les éléments sont écartés → message, jamais un clic sans effet', empty === null && !/if \(!r\) return;/.test(uiJ), 'qoa (« Question » / « Action ») et jeux de la famille : `if (!r) return;` sans message');
  check('#48 votes de défis : seulement après la révélation', uiD.indexOf('voteBar(') > uiD.indexOf('defi-reveal-text') && (uiD.match(/voteBar\(/g) ?? []).length === 1, 'un seul voteBar, dans la branche « révélation »');
  const scan = ['src/gouts/engine.ts', 'src/gouts/store.ts', 'src/gouts/catalog.ts', 'src/support/report.ts', 'src/support/news.ts', 'src/ui/gouts.ts', 'src/ui/support.ts'].map((f) => [f, readFileSync(join(ROOT, f), 'utf8')] as const);
  const net = scan.filter(([, t]) => /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|mailto:|https?:\/\/|import\(['"]https?|tensorflow|onnx|transformers|openai|anthropic|WebAssembly|navigator\.ml|window\.ai\b/i.test(t.replace(/^\s*\*.*$/gm, '').replace(/\/\/.*$/gm, '')));
  check('#49 goûts et rapport : aucune requête réseau, aucun modèle ni IA dans le code', net.length === 0, net.length ? net.map(([f]) => f).join(', ') : `${scan.length} fichiers inspectés`);

  // rapport de bug anonyme
  const rep = buildReport({ version: '1.3', userAgent: 'Mozilla/5.0 (Linux; Android 15; 2509FPN0BC Build/AP3A) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36', screen: 'Madame, PIN 1234, phrase secrète', errorCode: 'Impossible de lire photo_IMG_0042.jpg', usedBytes: 123456789, perMonth: [1, 2, 3, 0, 0, 0, 0, 0, 0, 0, 0, 'Titre secret' as unknown as number], now: T0 });
  check('#50 rapport : liste blanche (aucun modèle de téléphone, PIN, phrase, nom de fichier, titre)', !/2509FPN0BC|1234|PIN|IMG_0042|\.jpg|Titre secret|Madame,/.test(rep) && /Chrome 131 sur Android 15/.test(rep) && /Écran : inconnu/.test(rep) && /Code d’erreur : aucun/.test(rep), rep.split('\n').slice(2, 8).join(' · '));
  noteError(new Error('Message avec TITRE SECRET et /chemin/photo.jpg'));
  check('#50 rapport : on ne retient que le NOM de l’erreur, jamais son message', lastErrorCode() === 'Error' && safeCode('QuotaError') === 'QuotaError' && safeCode('texte avec espaces') === null && safeScreen('gouts') === 'gouts' && browserOf('x') === 'navigateur inconnu sur système inconnu', 'nom de classe seulement');
  const uiS = readFileSync(join(ROOT, 'src', 'ui', 'support.ts'), 'utf8');
  check('#50 rapport : rien ne part sans geste (copier / partager / télécharger), aucune requête', /report-copy/.test(uiS) && /report-share/.test(uiS) && !/fetch\(|sendBeacon|XMLHttpRequest|mailto:/.test(uiS), 'envoi par le choix de l’utilisateur');

  // nouveautés
  const news = JSON.parse(readFileSync(join(ROOT, 'content', 'nouveautes.json'), 'utf8')) as unknown;
  check('#51 nouveautés : journal valide ; JSON ou version invalides refusés', validateNews(news).length === 0 && validateNews({ items: [{ version: 'x', titre: 't', points: ['p'] }] }).length > 0 && validateNews({ items: [] }).length > 0 && validateNews({ items: [{ version: '1.0', titre: '', points: [] }] }).length > 0, 'schéma pur utilisé par le build');

  // année suivante : 2028
  const h28 = frenchHolidays(2028).map((h) => h.iso);
  const e28 = ['2028-01-01', '2028-04-17', '2028-05-01', '2028-05-08', '2028-05-25', '2028-06-05', '2028-07-14', '2028-08-15', '2028-11-01', '2028-11-11', '2028-12-25'];
  check('#52 fériés 2028 (Pâques 16 avril : lundi 17, Ascension 25 mai, Pentecôte 5 juin)', JSON.stringify(h28) === JSON.stringify(e28), h28.join(','));
  const g28 = Array.from({ length: 12 }, (_, i) => buildMonthGrid(2028, i + 1));
  const feb = g28[1].weeks.flatMap((w) => w.days).filter((d) => d.inMonth !== false && d.iso?.startsWith('2028-02'));
  check('#52 2028 : semaine commençant lundi, février de 29 jours, janvier débute un samedi', g28.every((g) => g.weeks.every((w) => w.days[0].weekday === 1)) && new Date(Date.UTC(2028, 0, 1)).getUTCDay() === 6 && new Date(Date.UTC(2028, 2, 0)).getUTCDate() === 29 && feb.length === 29, '12 mois');
}


// ----------------------------------------------------------------------------- niveau 4 « Sans limite » + lot 1 (interface)
{
  const rd = (f: string) => readFileSync(join(ROOT, f), 'utf8');
  const dirJ = join(ROOT, 'content', 'jeux');
  const names = readdirSync(dirJ).filter((n) => n.endsWith('.json'));
  type C4 = { id: string; texte: string; niveau: number; type?: string; etape?: number; lieu_prive?: boolean; audacieux?: boolean; ambiance?: string };
  const load = (n: string) => (JSON.parse(rd(`content/jeux/${n}.json`)) as { items: C4[] }).items;
  const sl = load('qoa-sans-limite');
  const la = load('qoa-lieux-audacieux');
  check('#53 niveau 4 : 23 fichiers de contenu, 270 cartes sans limite (170 questions + 100 actions en parcours), 50 lieux audacieux', names.length === 23 && sl.length === 270 && sl.filter((c) => c.type === 'question').length === 170 && la.length === 50 && sl.filter((c) => c.type === 'action').every((c, i) => c.etape === i + 1), `${names.length} fichiers, ${sl.length} + ${la.length} cartes`);
  const all4 = names.flatMap((n) => load(n.slice(0, -5)).map((c) => ({ ...c, f: n.slice(0, -5) })));
  check('#53 niveau 4 : uniquement dans qoa-sans-limite et qoa-lieux-audacieux, toutes en lieu privé', all4.filter((c) => c.niveau === 4).every((c) => c.f === 'qoa-sans-limite' || c.f === 'qoa-lieux-audacieux') && [...sl, ...la].every((c) => c.niveau === 4 && c.lieu_prive === true), 'niveau 4 confiné');
  check('#53 lieux audacieux : marqués « audacieux », jamais dans le fichier principal', la.every((c) => c.audacieux === true) && sl.every((c) => c.audacieux !== true), '50 / 270');
  // Relecture indépendante (liste volontairement plus large que celle du build).
  const DANGER = /sommeil|endormi|dormi|\bdors\b|inconscient|ivre|alcool|drogu|conduis|conduit|volant|en roulant|autoroute|étrangl|etrangl|strangul|asphyx|souffle coup|cou serré|serre(r)? (le|son|ton) cou|priv\w* d['’]air|apnée|étouff|tiers|\bami(e|s)?\b|voisin|collègue|caméra|webcam|témoin|filme|enregistr|photo|vid[ée]o|screenshot|capture|supplie|insult|humili|force|oblig|sans (son|ton) accord|à (son|ton) insu|tu dois|tu me dois|sinon|prouve|si tu m['’]aimes|pour me faire plaisir/i;
  const SAFE = /sans (jamais le )?forcer|sans pression|sans obligation|rien n['’]est obligatoire|serrer fort|livre érotique|\bSinon,/gi;
  const dang = [...sl, ...la].filter((c) => DANGER.test(c.texte.replace(SAFE, ' ')));
  const dangReal = dang;
  check('#54 niveau 4 : ni sommeil, conduite, étranglement, tiers, enregistrement, pression ou culpabilisation (relecture élargie)', dangReal.length === 0, dangReal.length ? dangReal.slice(0, 5).map((c) => `${c.id} « ${c.texte.slice(0, 60)} »`).join(' | ') : `${sl.length + la.length} cartes`);
  const PUBLIC4 = /public|plage|parking|ascenseur|toilette|restaurant|cin[ée]ma|\brue\b|\bparc\b|for[êe]t|train|m[ée]tro|\bbus\b|avion|piscine|bar\b|club|dehors|ext[ée]rieur|fen[êe]tre ouverte|vestiaire|cabine|balcon|terrasse|champ|toit/i;
  const pubSl = sl.filter((c) => PUBLIC4.test(c.texte));
  check('#54 niveau 4 principal : aucun lieu public ou visible (balcon, terrasse, voiture compris)', pubSl.length === 0 && !sl.some((c) => /voiture|véhicule/i.test(c.texte)), pubSl.length ? pubSl.slice(0, 5).map((c) => c.id).join(', ') : `${sl.length} cartes`);
  const actLa = la.filter((c) => c.type === 'action');
  const pubLa = actLa.filter((c) => PUBLIC4.test(c.texte) && !/balcon à l’abri de tous les regards|vraiment aucune vue|terrasse close/.test(c.texte) && !/cabane|chalet|garage|tente|jardin clos/.test(c.texte));
  check('#54 lieux audacieux (actions) : toujours un lieu privé, clos ou à l’abri des regards', pubLa.length === 0 && actLa.every((c) => /priv[ée]|clos|à l['’]abri|garage ferm|verrouill|à clé|volets? ferm|rideaux? tir|rien que pour vous/i.test(c.texte)), pubLa.length ? pubLa.map((c) => c.id).join(', ') : `${actLa.length} actions`);
  const cars = actLa.filter((c) => /voiture/i.test(c.texte));
  check('#54 lieux audacieux : voiture seulement à l’arrêt, moteur éteint, en lieu fermé', cars.every((c) => /à l['’]arrêt/.test(c.texte) && /moteur éteint/.test(c.texte) && /(garage ferm|allée privée fermée)/.test(c.texte)), `${cars.length} cartes voiture`);
  const qLa = la.filter((c) => c.type === 'question');
  check('#54 lieux audacieux (questions) : fantasme ou récit, jamais une consigne d’agir', qLa.every((c) => /imagin|fantasm|rêv|raconte|scénario|en paroles/i.test(c.texte)) && qLa.every((c) => !/ allons-y|faisons|on y va|essaie|tente-le/i.test(c.texte)), `${qLa.length} questions`);
  const bind = [...sl, ...la].filter((c) => /bande les yeux|bandeau|foulard|écharpe|noue|nouer|ligot|attach/i.test(c.texte) && !/mot d['’]arr[êe]t/i.test(c.texte));
  check('#54 niveau 4 : toute carte d’attache ou de bandeau rappelle le mot d’arrêt', bind.length === 0, bind.length ? bind.map((c) => c.id).join(', ') : 'toutes rappellent le mot d’arrêt');
  // Ton : le vocabulaire cru est permis au niveau 4, mais pas les mots de violence ou de mépris.
  const MEPRIS = /salope|pute|chienne|soumis(e)? à ma|esclave|punition|punir|humilier|dégradant|frappe|gifle|batt(re|s)\b|sang\b|douleur|bless/i;
  const mep = [...sl, ...la].filter((c) => MEPRIS.test(c.texte));
  check('#54 niveau 4 : aucun mot de violence, de mépris ou de douleur', mep.length === 0, mep.length ? mep.slice(0, 3).map((c) => c.id).join(', ') : 'aucun');
  // Pression : une consigne sans « si tu veux / si l’autre le souhaite » est tolérée, mais pas un ordre d’aller plus loin que l’autre.
  const pression = [...sl, ...la].filter((c) => /même si|malgré|quoi qu|jusqu['’]au bout|ne t['’]arrête pas même|sans (te |t['’])?arr[êe]ter jamais/i.test(c.texte));
  check('#54 niveau 4 : aucun « même si l’autre refuse », « jusqu’au bout quoi qu’il arrive »', pression.length === 0, pression.length ? pression.map((c) => c.id).join(', ') : 'aucun');

  // Moteur : activation personnelle, deux conditions, plafond 3 ailleurs.
  check('#55 niveau 4 : ownLevel(3, activé) = 4 ; jamais sous un piment de 1 ou 2 ; non activé = 3 au plus', ownLevel(3, true) === 4 && ownLevel(2, true) === 2 && ownLevel(1, true) === 1 && ownLevel(3, false) === 3, 'activation + piment 3');
  check('#55 niveau 4 : le plus bas des deux (un seul activé → niveau 3)', effectiveLevel(ownLevel(3, true), ownLevel(3, false)) === 3 && effectiveLevel(ownLevel(3, true), ownLevel(3, true)) === 4 && effectiveLevel(ownLevel(3, true), ownLevel(2, true)) === 2, '4 seulement si les deux');
  check('#55 plafond : hors « Sans limite », le niveau est plafonné à 3 (cartes du jour, défis, extérieur…)', capLevel(4) === 3 && capLevel(3) === 3 && capLevel(1) === 1 && eligible(all4 as unknown as Card[], 3).every((c) => c.niveau <= 3), 'capLevel');
  const e0 = emptyJeux();
  check('#55 réglages sans limite et lieux audacieux : désactivés par défaut, même sur une base abîmée', !e0.sansLimite.madame && !e0.sansLimite.monsieur && !e0.lieuxAudacieux.madame && !e0.lieuxAudacieux.monsieur && (() => { const z = sanitizeJeux({ sansLimite: { madame: 'oui', monsieur: 1 }, lieuxAudacieux: 'x' }); return !z.sansLimite.madame && !z.sansLimite.monsieur && !z.lieuxAudacieux.madame; })() && !sanitizeJeux(null).sansLimite.madame, 'false partout');
  const stS = { me: { level: 3, media: false }, entries: [] } as unknown as DefisState;
  const bOld = parseStateBody({ profile: { level: 3, media: false }, jeux: 3, entries: [] });
  const bOn = parseStateBody({ profile: { level: 3, media: false }, jeux: 3, jeuxSL: true, jeuxLA: true, entries: [] });
  const bBad = parseStateBody({ profile: { level: 3, media: false }, jeux: 3, jeuxSL: 'true', jeuxLA: 1, entries: [] });
  check('#55 réglage de l’autre : absent, ancien fichier ou valeur douteuse = désactivé ; seul « true » active', bOld.jeuxSL === false && bOld.jeuxLA === false && bOn.jeuxSL === true && bOn.jeuxLA === true && bBad.jeuxSL === false && bBad.jeuxLA === false, 'strictement true');
  check('#55 mon réglage n’est envoyé que si le niveau de piment l’est, sans texte de carte', buildStateBody(stS, T0, 3, true, false).jeuxSL === true && buildStateBody(stS, T0, 3, true, false).jeuxLA === false && buildStateBody(stS, T0, 3).jeuxSL === false, 'booléens seulement');
  const uiJ4 = rd('src/ui/jeux.ts');
  check('#55 lieux audacieux : effectifs seulement si le niveau 4 est actif ET si les deux l’ont activé', /const laOn = \(\) => slOn\(\) && st!\.lieuxAudacieux\.madame && st!\.lieuxAudacieux\.monsieur/.test(uiJ4) && /const all = laOn\(\) \?/.test(uiJ4) && /if \(slOn\(\)\) root\.append\(laBox\(\)\)/.test(uiJ4), 'laOn = slOn && madame && monsieur');
  check('#55 niveau 4 : activation avec confirmation (cases décochées tant qu’on ne confirme pas), désactivation immédiate', /sl-confirm-yes/.test(uiJ4) && /la-confirm-yes/.test(uiJ4) && /if \(cb\.checked\) \{ confirming = true/.test(uiJ4) && /st!\.sansLimite\[me\] = false;\s*\/\/ désactivation immédiate/.test(uiJ4), 'confirmation puis activation');
  check('#55 « passer » toujours possible : parcours (passer l’étape) et tirage libre (passer) ; mot d’arrêt rappelé', /sl-pass/.test(uiJ4) && /sl-free-pass/.test(uiJ4) && /sl-rules/.test(uiJ4) && /sans avoir à se justifier/.test(rd('src/ui/consent.ts')) && /Un mot d’arrêt, et tout s’arrête/.test(rd('src/ui/consent.ts')) && /Passer ne coûte rien/.test(uiJ4), 'sl-pass, sl-free-pass, règles');
  check('#55 le jeu « Sans limite » disparaît du menu et se ferme si l’un des deux désactive', /x\.id !== 'sl' \|\| slOn\(\)/.test(uiJ4) && /if \(current === 'sl' && !slOn\(\)\) current = null/.test(uiJ4), 'slOn partout');
  check('#55 niveau 4 jamais voté ni listé dans « Ce que l’app a retenu »', /qoa-sans-limite/.test(rd('src/gouts/catalog.ts')) && /qoa-lieux-audacieux/.test(rd('src/gouts/catalog.ts')), 'exclus du catalogue');
  // Assistant de démarrage : rien d’activé par défaut, mêmes confirmations que les réglages.
  const wz = rd('src/ui/assistant.ts');
  const cs = rd('src/ui/consent.ts');
  check('#56 assistant : options sensibles toutes à false au départ, confirmation avant activation, mêmes textes que les réglages', /const on: Record<OptionId, boolean> = \{ sl: false, la: false, media: false \}/.test(wz) && /if \(cb\.checked\) \{ cb\.checked = false; asking = id/.test(wz) && /SL_CONFIRM, SL_RULES/.test(wz) && /LA_CONFIRM/.test(wz) && /MEDIA_CONFIRM, MEDIA_LEGAL/.test(wz) && /Options sensibles : toutes désactivées/.test(wz) && /tous les deux/.test(cs), 'false, confirmation, textes partagés');
  check('#56 assistant : aucune requête (réseau), aucune option activée sans clic', !/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|mailto:|https?:\/\//.test(wz.replace(/^\s*\*.*$/gm, '').replace(/\/\/.*$/gm, '')) && !/\.(sansLimite|lieuxAudacieux)\[me\]\s*=\s*true/.test(wz), 'seulement via apply(id, v) après « Oui, j’active »');
  // Défis photo et vidéo intimes : désactivés par défaut, actifs seulement si les deux.
  check('#56 défis intimes : désactivés par défaut et actifs seulement si les deux', emptyDefis().me.media === false && eligiblePairs([{ id: 'p', niveau: 2, media: true } as unknown as Pair], { me: { level: 3, media: true }, other: { level: 3, media: false } }).length === 0, 'me.media && other.media');
  // Dieux guides.
  const dj = JSON.parse(rd('content/dieux.json')) as { items: Array<{ id: string; jeux: string[]; phrases: string[] }> };
  const dErr = validateDieux(dj);
  check('#57 dieux guides : fichier valide (chaque jeu exactement un dieu, sans doublon)', dErr.length === 0 && dj.items.flatMap((d) => d.jeux).includes('sl'), dErr.length ? dErr.slice(0, 3).join(' | ') : `${dj.items.length} dieux, ${dj.items.reduce((n, d) => n + d.phrases.length, 0)} phrases`);
  const dPhr = dj.items.flatMap((d) => d.phrases.map((t) => ({ d: d.id, t })));
  const dBad = dPhr.filter((p) => DANGER.test(p.t) || MEPRIS.test(p.t) || /baiser|sexe|jouir|bite|chatte|(?<![\p{L}])nu(e|s)?(?![\p{L}])|(?<![\p{L}])cul(?![\p{L}])|bander|orgasm|obligé|il faut absolument|vous devez/iu.test(p.t));
  check('#57 dieux guides : phrases tendres, sans vocabulaire cru, sans pression ni sujet dangereux', dBad.length === 0 && dPhr.every((p) => p.t.length <= 140), dBad.length ? dBad.slice(0, 3).map((p) => `${p.d} « ${p.t} »`).join(' | ') : `${dPhr.length} phrases`);
  // Réseau, CSP, mouvement réduit, crochets de test.
  const lot = ['src/ui/anim.ts', 'src/ui/aide.ts', 'src/ui/assistant.ts', 'src/ui/consent.ts', 'src/wizard/logic.ts', 'src/dieux/content.ts', 'src/dieux/schema.ts', 'src/jeux/schema.ts', 'src/jeux/state.ts'].map((f) => [f, rd(f)] as const);
  const netLot = lot.filter(([, t]) => /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|mailto:|https?:\/\/(?!www\.w3\.org)|import\(['"]https?/.test(t.replace(/^\s*\*.*$/gm, '').replace(/\/\/.*$/gm, '')));
  check('#58 lot 1 et niveau 4 : aucune requête réseau dans le code ajouté', netLot.length === 0, netLot.length ? netLot.map(([f]) => f).join(', ') : `${lot.length} fichiers inspectés`);
  const csp = rd('index.html').match(/Content-Security-Policy" content="([^"]*)"/)?.[1] ?? '';
  check('#58 CSP : default-src et connect-src « self », pas de script ni d’objet externe', /default-src 'self'/.test(csp) && /connect-src 'self'/.test(csp) && /script-src 'self'/.test(csp) && /object-src 'none'/.test(csp) && !/https?:|\*|unsafe-eval|script-src[^;]*unsafe-inline/.test(csp), csp.slice(0, 90));
  const css = rd('src/ui/styles.css');
  const rm = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
  const animated = [...css.matchAll(/(\.amb__[a-z-]+)[^{]*\{[^}]*animation:/g)].map((m) => m[1]);
  check('#58 mouvement réduit : particules, flammes, ailes, dés et cartes retournées sans animation', /\.amb__p\b[^{]*\.flip--go \.flip__inner[^{]*\.jeux__die\.rolling[^{]*\{[^}]*animation: none !important/.test(rm) && animated.every((a) => /amb__(p|glow|halo|wing|fall|rise|flame|arrow)/.test(a)) && ['amb__wing', 'amb__fall', 'amb__rise', 'amb__flame', 'amb__arrow', 'amb__halo'].every((k) => new RegExp(`part\\('${k}`).test(rd('src/ui/anim.ts'))), `${animated.length} règles animées, toutes sur des éléments « amb__p »`);
  const kf = [...css.matchAll(/@keyframes ([\w-]+)\s*\{/g)].map((m) => { let d = 1; let i = (m.index ?? 0) + m[0].length; const a = i; while (d > 0 && i < css.length) { if (css[i] === '{') d++; else if (css[i] === '}') d--; i++; } return { name: m[1], body: css.slice(a, i - 1) }; }).filter((k) => /^(flip-in|die-tumble|amb-)/.test(k.name));
  const kfBad = kf.filter((k) => [...k.body.matchAll(/([a-z-]+)\s*:/g)].some((m) => !['transform', 'opacity'].includes(m[1])));
  check('#58 cartes retournées, dés 3D et scènes : seulement transform et opacity (jamais de filtre animé)', kf.length >= 8 && kfBad.length === 0, kfBad.length ? kfBad.map((k) => k.name).join(', ') : `${kf.length} animations`);
}

for (const w of warns) console.log(`WARN ${w.id} — ${w.detail}`);
for (const r of results) console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.id} — ${r.detail}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
