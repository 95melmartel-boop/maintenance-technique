/**
 * JPEG : retrait des métadonnées SANS toucher au flux compressé.
 * LISTE BLANCHE. Avant le 1er SOS, seuls sont conservés : APP0 « JFIF\0 » (sans vignette : reconstruit si
 * besoin), APP2 ICC_PROFILE, APP14 « Adobe », DQT, DHT, DRI, SOFn. Entre deux scans : DHT, DQT, DRI, SOS.
 * Tout le reste est retiré (Exif, XMP, IPTC, COM, JFXX et sa vignette, MPF, APPn constructeur, inconnus).
 * - L'orientation Exif (seule info d'affichage utile) est réinjectée dans un APP1 minimal (1 seule balise).
 * - Les données compressées sont parcourues par tranches bornées (1 Mio) jusqu'au VRAI EOI de l'image
 *   principale (FF00 et RSTn sautés) : en JPEG progressif, les APPn/COM glissés entre deux scans sont retirés,
 *   DHT/DQT/DRI/SOS conservés.
 * - Images secondaires MPF (aperçus, profondeur) : supprimées (tout ce qui suit l'EOI principal).
 * - Données après l'EOI principal sans MPF (2e JPEG, « photo animée ») : import REFUSÉ (jamais tronqué en silence).
 */
import { MalformedFileError, UnsupportedFormatError } from '../errors.ts';
import { ascii, compose, mergeParts, readSlice, startsWith, u16, type Part } from './bytes.ts';
import type { StripOutput } from './types.ts';

const EXIF_ID = ascii('Exif\0\0');
const ICC_ID = ascii('ICC_PROFILE\0');
const MPF_ID = ascii('MPF\0');
const JFIF_ID = ascii('JFIF\0');
const JFXX_ID = ascii('JFXX\0');
const ADOBE_ID = ascii('Adobe');

/** Avant le 1er SOS, segments non-APP conservés : DQT, DHT, DRI, SOFn (hors DHT C4, JPG C8, DAC CC). */
const isHeaderTable = (m: number) => m === 0xdb || m === 0xc4 || m === 0xdd || (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc);
/** Entre deux scans (JPEG progressif) : DHT, DQT, DRI seulement (SOS traité à part). */
const BETWEEN_SCANS = new Set([0xc4, 0xdb, 0xdd]);
const segName = (m: number) => (m >= 0xe0 && m <= 0xef ? `APP${m - 0xe0}` : m === 0xfe ? 'COM' : `segment FF${m.toString(16).toUpperCase()}`);

/** Orientation Exif (1..8) lue dans un segment APP1 Exif, ou null. */
export function readExifOrientation(seg: Uint8Array): number | null {
  // seg = contenu APP1 après la longueur : "Exif\0\0" + TIFF
  if (!startsWith(seg, EXIF_ID)) return null;
  const t = 6;
  if (seg.length < t + 8) return null;
  const le = seg[t] === 0x49 && seg[t + 1] === 0x49;
  const be = seg[t] === 0x4d && seg[t + 1] === 0x4d;
  if (!le && !be) return null;
  const r16 = (o: number) => (le ? seg[t + o] | (seg[t + o + 1] << 8) : (seg[t + o] << 8) | seg[t + o + 1]);
  const r32 = (o: number) => (le ? (r16(o) | (r16(o + 2) << 16)) >>> 0 : ((r16(o) << 16) | r16(o + 2)) >>> 0);
  const ifd = r32(4);
  if (t + ifd + 2 > seg.length) return null;
  const n = r16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (t + e + 12 > seg.length) return null;
    if (r16(e) === 0x0112 && r16(e + 2) === 3) {
      const v = r16(e + 8);
      return v >= 1 && v <= 8 ? v : null;
    }
  }
  return null;
}

