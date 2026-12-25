/**
 * Canal de partage chiffré (générique) : fabriquer un fichier .bin, le remettre au partage Android (ou le
 * télécharger), et recevoir un fichier. Aucune requête réseau. Les types d'enveloppe (album, message, et ceux
 * des tranches suivantes) s'enregistrent avec registerType().
 *
 * Destinataire = l'AUTRE édition (rien n'est détecté : ni genre ni contenu d'image). Un fichier de sa propre
 * édition est refusé avec un message clair.
 */
import type { MediaStore, AlbumRecord } from '../media/db.ts';
import { defaultDecode, defaultPoster } from '../media/import.ts';
import { getEstimate, planError, planImport, type ImportPlan, type StorageEstimateLike } from '../media/quota.ts';
import { stripMetadata } from '../media/strip/index.ts';
import type { Edition } from '../manifest/schema.ts';
import { decryptPayload, encryptPayload, type DecryptOptions, type EncryptOptions } from './crypto.ts';
import { newShareId, packEnvelope, unpackEnvelope, type AlbumMeta, type MessageMeta, type Meta } from './envelope.ts';
import { BAD_FORMAT, NOTHING_ADDED, ShareError } from './errors.ts';
import type { InboxMessage, OutboxMessage } from './messages.ts';

// ---------------------------------------------------------------- envoi

/** Photo/vidéo → métadonnées retirées (même module que l'import) → enveloppe album → chiffrement en flux. */
export async function buildAlbumFile(file: Blob, edition: Edition, base: CryptoKey, opts: EncryptOptions & { id?: string; now?: number } = {}): Promise<Blob> {
  const s = await stripMetadata(file); // liste blanche : EXIF/GPS/XMP retirés AVANT chiffrement, pixels intacts
  const meta: AlbumMeta = { v: 1, type: 'album', id: opts.id ?? newShareId(), modified: opts.now ?? Date.now(), from: edition, kind: s.kind, mime: s.mime };
  return encryptPayload(packEnvelope(meta, s.blob), base, opts);
}

export function buildMessageFile(m: OutboxMessage, edition: Edition, base: CryptoKey, opts: EncryptOptions = {}): Promise<Blob> {
  const meta: MessageMeta = { v: 1, type: 'message', id: m.id, modified: m.modified, from: edition, text: m.text.trim(), notBefore: m.notBefore };
  return encryptPayload(packEnvelope(meta, null), base, opts);
}

/** Nom neutre : partage-AAAA-MM-JJ-n.bin (aucune information sur le contenu). */
export const shareFileName = (d: Date, n: number): string =>
  `partage-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}-${n}.bin`;

/** Numéro d'ordre du jour (mémorisé en base) : 1, 2, 3… */
export async function nextShareName(store: Pick<MediaStore, 'getMeta' | 'setMeta'>, now: Date = new Date()): Promise<string> {
  const day = shareFileName(now, 0).slice(8, 18);
  const cur = await store.getMeta<{ day: string; n: number }>('share-seq');
  const n = cur?.day === day ? cur.n + 1 : 1;
  await store.setMeta('share-seq', { day, n });
  return shareFileName(now, n);
}

export const asFile = (blob: Blob, name: string): File => new File([blob], name, { type: 'application/octet-stream' });

/** Le partage Android accepte-t-il ce fichier (taille, type) ? */
export function canNativeShare(file: File): boolean {
  try {
    return typeof navigator.share === 'function' && !!navigator.canShare?.({ files: [file] });
  } catch {
    return false;
  }
}

/** Partage Android (doit être appelé directement par un toucher). 'cancelled' si la personne ferme la feuille. */
export async function nativeShare(file: File): Promise<'shared' | 'cancelled' | 'failed'> {
  try {
    await navigator.share({ files: [file] });
    return 'shared';
  } catch (e) {
    return (e as { name?: string })?.name === 'AbortError' ? 'cancelled' : 'failed';
  }
}

