import './ui/styles.css';
import { MediaStore } from './media/db.ts';
import { MediaError } from './media/errors.ts';
import { ensurePersist, type PersistState } from './media/quota.ts';
import { ensureSessionMedia, SESSION_LOAD_FAILED, skippedMessage, type SeedResult } from './media/session.ts';
import { BlurService } from './blur/service.ts';
import { Opening } from './opening/opening.ts';
import { pickMessage, pickOpeningMessage } from './opening/messages.ts';
import { fromLabel } from './share/messages.ts';
import { mediaAspect, mountApp } from './ui/app.ts';
import { EDITION } from './ui/edition.ts';
import { storageBar } from './ui/storage.ts';
import { registerSW } from 'virtual:pwa-register';
import { Lock } from './lock/lock.ts';
import { flashNote, mountTools, showUpdateBanner } from './ui/tools.ts';
import { openSharePanel } from './ui/share.ts';
import { openCouple, type CoupleTab } from './ui/couple.ts';
import { openAssistant } from './ui/assistant.ts';
import { showHelp } from './ui/aide.ts';
import { isFirstRun } from './wizard/logic.ts';
import { mountQuickHide } from './ui/quickhide.ts';
import { takeIncomingShare } from './share/incoming.ts';
import { openNews, openReport } from './ui/support.ts';
import { noteError } from './support/report.ts';
import { mountDim } from './ui/dim.ts';

declare const __CB_TEST__: boolean;
/** Le verrou est toujours actif en production ; seul un build de test (CB_TEST=1) peut l'ignorer, sauf demande explicite. */
const lockEnabled = (): boolean => !(typeof __CB_TEST__ !== 'undefined' && __CB_TEST__ && !localStorage.getItem('cb-test-lock'));

// Rapport de problème : on ne retient que le NOM de l'erreur, en mémoire, jamais son message.
addEventListener('error', (e) => noteError(e.error));
addEventListener('unhandledrejection', (e) => noteError(e.reason));

