/**
 * Enveloppe typée : ce qui est chiffré dans un partage = u32 longueur des métadonnées | métadonnées JSON | corps (octets du média).
 * Les métadonnées ne sont jamais en clair dans le fichier : tout est dans le texte chiffré.
 * Types : `album`, `message` ; les tranches suivantes ajoutent les leurs (registre dans receive.ts).
 */
import type { Edition } from '../manifest/schema.ts';
import { BAD_FORMAT, ShareError } from './errors.ts';

export const MAX_META = 64 * 1024;
export const MAX_MESSAGE_CHARS = 120;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface BaseMeta {
  v: 1;
  /** Type d'enveloppe : 'album' | 'message' | (tranches suivantes). */
  type: string;
  /** Identifiant stable : un même identifiant reçu deux fois ne crée pas de doublon. */
  id: string;
  /** Date de modification (ms) : la plus récente l'emporte. */
  modified: number;
  /** Édition de l'expéditeur : le destinataire est l'autre édition. */
  from: Edition;
}
export interface AlbumMeta extends BaseMeta {
  type: 'album';
  kind: 'photo' | 'video';
  mime: string;
}
export interface MessageMeta extends BaseMeta {
  type: 'message';
  text: string;
  /** Instant (ms) à partir duquel le message peut s'afficher ; null = « à sa prochaine ouverture ». */
  notBefore: number | null;
}
export type Meta = AlbumMeta | MessageMeta | BaseMeta;

export const newShareId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

/** Assemble le contenu à chiffrer. Le corps est un Blob : il n'est jamais copié en mémoire. */
export function packEnvelope(meta: Meta, body: Blob | null): Blob {
  const json = new TextEncoder().encode(JSON.stringify(meta));
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, json.length);
  return new Blob([len, json, body ?? new Blob([])]);
}

export interface Unpacked {
  meta: Meta;
  body: Blob;
}

/** Relit l'enveloppe d'un contenu déchiffré (seules les métadonnées, petites, sont lues en mémoire). */
export async function unpackEnvelope(payload: Blob): Promise<Unpacked> {
  const bad = () => new ShareError('BAD_FORMAT', BAD_FORMAT);
  if (payload.size < 4) throw bad();
  const n = new DataView(await payload.slice(0, 4).arrayBuffer()).getUint32(0);
  if (n === 0 || n > MAX_META || 4 + n > payload.size) throw bad();
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await payload.slice(4, 4 + n).arrayBuffer()));
  } catch {
    throw bad();
  }
  return { meta: validateMeta(raw), body: payload.slice(4 + n) };
}

export function validateMeta(raw: unknown): Meta {
  const bad = () => new ShareError('BAD_FORMAT', BAD_FORMAT);
  const o = raw as Record<string, unknown> | null;
  if (typeof o !== 'object' || o === null || o.v !== 1) throw bad();
  if (typeof o.type !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(o.type)) throw bad();
  if (typeof o.id !== 'string' || !ID.test(o.id)) throw bad();
  if (typeof o.modified !== 'number' || !Number.isFinite(o.modified) || o.modified < 0) throw bad();
  if (o.from !== 'madame' && o.from !== 'monsieur') throw bad();
  if (o.type === 'album') {
    if ((o.kind !== 'photo' && o.kind !== 'video') || typeof o.mime !== 'string' || !/^(image|video)\/[a-z0-9.+-]+$/.test(o.mime)) throw bad();
  } else if (o.type === 'message') {
    if (typeof o.text !== 'string' || o.text.trim() === '' || [...o.text].length > MAX_MESSAGE_CHARS) throw bad();
    if (o.notBefore !== null && (typeof o.notBefore !== 'number' || !Number.isFinite(o.notBefore))) throw bad();
  }
  return o as unknown as Meta;
}
