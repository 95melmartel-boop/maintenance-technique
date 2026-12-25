/**
 * État des défis complices (IndexedDB, clé `meta` locale) + canal chiffré (types « defis-offer » et « defis-state »).
 * Le fichier d'offre contient la mission DU DESTINATAIRE (la sienne) et celle du lanceur scellée ; le fichier d'état ne contient
 * jamais le texte d'une mission (voir engine.ts).
 */
import type { MediaStore } from '../media/db.ts';
import type { Edition } from '../manifest/schema.ts';
import { registerType, type OpenedShare, type Prepared, type ReceiveDeps } from '../share/channel.ts';
import { encryptPayload, type EncryptOptions } from '../share/crypto.ts';
import { newShareId, packEnvelope, type BaseMeta } from '../share/envelope.ts';
import { BAD_FORMAT, ShareError } from '../share/errors.ts';
import { loadState as loadJeux, saveState as saveJeux } from '../jeux/state.ts';
import { applyOffer, applyState, buildStateBody, emptyState, parseOffer, parseStateBody, sanitizeProfile, type DefisState, type Entry, type Offer } from './engine.ts';

export const OFFER_TYPE = 'defis-offer';
export const STATE_TYPE = 'defis-state';
const KEY = 'defis-state';
const MAX_BYTES = 1024 * 1024;

type Store = Pick<MediaStore, 'getMeta' | 'setMeta'>;

const lvl = (v: unknown) => (v === 2 || v === 3 ? v : 1);
const str = (v: unknown, n = 400) => (typeof v === 'string' ? v.slice(0, n) : '');
const ymdOk = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Remet en forme un état lu en base (absent ou abîmé : valeurs par défaut ; entrées invalides écartées). */
export function sanitizeState(raw: unknown): DefisState {
  const st = emptyState();
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  st.me = sanitizeProfile(o.me) ?? st.me;
  st.other = sanitizeProfile(o.other);
  st.used = Array.isArray(o.used) ? o.used.filter((x): x is string => typeof x === 'string').slice(-600) : [];
  if (Array.isArray(o.entries)) {
    for (const x of o.entries.slice(-400) as Array<Record<string, unknown>>) {
      const sl = x?.sealed as { iv?: unknown; ct?: unknown } | undefined;
      if (!x || typeof x.id !== 'string' || !ymdOk(x.date) || typeof x.revealAt !== 'number' || typeof sl?.iv !== 'string' || typeof sl?.ct !== 'string' || typeof x.myKey !== 'string') continue;
      st.entries.push({
        id: x.id, role: x.role === 'receiver' ? 'receiver' : 'launcher', date: x.date, revealAt: x.revealAt, level: lvl(x.level), theme: str(x.theme, 80), moment: str(x.moment, 20), duree: str(x.duree, 40),
        media: x.media === 'photo' || x.media === 'video' ? x.media : null, capture: x.capture === true, mine: str(x.mine), hint: str(x.hint, 200), sealed: { iv: sl.iv, ct: sl.ct }, myKey: x.myKey,
        otherKey: typeof x.otherKey === 'string' ? x.otherKey : null, myDone: x.myDone === true, otherDone: x.otherDone === true, passed: x.passed === true, otherPassed: x.otherPassed === true,
        doneAt: typeof x.doneAt === 'number' ? x.doneAt : null, mediaId: typeof x.mediaId === 'string' ? x.mediaId : null, mediaSent: x.mediaSent === true, createdAt: Number(x.createdAt) || 0,
      } satisfies Entry);
    }
  }
  return st;
}

export const loadDefis = async (store: Store): Promise<DefisState> => sanitizeState(await store.getMeta<unknown>(KEY));
export const saveDefis = (store: Store, st: DefisState): Promise<void> => store.setMeta(KEY, st);

/** Réinitialise tout (réglages, missions, états) : « supprimer les défis ». Les médias sont supprimés à part. */
export const resetDefis = (store: Store): Promise<void> => store.setMeta(KEY, emptyState());

