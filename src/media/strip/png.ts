/**
 * PNG : retrait des blocs de métadonnées (eXIf, tEXt, iTXt, zTXt, caBX/C2PA) et de toute donnée après IEND.
 * Les blocs d'image (IHDR, PLTE, IDAT, IEND…) et de couleur (gAMA, cHRM, sRGB, iCCP…) sont
 * recopiés octet pour octet (tranches du fichier d'origine, CRC compris).
 */
import { MalformedFileError } from '../errors.ts';
import { compose, fourcc, mergeParts, readSlice, u32, type Part } from './bytes.ts';
import type { StripOutput } from './types.ts';

/** Métadonnées : Exif, textes (dont XMP), et caBX (manifeste C2PA : appareil, auteur, parfois lieu). */
const DROP = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'caBX']);

export async function stripPng(file: Blob): Promise<StripOutput> {
  const size = file.size;
  const parts: Part[] = [{ kind: 'src', start: 0, end: 8 }];
  const removed: string[] = [];
  let pos = 8;
  let first = true;
  for (;;) {
    if (pos + 12 > size) throw new MalformedFileError('PNG tronqué (IEND absent).');
    const h = await readSlice(file, pos, pos + 8);
    const len = u32(h, 0);
    const type = fourcc(h, 4);
    if (len > 0x7fffffff || !/^[A-Za-z]{4}$/.test(type)) throw new MalformedFileError('PNG invalide (bloc corrompu).');
    if (first && type !== 'IHDR') throw new MalformedFileError('PNG invalide (IHDR absent).');
    first = false;
    const end = pos + 12 + len;
    if (end > size) throw new MalformedFileError('PNG tronqué.');
    if (DROP.has(type)) removed.push(type);
    else parts.push({ kind: 'src', start: pos, end });
    pos = end;
    if (type === 'IEND') break;
  }
  if (pos < size) removed.push(`données après IEND (${size - pos} octets)`);
  return { blob: compose(file, mergeParts(parts), 'image/png'), removed, notes: [] };
}
