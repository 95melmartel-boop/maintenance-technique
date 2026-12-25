/**
 * Retrait des métadonnées (EXIF/GPS/numéro de série/XMP/IPTC) — SANS toucher aux pixels :
 * aucun décodage, aucun canvas, aucune recompression. Le résultat est un Blob recomposé à partir
 * de tranches (Blob.slice) du fichier d'origine ; seuls de petits en-têtes sont lus.
 */
import { stripIsobmff } from './isobmff.ts';
import { stripJpeg } from './jpeg.ts';
import { stripPng } from './png.ts';
import { sniff } from './sniff.ts';
import type { StripResult } from './types.ts';

export type { MediaFormat, MediaKind, StripResult } from './types.ts';
export { sniff } from './sniff.ts';

export async function stripMetadata(file: Blob): Promise<StripResult> {
  const s = await sniff(file);
  const out =
    s.format === 'jpeg'
      ? await stripJpeg(file)
      : s.format === 'png'
        ? await stripPng(file)
        : await stripIsobmff(file, s.kind === 'photo' ? 'image' : 'video', s.mime);
  return { ...out, ...s };
}
