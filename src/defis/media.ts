/**
 * Défis photo/vidéo : capture DANS l'app (caméra du navigateur), jamais via la galerie ni un sélecteur de fichiers.
 * Le média est nettoyé (EXIF/GPS retirés par src/media/strip) puis chiffré par la phrase du couple AVANT d'être rangé en
 * IndexedDB : ce qui est stocké est déjà le fichier d'envoi, illisible sans la phrase. Rien n'est téléchargé en clair.
 */
import type { DefiMediaRecord, MediaStore } from '../media/db.ts';
import type { Edition } from '../manifest/schema.ts';
import { buildAlbumFile } from '../share/channel.ts';
import { decryptPayload, type EncryptOptions } from '../share/crypto.ts';
import { unpackEnvelope } from '../share/envelope.ts';

/** La vidéo est enregistrée en MP4 (le seul conteneur que le retrait des métadonnées sait nettoyer). Sinon : pas de défi vidéo. */
export function canRecordMp4(): boolean {
  try {
    return typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/mp4');
  } catch {
    return false;
  }
}
export const canCapture = (): boolean => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

/** Nettoie, chiffre et range un média capturé. Renvoie l'enregistrement (identifiant = celui du défi). */
export async function saveCapture(
  store: Pick<MediaStore, 'putDefiMedia'>, blob: Blob, entryId: string, edition: Edition, base: CryptoKey, now: number, opts: EncryptOptions = {},
): Promise<DefiMediaRecord> {
  const file = await buildAlbumFile(blob, edition, base, { ...opts, now });
  // Un seul média par défi : refaire remplace (identifiant = celui du défi).
  const rec: DefiMediaRecord = { id: entryId, entryId, kind: blob.type.startsWith('video/') ? 'video' : 'photo', size: file.size, blob: file, createdAt: now };
  await store.putDefiMedia(rec);
  return rec;
}

/** Relit un média rangé (déchiffrement local) pour l'aperçu. */
export async function openStored(rec: DefiMediaRecord, base: CryptoKey): Promise<{ blob: Blob; mime: string }> {
  const { payload } = await decryptPayload(rec.blob, base);
  const { meta, body } = await unpackEnvelope(payload);
  const mime = (meta as { mime?: string }).mime ?? 'application/octet-stream';
  return { blob: new Blob([body], { type: mime }), mime };
}