export const changed = (): void => void (typeof document !== 'undefined' && document.dispatchEvent(new Event('cb-defis-changed')));

// ----------------------------------------------------------------------------- envoi

export function buildOfferFile(offer: Offer, edition: Edition, base: CryptoKey, now: number, opts: EncryptOptions = {}): Promise<Blob> {
  const meta: BaseMeta = { v: 1, type: OFFER_TYPE, id: newShareId(), modified: now, from: edition };
  return encryptPayload(packEnvelope(meta, new Blob([JSON.stringify(offer)])), base, opts);
}
export function buildStateFile(st: DefisState, edition: Edition, base: CryptoKey, now: number, opts: EncryptOptions = {}, jeuxLevel?: 1 | 2 | 3, sansLimite?: boolean, lieuxAudacieux?: boolean, jouets?: { on: boolean; ids: readonly string[] }): Promise<Blob> {
  const meta: BaseMeta = { v: 1, type: STATE_TYPE, id: newShareId(), modified: now, from: edition };
  return encryptPayload(packEnvelope(meta, new Blob([JSON.stringify(buildStateBody(st, now, jeuxLevel, sansLimite, lieuxAudacieux, jouets))])), base, opts);
}

// ----------------------------------------------------------------------------- réception

async function parseBody<T>(o: OpenedShare, parse: (raw: unknown) => T): Promise<T> {
  if (o.body.size > MAX_BYTES) throw new ShareError('BAD_FORMAT', BAD_FORMAT);
  try {
    return parse(JSON.parse(await o.body.text()));
  } catch {
    throw new ShareError('BAD_FORMAT', BAD_FORMAT);
  }
}

registerType(OFFER_TYPE, async (o: OpenedShare, d: ReceiveDeps): Promise<Prepared> => {
  const offer = await parseBody(o, parseOffer);
  const now = d.now ?? Date.now;
  return {
    type: OFFER_TYPE,
    announce: '',
    confirm: false,
    async commit() {
      const st = await loadDefis(d.store);
      const n = applyOffer(st, offer, now());
      if (n === 0) throw new ShareError('ALREADY', 'Ces défis étaient déjà reçus. Rien n’a été ajouté.');
      await saveDefis(d.store, st);
      changed();
      return n === 1 ? 'Une mission secrète vous attend dans « Défis ».' : `${n} missions secrètes vous attendent dans « Défis ».`;
    },
  };
});

registerType(STATE_TYPE, async (o: OpenedShare, d: ReceiveDeps): Promise<Prepared> => {
  const body = await parseBody(o, parseStateBody);
  return {
    type: STATE_TYPE,
    announce: '',
    confirm: false,
    async commit() {
      const st = await loadDefis(d.store);
      applyState(st, body);
      await saveDefis(d.store, st);
      if (body.jeux) {
        // Niveau de piment des jeux de l'autre : le plus bas des deux s'applique sur chaque téléphone.
        const j = await loadJeux(d.store);
        const o = d.edition === 'madame' ? 'monsieur' : 'madame';
        j.piment[o] = body.jeux;
        // « Sans limite » : activé chez l'autre seulement s'il le dit explicitement (fichier ancien ou absent = désactivé).
        j.sansLimite[o] = body.jeuxSL === true;
        j.lieuxAudacieux[o] = body.jeuxLA === true;
        // Boîte à jouets : activée chez l'autre seulement s'il le dit explicitement ; sa liste n'est jamais affichée, seule l'intersection sert.
        j.jouetsOn[o] = body.jeuxJouetsOn === true;
        j.jouets[o] = body.jeuxJouetsOn === true ? (body.jeuxJouets ?? []) : [];
        j.otherSynced = true;
        await saveJeux(d.store, j);
      }
      changed();
      return 'État des défis mis à jour.';
    },
  };
});