async function boot() {
  const root = document.getElementById('app');
  const splash = document.getElementById('splash');
  if (!root || !splash) throw new Error('#app introuvable');
  document.body.append(mountDim().el); // luminosité au plus bas dès l'ouverture, la cliente la remonte
  // Le verrou est posé AVANT tout le reste : rien de l'app n'est visible tant que le code n'est pas saisi.
  const lock = lockEnabled() ? new Lock(EDITION.lock) : null;
  const opening = new Opening(splash); // le logo est déjà affiché (index.html), le cœur bat pendant le chargement

  const status = document.createElement('p');
  status.className = 'boot';
  status.setAttribute('data-testid', 'boot');
  root.replaceChildren(status);

  const store = await MediaStore.open();
  let persist: PersistState | null = null;
  const bar = storageBar(store, () => persist);
  document.body.append(bar.el);
  const p = await ensurePersist(store);
  persist = p.state;
  await bar.refresh();

  status.textContent = 'Préparation des médias…';
  let seeded: SeedResult;
  try {
    seeded = await ensureSessionMedia(store, EDITION, {
      onProgress: (d, t) => (status.textContent = `Préparation des médias… ${d} / ${t}`),
    });
  } catch (e) {
    // Message client uniquement ; le détail technique reste dans e.cause (console).
    console.error(e);
    noteError(e);
    status.textContent = e instanceof MediaError ? e.message : SESSION_LOAD_FAILED;
    status.dataset.state = 'error';
    splash.hidden = true; // le message d'erreur doit être lisible
    await bar.refresh();
    return;
  }
  await bar.refresh();
  // Fonds flous : calculés une seule fois (puis lus en base), pendant que le cœur bat.
  const blur = new BlurService(store, mediaAspect(root));
  status.textContent = 'Préparation des fonds…';
  await blur.ensureAll();
  document.documentElement.dataset.ready = '1';
  const replay = async () => {
    if (opening.state === 'playing') return;
    const message = await pickMessage(store, EDITION.openingMessages);
    await opening.play(message, { onReveal: (ms) => app.revealCover(ms) }, { replay: true });
  };
  const quick = mountQuickHide(lock);
  const openShare = (incoming?: File | null) => openSharePanel({ store, edition: EDITION.edition, refreshStorage: () => void bar.refresh(), incoming });
  const assistant = () => openAssistant({ store, edition: EDITION.edition, lock });
  const openCoin = (tab?: CoupleTab) => openCouple({
    store, edition: EDITION.edition, hide: quick.hide, tab,
    changeCode: lock ? async () => { if ((await lock.changeCode()) === 'ok') flashNote('Votre nouveau code est enregistré.'); } : undefined,
    openAlbum: () => openShare(),
    openAssistant: assistant,
  });
  const app = mountApp(root, EDITION, { store, blur, refreshStorage: () => void bar.refresh(), replayOpening: () => void replay(), openCouple: () => openCoin() });
  await app.ready; // couverture posée et décodée DERRIÈRE l'écran d'annonce
  document.body.append(mountTools(lock, flashNote, [
    { title: 'Notre couple', items: [
      { label: 'Notre coin', testid: 'tools-couple', run: () => openCoin() },
      { label: 'Album et messages', testid: 'tools-share', run: () => openShare() },
    ] },
    { title: 'Réglages', lock: ['change'], items: [
      { label: 'Réglages (niveau, options, échanges)', testid: 'tools-settings', run: () => openCoin('reglages') },
      { label: 'Assistant de démarrage', testid: 'tools-assistant', run: assistant },
    ] },
    { title: 'Discrétion', lock: ['lock'], items: [
      { label: 'Masquer l’écran', testid: 'tools-hide', run: quick.hide },
    ] },
    { title: 'À propos', install: true, items: [
      { label: 'Comment ça marche ?', testid: 'tools-help', run: () => showHelp(/^#\/\d/.test(location.hash) ? 'mois' : 'couverture') },
      { label: 'Nouveautés', testid: 'tools-news', run: () => openNews({ store }) },
      { label: 'Signaler un problème', testid: 'tools-report', run: () => openReport({ store }) },
    ] },
  ]).el);
  await lock?.unlocked(); // l'ouverture « cœur » ne commence qu'APRÈS le code
  // Un message personnel du partenaire (date atteinte) passe avant la rotation des 30.
  const pick = await pickOpeningMessage(store, EDITION.openingMessages);
  const played = opening.play(pick.text, { onReveal: (ms) => app.revealCover(ms) }, pick.from ? { sign: fromLabel(pick.from) } : {});
  // Premier lancement : l'assistant s'ouvre une fois l'ouverture terminée (jamais dans un build de test, sauf demande explicite).
  void played.then(async () => {
    if (typeof __CB_TEST__ !== 'undefined' && __CB_TEST__ && !localStorage.getItem('cb-test-wizard')) return;
    if (await isFirstRun(store)) assistant();
  });
  // Fichier reçu par le partage Android (share_target) : le panneau s'ouvre dessus, une fois le code saisi.
  const incoming = await takeIncomingShare();
  if (incoming) openShare(incoming);
  const note = skippedMessage(seeded);
  if (note) {
    const n = document.createElement('p');
    n.className = 'notice';
    n.setAttribute('role', 'status');
    n.setAttribute('data-testid', 'seed-notice');
    n.textContent = note;
    n.addEventListener('click', () => n.remove());
    document.body.append(n);
  }
}

void boot();

// Mise à jour : la nouvelle version est préparée en arrière-plan, appliquée seulement quand la cliente le décide.
// Les médias vivent dans IndexedDB : une mise à jour ne les touche pas.
const updateSW = registerSW({
  onNeedRefresh: () => showUpdateBanner(() => void updateSW(true)),
  onRegisteredSW: (_url, reg) => {
    if (!reg) return;
    const check = () => void reg.update().catch(() => undefined); // hors ligne : ignoré
    setInterval(check, 60 * 60 * 1000);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
  },
});