/** APP1 Exif minimal ne contenant QUE l'orientation (big-endian). */
export function minimalOrientationApp1(orientation: number): Uint8Array {
  const tiff = [0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  const payload = [...EXIF_ID, ...tiff];
  const len = payload.length + 2;
  return Uint8Array.from([0xff, 0xe1, len >> 8, len & 0xff, ...payload]);
}

/** Taille de l'image principale d'après le segment MPF (entrée MP n°1), ou null. */
function mpfPrimarySize(seg: Uint8Array): number | null {
  // seg = contenu APP2 après la longueur : "MPF\0" + TIFF
  const t = 4;
  const le = seg[t] === 0x49;
  const r16 = (o: number) => (le ? seg[t + o] | (seg[t + o + 1] << 8) : (seg[t + o] << 8) | seg[t + o + 1]);
  const r32 = (o: number) => (le ? (r16(o) | (r16(o + 2) << 16)) >>> 0 : ((r16(o) << 16) | r16(o + 2)) >>> 0);
  if (seg.length < t + 8) return null;
  const ifd = r32(4);
  if (t + ifd + 2 > seg.length) return null;
  const n = r16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (t + e + 12 > seg.length) return null;
    if (r16(e) === 0xb002) {
      const off = r32(e + 8); // MP Entry : 16 octets par image ; image 1 = attribut(4) + taille(4)
      if (t + off + 8 > seg.length) return null;
      return r32(off + 4);
    }
  }
  return null;
}

/** Taille des tranches lues pour parcourir les données compressées (jamais le fichier entier d'un coup). */
const SCAN_CHUNK = 1024 * 1024;
/** Bourrage nul toléré après la fin de l'image (certains boîtiers complètent le fichier par des zéros). */
const MAX_ZERO_PADDING = 1024 * 1024;

/**
 * Parcourt les données compressées d'un scan à partir de `start` et renvoie la position du prochain
 * VRAI marqueur (FF suivi d'un code autre que 00, RSTn ou FF de bourrage). Lecture par tranches bornées.
 */
async function nextMarker(file: Blob, start: number): Promise<number> {
  const size = file.size;
  let p = start;
  while (p < size) {
    const end = Math.min(p + SCAN_CHUNK, size);
    const c = await readSlice(file, p, end);
    let i = 0;
    let advanced = false;
    for (;;) {
      const j = c.indexOf(0xff, i);
      if (j < 0) break;
      if (j === c.length - 1) {
        if (end >= size) throw new MalformedFileError('JPEG tronqué (fin d\'image absente).');
        p += j; // relit à partir de ce FF dans la tranche suivante
        advanced = true;
        break;
      }
      const b = c[j + 1];
      if (b === 0x00 || b === 0xff || (b >= 0xd0 && b <= 0xd7)) {
        i = j + 1;
        continue;
      }
      return p + j;
    }
    if (!advanced) p = end;
  }
  throw new MalformedFileError('JPEG tronqué (fin d\'image absente).');
}

const TRAILING_REFUSAL =
  'Cette photo contient une seconde image ou des données après l\'image principale (photo animée, aperçu intégré…) : ' +
  'impossible de garantir qu\'aucune position GPS n\'y reste. Exportez-la en JPEG simple puis réessayez.';

