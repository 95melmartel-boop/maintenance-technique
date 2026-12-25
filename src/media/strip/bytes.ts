/**
 * Lecture bornée de Blob. RÈGLE : on ne lit JAMAIS un fichier entier en mémoire
 * (pas d'arrayBuffer()/text() sur le fichier) — seulement de petites tranches d'en-tête.
 */
import { MalformedFileError } from '../errors.ts';

/** Taille maximale d'une lecture d'en-tête (16 Mio). Au-delà : refus. */
export const MAX_HEADER_READ = 16 * 1024 * 1024;

export async function readSlice(blob: Blob, start: number, end: number): Promise<Uint8Array> {
  const e = Math.min(end, blob.size);
  if (start < 0 || start > e) throw new MalformedFileError('Lecture hors du fichier (fichier tronqué ?).');
  if (e - start > MAX_HEADER_READ) {
    throw new MalformedFileError(`Bloc de métadonnées trop grand (${e - start} octets) : fichier refusé.`);
  }
  return new Uint8Array(await blob.slice(start, e).arrayBuffer());
}

export const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
export const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) >>> 0) + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]);
export const u64 = (b: Uint8Array, o: number) => {
  const hi = u32(b, o);
  const lo = u32(b, o + 4);
  if (hi >= 0x200000) throw new MalformedFileError('Taille 64 bits hors limites.');
  return hi * 0x100000000 + lo;
};
export const fourcc = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
export const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

export function startsWith(b: Uint8Array, prefix: Uint8Array, at = 0): boolean {
  if (b.length < at + prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) if (b[at + i] !== prefix[i]) return false;
  return true;
}

/** Morceau de sortie : tranche du fichier d'origine, ou octets de remplacement. */
export type Part = { kind: 'src'; start: number; end: number } | { kind: 'bytes'; data: Uint8Array } | { kind: 'zeros'; length: number };

const ZERO_CHUNK = 1024 * 1024;

/** Recompose un Blob à partir de tranches du fichier d'origine (aucune copie en mémoire des données média). */
export function compose(src: Blob, parts: Part[], type: string): Blob {
  const out: BlobPart[] = [];
  let zero: Uint8Array<ArrayBuffer> | null = null;
  for (const p of parts) {
    if (p.kind === 'src') {
      if (p.end > p.start) out.push(src.slice(p.start, p.end));
    } else if (p.kind === 'bytes') {
      if (p.data.length) out.push(p.data as Uint8Array<ArrayBuffer>);
    } else {
      zero ??= new Uint8Array(new ArrayBuffer(ZERO_CHUNK));
      let n = p.length;
      while (n > 0) {
        const k = Math.min(n, ZERO_CHUNK);
        out.push(k === ZERO_CHUNK ? zero : zero.subarray(0, k));
        n -= k;
      }
    }
  }
  return new Blob(out, { type });
}

/** Fusionne les tranches contiguës du fichier source. */
export function mergeParts(parts: Part[]): Part[] {
  const out: Part[] = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (p.kind === 'src' && last?.kind === 'src' && last.end === p.start) last.end = p.end;
    else out.push(p.kind === 'src' ? { ...p } : p);
  }
  return out;
}
