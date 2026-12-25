/**
 * Chiffrement des partages (album, messages, et types ultérieurs) : WebCrypto uniquement, aucune requête réseau.
 *
 * Clé : phrase secrète du couple → PBKDF2-SHA-256 (≥ 600 000 itérations, sel aléatoire PAR FICHIER, stocké dans
 * l'en-tête) → clé AES-GCM 256 bits NON exportable. Ce que l'appareil conserve (IndexedDB) est la « clé de base »
 * PBKDF2 non exportable (CryptoKey) : ni la phrase ni aucune clé en clair n'est écrite nulle part.
 *
 * Format (aucune métadonnée en clair) :
 *   en-tête 30 o = version(1) | log2(taille de bloc)(1) | itérations(4) | sel(16) | préfixe de nonce(8)
 *   puis des blocs AES-GCM de (taille de bloc + 16) octets, le dernier pouvant être plus court.
 * Texte clair découpé en blocs de 4 Mio : u64 longueur L | contenu (L octets) | zéros de remplissage.
 *   - nonce du bloc i = préfixe(8) | i(4) : unique par bloc et par fichier ;
 *   - données authentifiées = en-tête | i(4) | drapeau « dernier bloc »(1) : un bloc déplacé, un fichier tronqué
 *     (même à la frontière d'un bloc), prolongé ou dont l'en-tête est modifié échoue à l'authentification ;
 *   - remplissage : le dernier bloc est complété (bloc plein si plusieurs blocs ; puissance de 2 ≥ 16 Kio sinon),
 *     donc la taille du .bin ne révèle la taille du contenu qu'à 4 Mio près.
 * Chiffrement ET déchiffrement en flux : une seule tranche de 4 Mio en mémoire à la fois, jamais d'arrayBuffer()
 * du fichier entier ; la sortie est recomposée en Blob (repliée régulièrement pour que le navigateur la place hors du tas JS).
 */
import { ShareError, BAD_FORMAT, UNREADABLE } from './errors.ts';

export const VERSION = 1;
export const BLOCK_LOG2 = 22;
export const BLOCK = 1 << BLOCK_LOG2; // 4 Mio
export const TAG = 16;
export const MIN_ITERATIONS = 600_000;
const MAX_ITERATIONS = 10_000_000;
export const HEADER_LEN = 30;
const MIN_SINGLE = 16 * 1024;
/** Après ce volume en attente, les morceaux chiffrés sont repliés dans un Blob (libère les ArrayBuffer). */
const FOLD_BYTES = 32 * 1024 * 1024;

const enc = new TextEncoder();

export interface EncryptOptions {
  /** Taille de bloc = 2^n octets (12..24). Par défaut 22 (4 Mio). Valeur réduite : tests uniquement. */
  blockLog2?: number;
  onProgress?: (done: number, total: number) => void;
}

export interface DecryptOptions {
  onProgress?: (done: number, total: number) => void;
}

/** Longueur de phrase minimale (la phrase est la seule protection des fichiers déposés dans un cloud). */
export const MIN_PHRASE = 20;

export function normalizePhrase(p: string): string {
  return p.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

export function checkPhrase(p: string): string | null {
  return normalizePhrase(p).length >= MIN_PHRASE
    ? null
    : `La phrase secrète doit faire au moins ${MIN_PHRASE} caractères (une vraie phrase, par exemple une phrase qui n’a de sens que pour vous deux, pas un mot ni une date).`;
}

/** Clé de base non exportable (la seule chose conservée sur l'appareil). */
export function makeBaseKey(phrase: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(normalizePhrase(phrase)), 'PBKDF2', false, ['deriveKey']);
}