export async function stripJpeg(file: Blob): Promise<StripOutput> {
  const size = file.size;
  const head = await readSlice(file, 0, 2);
  if (head[0] !== 0xff || head[1] !== 0xd8) throw new MalformedFileError('JPEG invalide (SOI absent).');
  const parts: Part[] = [{ kind: 'src', start: 0, end: 2 }];
  const removed: string[] = [];
  let orientation: number | null = null;
  let orientationInserted = false;
  let orientationSlot = -1;
  let hasMpf = false;
  let sawSos = false;
  let primaryEnd = -1;
  let pos = 2;
  for (;;) {
    if (pos + 2 > size) throw new MalformedFileError('JPEG tronqué (fin d\'image absente).');
    const h = await readSlice(file, pos, Math.min(pos + 4, size));
    if (h[0] !== 0xff) throw new MalformedFileError(`JPEG invalide : marqueur attendu à l'octet ${pos}.`);
    const m = h[1];
    if (m === 0xff) {
      pos += 1; // octet de bourrage
      continue;
    }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      parts.push({ kind: 'src', start: pos, end: pos + 2 });
      pos += 2;
      continue;
    }
    if (m === 0xd8) throw new MalformedFileError('JPEG invalide : début d\'image imbriqué.');
    if (m === 0xd9) {
      if (!sawSos) throw new MalformedFileError('JPEG invalide : fin d\'image avant les données.');
      parts.push({ kind: 'src', start: pos, end: pos + 2 });
      primaryEnd = pos + 2;
      break;
    }
    if (h.length < 4) throw new MalformedFileError('JPEG tronqué.');
    const len = u16(h, 2);
    if (len < 2) throw new MalformedFileError('JPEG invalide : longueur de segment.');
    const segEnd = pos + 2 + len;
    if (segEnd > size) throw new MalformedFileError('JPEG tronqué (segment dépassant la fin du fichier).');
    if (m === 0xda) {
      // En-tête de scan conservé, puis données compressées conservées telles quelles jusqu'au prochain marqueur.
      // (JPEG progressif : plusieurs scans, avec DHT/DQT/DRI — gardés — ou APPn/COM — retirés — entre eux.)
      sawSos = true;
      const next = await nextMarker(file, segEnd);
      parts.push({ kind: 'src', start: pos, end: next });
      pos = next;
      continue;
    }
    const where = sawSos ? ' (entre deux scans)' : '';
    if (sawSos ? BETWEEN_SCANS.has(m) : isHeaderTable(m)) {
      parts.push({ kind: 'src', start: pos, end: segEnd });
    } else if (sawSos || !(m >= 0xe0 && m <= 0xef)) {
      // LISTE BLANCHE : tout autre segment (COM, DNL, EXP, APPn entre scans…) est retiré.
      removed.push(`${segName(m)}${where}`);
    } else {
      const body = await readSlice(file, pos + 4, segEnd);
      if (m === 0xe0 && startsWith(body, JFIF_ID) && body.length >= 14) {
        if (len === 16 && body[12] === 0 && body[13] === 0) parts.push({ kind: 'src', start: pos, end: segEnd });
        else {
          // JFIF reconstruit SANS vignette (la vignette pourrait être un JPEG géolocalisé).
          parts.push({ kind: 'bytes', data: Uint8Array.from([0xff, 0xe0, 0, 16, ...body.subarray(0, 12), 0, 0]) });
          removed.push('vignette JFIF');
        }
      } else if (m === 0xe2 && startsWith(body, ICC_ID)) {
        parts.push({ kind: 'src', start: pos, end: segEnd });
      } else if (m === 0xee && startsWith(body, ADOBE_ID) && body.length >= 12) {
        // APP14 Adobe : seuls les 12 octets standard (« Adobe », version, drapeaux, transformation couleur).
        if (len === 14) parts.push({ kind: 'src', start: pos, end: segEnd });
        else {
          parts.push({ kind: 'bytes', data: Uint8Array.from([0xff, 0xee, 0, 14, ...body.subarray(0, 12)]) });
          removed.push('APP14 Adobe (données au-delà des 12 octets standard)');
        }
      } else if (m === 0xe1 && startsWith(body, EXIF_ID)) {
        orientation ??= readExifOrientation(body); // seule l'orientation est reconstruite
        removed.push('APP1 Exif');
        if (orientationSlot < 0) orientationSlot = parts.length;
      } else if (m === 0xe2 && startsWith(body, MPF_ID)) {
        if (mpfPrimarySize(body) === null) throw new UnsupportedFormatError('Photo multi-images (MPF) illisible : impossible de garantir le retrait du GPS.');
        hasMpf = true;
        removed.push('APP2 MPF');
      } else if (m === 0xe0 && startsWith(body, JFXX_ID)) removed.push('APP0 JFXX (vignette)');
      else if (m === 0xe1) removed.push('APP1 XMP');
      else if (m === 0xed) removed.push('APP13 Photoshop/IPTC');
      else removed.push(segName(m));
    }
    pos = segEnd;
  }
  // Après la VRAIE fin de l'image principale.
  if (primaryEnd < size) {
    const rest = size - primaryEnd;
    if (hasMpf) {
      removed.push(`images secondaires MPF (${rest} octets)`);
    } else {
      const zeros = rest <= MAX_ZERO_PADDING && (await readSlice(file, primaryEnd, size)).every((b) => b === 0);
      if (!zeros) throw new UnsupportedFormatError(TRAILING_REFUSAL);
      removed.push(`bourrage après EOI (${rest} octets)`);
    }
  }
  if (orientation !== null && orientation !== 1 && orientationSlot >= 0) {
    parts.splice(orientationSlot, 0, { kind: 'bytes', data: minimalOrientationApp1(orientation) });
    orientationInserted = true;
  }
  return {
    blob: compose(file, mergeParts(parts), 'image/jpeg'),
    removed,
    notes: orientationInserted ? [`orientation ${orientation} conservée`] : [],
  };
}
