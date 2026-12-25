import { UnsupportedFormatError } from '../errors.ts';
import { fourcc, readSlice, u32 } from './bytes.ts';
import type { MediaFormat, MediaKind } from './types.ts';

export interface Sniffed {
  format: MediaFormat;
  kind: MediaKind;
  mime: string;
}

const HEIF_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1', 'mif2']);
const AVIF_BRANDS = new Set(['avif', 'avis']);
const QT_TOP = new Set(['moov', 'mdat', 'wide', 'free', 'skip', 'pnot']);
export const HEIF_REFUSAL = 'Photo HEIC/HEIF : format non affichable sur ce téléphone. Exportez-la en JPEG ou AVIF puis réessayez.';

/** Détermine le format d'après les OCTETS (jamais d'après l'extension). Format inconnu → refus. */
export async function sniff(file: Blob): Promise<Sniffed> {
  const h = await readSlice(file, 0, Math.min(file.size, 256));
  if (h.length >= 3 && h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return { format: 'jpeg', kind: 'photo', mime: 'image/jpeg' };
  if (h.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => h[i] === v)) {
    return { format: 'png', kind: 'photo', mime: 'image/png' };
  }
  if (h.length >= 12 && fourcc(h, 4) === 'ftyp') {
    const size = Math.min(u32(h, 0), h.length);
    const brands = [fourcc(h, 8)];
    for (let o = 16; o + 4 <= size; o += 4) brands.push(fourcc(h, o));
    if (brands.some((b) => AVIF_BRANDS.has(b))) return { format: 'avif', kind: 'photo', mime: 'image/avif' };
    if (brands.some((b) => HEIF_BRANDS.has(b)) && !brands.some((b) => /^(isom|iso\d|mp4\d|qt {2})$/.test(b))) {
      // Chrome Android ne sait pas afficher le HEIC/HEIF : on refuse plutôt que stocker un média invisible.
      throw new UnsupportedFormatError(HEIF_REFUSAL);
    }
    if (brands[0] === 'qt  ') return { format: 'mov', kind: 'video', mime: 'video/quicktime' };
    return { format: 'mp4', kind: 'video', mime: 'video/mp4' };
  }
  if (h.length >= 8 && QT_TOP.has(fourcc(h, 4))) return { format: 'mov', kind: 'video', mime: 'video/quicktime' };
  const what =
    h.length >= 12 && fourcc(h, 0) === 'RIFF' && fourcc(h, 8) === 'WEBP'
      ? 'WebP'
      : h.length >= 4 && h[0] === 0x1a && h[1] === 0x45 && h[2] === 0xdf && h[3] === 0xa3
        ? 'WebM/MKV'
        : h.length >= 3 && fourcc(h, 0).startsWith('GIF')
          ? 'GIF'
          : 'inconnu';
  throw new UnsupportedFormatError(
    `Format ${what} non pris en charge : impossible de garantir le retrait des métadonnées (GPS). ` +
      'Formats acceptés : JPEG, PNG, AVIF, MP4, MOV.',
  );
}