function fileKey(base: CryptoKey, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function nonce(prefix: Uint8Array, i: number): Uint8Array {
  const n = new Uint8Array(12);
  n.set(prefix, 0);
  new DataView(n.buffer).setUint32(8, i);
  return n;
}

function aad(header: Uint8Array, i: number, last: boolean): Uint8Array {
  const a = new Uint8Array(HEADER_LEN + 5);
  a.set(header, 0);
  new DataView(a.buffer).setUint32(HEADER_LEN, i);
  a[HEADER_LEN + 4] = last ? 1 : 0;
  return a;
}

/** Longueur totale du texte clair (u64 + contenu + remplissage). */
export function paddedLength(contentLen: number, block: number): number {
  const raw = 8 + contentLen;
  if (raw <= block) {
    let p = Math.min(MIN_SINGLE, block);
    while (p < raw) p *= 2;
    return Math.min(p, block);
  }
  return Math.ceil(raw / block) * block;
}

/** Assemble des morceaux en Blob en les repliant régulièrement. */
class Assembler {
  private acc = new Blob([]);
  private parts: BlobPart[] = [];
  private pending = 0;
  push(part: Uint8Array | ArrayBuffer): void {
    this.parts.push(part as BlobPart);
    this.pending += part.byteLength;
    if (this.pending >= FOLD_BYTES) this.fold();
  }
  private fold() {
    this.acc = new Blob([this.acc, ...this.parts]);
    this.parts = [];
    this.pending = 0;
  }
  done(type = ''): Blob {
    return new Blob([this.acc, ...this.parts], { type });
  }
}

/** Chiffre `payload` (contenu déjà typé, voir envelope.ts) en un fichier .bin. */
export async function encryptPayload(payload: Blob, base: CryptoKey, opts: EncryptOptions = {}): Promise<Blob> {
  const log2 = opts.blockLog2 ?? BLOCK_LOG2;
  if (!Number.isInteger(log2) || log2 < 12 || log2 > 24) throw new ShareError('BAD_INPUT', 'Paramètre de bloc invalide.');
  const iterations = MIN_ITERATIONS;
  const block = 2 ** log2;
  const header = new Uint8Array(HEADER_LEN);
  header[0] = VERSION;
  header[1] = log2;
  new DataView(header.buffer).setUint32(2, iterations);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prefix = crypto.getRandomValues(new Uint8Array(8));
  header.set(salt, 6);
  header.set(prefix, 22);
  const key = await fileKey(base, salt, iterations);

  const total = paddedLength(payload.size, block);
  const lenBytes = new Uint8Array(8);
  new DataView(lenBytes.buffer).setBigUint64(0, BigInt(payload.size));
  const pad = new Blob([new Uint8Array(total - 8 - payload.size)]);
  const plain = new Blob([lenBytes, payload, pad]);
  const count = Math.max(1, Math.ceil(total / block));
  const out = new Assembler();
  out.push(header);
  for (let i = 0; i < count; i++) {
    const last = i === count - 1;
    const chunk = await plain.slice(i * block, Math.min(total, (i + 1) * block)).arrayBuffer();
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce(prefix, i) as BufferSource, additionalData: aad(header, i, last) as BufferSource, tagLength: 128 },
      key,
      chunk,
    );
    out.push(ct);
    opts.onProgress?.(i + 1, count);
  }
  return out.done('application/octet-stream');
}

export interface Decrypted {
  /** Contenu typé (celui passé à encryptPayload), recomposé en Blob. */
  payload: Blob;
}

/** Déchiffre en flux. Toute anomalie → ShareError (rien n'est renvoyé du contenu déjà déchiffré). */
export async function decryptPayload(file: Blob, base: CryptoKey, opts: DecryptOptions = {}): Promise<Decrypted> {
  if (file.size < HEADER_LEN + TAG) throw new ShareError('BAD_FORMAT', BAD_FORMAT);
  const header = new Uint8Array(await file.slice(0, HEADER_LEN).arrayBuffer());
  const dv = new DataView(header.buffer);
  const log2 = header[1];
  const iterations = dv.getUint32(2);
  if (header[0] !== VERSION || log2 < 12 || log2 > 24 || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    throw new ShareError('BAD_FORMAT', BAD_FORMAT);
  }
  const block = 2 ** log2;
  const chunkLen = block + TAG;
  const body = file.size - HEADER_LEN;
  const count = Math.ceil(body / chunkLen);
  const lastLen = body - (count - 1) * chunkLen;
  if (lastLen < TAG + 8) throw new ShareError('UNREADABLE', UNREADABLE);
  const key = await fileKey(base, header.subarray(6, 22), iterations);
  const prefix = header.subarray(22, 30);
  const out = new Assembler();
  let size = 0;
  for (let i = 0; i < count; i++) {
    const last = i === count - 1;
    const start = HEADER_LEN + i * chunkLen;
    const ct = await file.slice(start, Math.min(file.size, start + chunkLen)).arrayBuffer();
    let pt: ArrayBuffer;
    try {
      pt = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: nonce(prefix, i) as BufferSource, additionalData: aad(header, i, last) as BufferSource, tagLength: 128 },
        key,
        ct,
      );
    } catch (e) {
      throw new ShareError('UNREADABLE', UNREADABLE, { cause: e });
    }
    out.push(pt);
    size += pt.byteLength;
    opts.onProgress?.(i + 1, count);
  }
  const plain = out.done();
  const lenBytes = new DataView(await plain.slice(0, 8).arrayBuffer());
  const len = lenBytes.getBigUint64(0);
  if (len > BigInt(size - 8) || size !== paddedLength(Number(len), block)) throw new ShareError('UNREADABLE', UNREADABLE);
  return { payload: plain.slice(8, 8 + Number(len)) };
}
