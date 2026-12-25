/**
 * Photo éphémère (une seule vue, 10 s) : enveloppe chiffrée « flash-photo » sur le canal de partage existant. Zéro réseau.
 * Côté destinataire : la photo attend dans la base locale ; à l'ouverture elle est affichée 10 s puis DÉTRUITE ; son identifiant
 * est retenu pour que le même fichier ne puisse plus jamais être rouvert sur ce téléphone.
 * Limite honnête : une page web ne peut pas empêcher une capture d'écran ni une photo de l'écran avec un autre appareil.
 */
import type { MediaStore } from '../media/db.ts';
import type { Edition } from '../manifest/schema.ts';
import { stripMetadata } from '../media/strip/index.ts';
import { registerType, type OpenedShare, type Prepared, type ReceiveDeps } from '../share/channel.ts';
import { encryptPayload, type EncryptOptions } from '../share/crypto.ts';
import { newShareId, packEnvelope, type BaseMeta } from '../share/envelope.ts';
import { BAD_FORMAT, ShareError } from '../share/errors.ts';

export const FLASH_TYPE = 'flash-photo';
export const FLASH_SECONDS = 10;
export const MAX_FLASH_BYTES = 8 * 1024 * 1024;
const INBOX = 'flash-inbox';
const SEEN = 'flash-seen';
const MAX_SEEN = 200;
type Store = Pick<MediaStore, 'getMeta' | 'setMeta'>;

export interface FlashRecord {
  id: string;
  from: Edition;
  mime: string;
  blob: Blob;
  receivedAt: number;
}
interface FlashMeta extends BaseMeta {
  type: typeof FLASH_TYPE;
  mime: string;
  seconds: number;
}

export const flashChanged = (): void => void (typeof document !== 'undefined' && document.dispatchEvent(new Event('cb-flash-changed')));
export const loadFlash = async (store: Store): Promise<FlashRecord | null> => (await store.getMeta<FlashRecord>(INBOX)) ?? null;
const seenIds = async (store: Store): Promise<string[]> => {
  const v = await store.getMeta<unknown>(SEEN);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
};

/** Photo → métadonnées retirées (EXIF/GPS) → enveloppe chiffrée. */
export async function buildFlashFile(photo: Blob, edition: Edition, base: CryptoKey, now: number, opts: EncryptOptions = {}): Promise<Blob> {
  if (photo.size > MAX_FLASH_BYTES) throw new ShareError('BAD_INPUT', 'Cette photo est trop lourde (plus de 8 Mo). Choisissez-en une plus légère.');
  const s = await stripMetadata(photo);
  if (s.kind !== 'photo') throw new ShareError('BAD_INPUT', 'Choisissez une photo, pas une vidéo.');
  const meta: FlashMeta = { v: 1, type: FLASH_TYPE, id: newShareId(), modified: now, from: edition, mime: s.mime, seconds: FLASH_SECONDS };
  return encryptPayload(packEnvelope(meta, s.blob), base, opts);
}

/** Détruit la photo en attente et retient son identifiant (plus jamais ré-ouvrable ici). */
export async function destroyFlash(store: Store, id: string): Promise<void> {
  await store.setMeta(INBOX, null);
  const seen = (await seenIds(store)).filter((x) => x !== id);
  seen.push(id);
  await store.setMeta(SEEN, seen.slice(-MAX_SEEN));
  flashChanged();
}

registerType(FLASH_TYPE, async (o: OpenedShare, d: ReceiveDeps): Promise<Prepared> => {
  const meta = o.meta as FlashMeta;
  if (typeof meta.mime !== 'string' || !/^image\/[a-z0-9.+-]+$/.test(meta.mime) || o.body.size === 0 || o.body.size > MAX_FLASH_BYTES) throw new ShareError('BAD_FORMAT', BAD_FORMAT);
  const s = await stripMetadata(o.body); // défense en profondeur
  if (s.kind !== 'photo') throw new ShareError('BAD_FORMAT', BAD_FORMAT);
  if ((await seenIds(d.store)).includes(meta.id)) throw new ShareError('ALREADY', 'Cette photo éphémère a déjà été vue : elle ne peut plus être rouverte. Rien n’a été ajouté.');
  return {
    type: FLASH_TYPE,
    announce: '',
    confirm: false,
    async commit() {
      const cur = await loadFlash(d.store);
      if (cur && cur.id === meta.id) throw new ShareError('ALREADY', 'Cette photo éphémère attend déjà d’être ouverte. Rien n’a été ajouté.');
      const rec: FlashRecord = { id: meta.id, from: meta.from, mime: s.mime, blob: s.blob, receivedAt: (d.now ?? Date.now)() };
      await d.store.setMeta(INBOX, rec);
      flashChanged();
      return 'Photo éphémère reçue : ouvrez l’onglet Photo. Elle ne s’affichera qu’une fois, 10 secondes.';
    },
  };
});