/** Repli : le fichier part dans Téléchargements (puis dépôt manuel dans le dossier Drive du couple). */
export function download(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ---------------------------------------------------------------- réception

export interface OpenedShare {
  meta: Meta;
  body: Blob;
}

/** Déchiffre (en flux) et vérifie l'enveloppe. Rien n'est écrit. */
export async function openShare(file: Blob, base: CryptoKey, edition: Edition, opts: DecryptOptions = {}): Promise<OpenedShare> {
  const { payload } = await decryptPayload(file, base, opts);
  const opened = await unpackEnvelope(payload);
  if (opened.meta.from === edition) {
    throw new ShareError('OWN_FILE', `Ce fichier vient de votre propre téléphone : il est destiné à l'autre personne. ${NOTHING_ADDED}`);
  }
  return opened;
}

/** Résultat de la préparation : tout est vérifié, rien n'est écrit tant que commit() n'est pas appelé. */
export interface Prepared {
  type: string;
  /** Phrase annonçant ce qui va être ajouté (espace occupé, etc.), à confirmer. */
  announce: string;
  /** Faut-il demander confirmation (album : oui ; message : non). */
  confirm: boolean;
  commit(): Promise<string>;
}

export interface ReceiveDeps {
  store: MediaStore;
  base: CryptoKey;
  edition: Edition;
  estimate?: () => Promise<StorageEstimateLike | null>;
  decode?: ((b: Blob) => Promise<void>) | null;
  poster?: ((b: Blob) => Promise<Blob>) | null;
  now?: () => number;
  onProgress?: DecryptOptions['onProgress'];
}

type TypeHandler = (o: OpenedShare, d: ReceiveDeps) => Promise<Prepared>;
const HANDLERS = new Map<string, TypeHandler>();
/** Les tranches suivantes (défis, idées…) enregistrent leur type ici : même canal, même chiffrement. */
export const registerType = (type: string, h: TypeHandler): void => void HANDLERS.set(type, h);

/**
 * Reçoit un fichier : contrôle d'espace AVANT déchiffrement (taille du fichier), déchiffrement en flux, puis
 * préparation selon le type. Toute erreur = ShareError/MediaError, base intacte.
 */
export async function receiveFile(file: Blob, d: ReceiveDeps): Promise<Prepared> {
  const est = await (d.estimate ?? getEstimate)();
  const pre = planImport(file.size, await d.store.usage(), est);
  if (!pre.ok) throw planError(pre);
  const opened = await openShare(file, d.base, d.edition, { onProgress: d.onProgress });
  const h = HANDLERS.get(opened.meta.type);
  if (!h) throw new ShareError('UNSUPPORTED_TYPE', BAD_FORMAT);
  return h(opened, d);
}

// -- album
registerType('album', async (o, d) => {
  const meta = o.meta as AlbumMeta;
  const s = await stripMetadata(o.body); // défense en profondeur : un expéditeur ne peut pas faire entrer de métadonnées
  if (s.kind !== meta.kind) throw new ShareError('BAD_FORMAT', BAD_FORMAT);
  if (s.kind === 'photo') {
    const decode = d.decode === undefined ? defaultDecode : d.decode;
    if (decode) {
      try {
        await decode(s.blob);
      } catch {
        throw new ShareError('BAD_FORMAT', `Cette photo ne peut pas être affichée par ce téléphone. ${NOTHING_ADDED}`);
      }
    }
  }
  let poster: Blob | null = null;
  if (s.kind === 'video') {
    const make = d.poster === undefined ? defaultPoster() : d.poster;
    if (make) {
      try {
        poster = await make(s.blob);
      } catch (e) {
        throw new ShareError('BAD_FORMAT', `Ce téléphone ne parvient pas à lire cette vidéo. ${NOTHING_ADDED}`, { cause: e });
      }
    }
  }
  const existing = await d.store.getAlbum(meta.id);
  if (existing && existing.modified >= meta.modified) throw new ShareError('ALREADY', `Ce média est déjà dans l'album. ${NOTHING_ADDED}`);
  const bytes = s.blob.size + (poster?.size ?? 0);
  const plan = async (): Promise<ImportPlan> => planImport(bytes, (await d.store.usage()) - (existing?.size ?? 0), await (d.estimate ?? getEstimate)(), poster?.size ?? 0);
  const p = await plan();
  if (!p.ok) throw planError(p);
  const now = d.now ?? Date.now;
  return {
    type: 'album',
    announce: p.message,
    confirm: true,
    async commit() {
      const again = await plan(); // l'espace a pu changer pendant la confirmation
      if (!again.ok) throw planError(again);
      const rec: AlbumRecord = { id: meta.id, origin: 'album', from: meta.from, kind: s.kind, mime: s.mime, size: bytes, blob: s.blob, poster, modified: meta.modified, receivedAt: now() };
      await d.store.putAlbum(rec);
      return 'Ajouté à l’album.';
    },
  };
});

// -- message personnel
registerType('message', async (o, d) => {
  const meta = o.meta as MessageMeta;
  const now = d.now ?? Date.now;
  return {
    type: 'message',
    announce: '',
    confirm: false,
    async commit() {
      const m: InboxMessage = { id: meta.id, from: meta.from, text: meta.text.trim(), notBefore: meta.notBefore, modified: meta.modified, receivedAt: now(), state: 'pending' };
      const r = await d.store.putInbox(m);
      if (r === 'ignored') throw new ShareError('ALREADY', `Ce message a déjà été reçu. ${NOTHING_ADDED}`);
      return meta.notBefore === null || meta.notBefore <= now() ? 'Message reçu : il s’affichera à votre prochaine ouverture.' : 'Message reçu : il s’affichera à la date prévue par son expéditeur.';
    },
  };
});

/** Message client pour toute erreur de réception. */
export function receiveErrorMessage(e: unknown): string {
  if (e instanceof ShareError) return e.message;
  const m = (e as { message?: string; code?: string } | null);
  if (m && typeof (m as { code?: string }).code === 'string' && m.message) return m.message; // MediaError (budget, quota, stockage)
  return `Le fichier n'a pas pu être ouvert. ${NOTHING_ADDED}`;
}
