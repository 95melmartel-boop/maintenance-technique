/**
 * ISOBMFF (MP4, MOV, AVIF, HEIF) : neutralisation EN PLACE des métadonnées.
 *
 * Principe : la taille du fichier et la position de chaque octet sont conservées, donc tous les
 * décalages (stco/co64, iloc) restent valides et les données média (mdat, échantillons, images)
 * ne sont ni lues ni réécrites. Une boîte de métadonnées devient une boîte `free` de même taille,
 * contenu mis à zéro.
 *
 * - LISTE BLANCHE (voir KEEP) : dans moov/trak/mdia/minf/stbl/moof/traf… seules les boîtes nécessaires à la
 *   lecture sont gardées ; tout le reste (udta ©xyz GPS, meta clés Apple, uuid XMP, iods, inconnues) → `free`.
 * - Seules les pistes image (vide) et son (soun) sont acceptées : sous-titres (tx3g DJI avec GPS), timecode,
 *   métadonnées (camm, gpmd, mebx)… → import REFUSÉ.
 * - Contenu des boîtes free/skip existantes mis à zéro (elles peuvent contenir d'anciennes métadonnées).
 * - Image AVIF : meta conservée (liste blanche de sous-boîtes) ; items acceptés : av01, grid ; items Exif et XMP
 *   (localisés via iloc, dans mdat ou idat) écrasés : Exif → TIFF vide valide, XMP → espaces ; autre item → refus.
 * Cas non gérés proprement (iloc construction_method 2, extents hors fichier…) : import REFUSÉ.
 */
import { MalformedFileError, UnsupportedFormatError } from '../errors.ts';
import { ascii, compose, fourcc, readSlice, u16, u32, u64, type Part } from './bytes.ts';
import type { StripOutput } from './types.ts';

interface Box {
  type: string;
  start: number;
  headerSize: number;
  size: number;
  /** En-tête avec taille 64 bits. */
  large: boolean;
}

/** Patch : remplace [start, start+data.length) par data (ou par des zéros). */
type Patch = { start: number; end: number; data?: Uint8Array; zeros?: boolean };


async function readBoxes(file: Blob, start: number, end: number): Promise<Box[]> {
  const boxes: Box[] = [];
  let pos = start;
  while (pos < end) {
    if (end - pos < 8) {
      // Bourrage final de quelques octets nuls toléré au premier niveau.
      const rest = await readSlice(file, pos, end);
      if (rest.every((b) => b === 0)) break;
      throw new MalformedFileError('Structure MP4/HEIF invalide (boîte tronquée).');
    }
    const h = await readSlice(file, pos, Math.min(pos + 16, end));
    let size = u32(h, 0);
    const type = fourcc(h, 4);
    let headerSize = 8;
    const large = size === 1;
    if (large) {
      if (h.length < 16) throw new MalformedFileError('Structure MP4/HEIF invalide (taille 64 bits tronquée).');
      size = u64(h, 8);
      headerSize = 16;
    } else if (size === 0) size = end - pos;
    if (size < headerSize || pos + size > end) {
      throw new MalformedFileError(`Structure MP4/HEIF invalide : boîte « ${type} » dépasse son conteneur.`);
    }
    if (type === 'uuid') headerSize += 16;
    boxes.push({ type, start: pos, headerSize, size, large });
    pos += size;
  }
  return boxes;
}

/** Boîte → `free` de même taille, contenu à zéro (gère les en-têtes 32 et 64 bits). */
function neutralize(b: Box, patches: Patch[]) {
  const large = b.large;
  // En-tête réécrit (8 ou 16 octets) ; le reste (identifiant uuid compris) est mis à zéro.
  const hdr = large ? 16 : 8;
  const head = new Uint8Array(hdr);
  if (large) {
    head.set([0, 0, 0, 1], 0);
    head.set(ascii('free'), 4);
    const hi = Math.floor(b.size / 0x100000000);
    const lo = b.size >>> 0;
    head.set([hi >>> 24, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255, lo >>> 24, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255], 8);
  } else {
    head.set([b.size >>> 24, (b.size >>> 16) & 255, (b.size >>> 8) & 255, b.size & 255], 0);
    head.set(ascii('free'), 4);
  }
  patches.push({ start: b.start, end: b.start + hdr, data: head });
  patches.push({ start: b.start + hdr, end: b.start + b.size, zeros: true });
}

function zeroBody(b: Box, patches: Patch[]) {
  if (b.size > b.headerSize) patches.push({ start: b.start + b.headerSize, end: b.start + b.size, zeros: true });
}

/**
 * LISTE BLANCHE des boîtes conservées, par conteneur. Toute autre boîte (udta, meta, uuid, XMP_, iods,
 * boîtes constructeur ou inconnues…) devient une boîte `free` de même taille, contenu à zéro.
 * Les boîtes conservées ne contenant pas de sous-boîtes listées ici ne sont pas parcourues.
 */
const KEEP: Record<string, Set<string>> = {
  moov: new Set(['mvhd', 'trak', 'mvex']),
  trak: new Set(['tkhd', 'mdia', 'edts', 'tref']),
  edts: new Set(['elst']),
  mdia: new Set(['mdhd', 'hdlr', 'minf']),
  minf: new Set(['vmhd', 'smhd', 'hdlr', 'dinf', 'stbl']),
  dinf: new Set(['dref']),
  stbl: new Set(['stsd', 'stts', 'ctts', 'cslg', 'stss', 'stps', 'stsc', 'stsz', 'stz2', 'stco', 'co64', 'sdtp', 'sbgp', 'sgpd', 'subs', 'saiz', 'saio', 'stsh', 'padb']),
  mvex: new Set(['mehd', 'trex', 'trep']),
  moof: new Set(['mfhd', 'traf']),
  traf: new Set(['tfhd', 'tfdt', 'trun', 'sbgp', 'sgpd', 'subs', 'saiz', 'saio', 'senc']),
};
/** Premier niveau : conservées (meta seulement pour les images AVIF, traitée à part). */
const TOP_KEEP = new Set(['ftyp', 'moov', 'mdat', 'moof', 'mfra', 'sidx', 'styp', 'ssix', 'wide']);
/** Seules pistes acceptées : image et son. */
const TRACK_HANDLERS = new Set(['vide', 'soun']);
export const EXTRA_TRACK_REFUSAL =
  'Cette vidéo contient des données annexes (sous-titres, position, code temporel…) qui ne peuvent pas être retirées sans la modifier : exportez-la sans ces pistes puis réessayez.';

async function handlerOf(file: Blob, hdlr: Box): Promise<string> {
  // FullBox : version/flags(4) + pre_defined(4) + handler_type(4)
  const h = await readSlice(file, hdlr.start + hdlr.headerSize, Math.min(hdlr.start + hdlr.size, hdlr.start + hdlr.headerSize + 12));
  if (h.length < 12) throw new MalformedFileError('Vidéo MP4/MOV invalide (hdlr tronqué).');
  return fourcc(h, 8);
}

/**
 * LISTE BLANCHE des sous-boîtes d'une description d'échantillon (stsd → avc1/hvc1/av01/mp4a…) :
 * paramètres de décodage et de couleur uniquement. Toute autre sous-boîte → `free` de même taille.
 */
const SAMPLE_ENTRY_KEEP = new Set([
  'avcC', 'hvcC', 'av1C', 'vpcC', 'esds', 'dOps', 'colr', 'pasp', 'btrt', 'clap', 'mdcv', 'clli', 'chnl',
  'dac3', 'dec3', 'dac4', 'alac', 'wave', 'chan', 'fiel', 'gama', 'SmDm', 'CoLL', 'dvcC', 'dvvC', 'lhvC', 'ccst', 'sinf',
]);

/** Taille de la partie fixe d'une entrée d'échantillon, selon le type de piste (et la version audio QuickTime). */
async function sampleEntryFixed(file: Blob, entry: Box, handler: string): Promise<number> {
  if (handler === 'vide') return 78;
  // Audio : 28 octets (ISO / QuickTime v0) ; QuickTime v1 : +16 ; v2 : +36.
  const h = await readSlice(file, entry.start + entry.headerSize, entry.start + entry.headerSize + 10);
  const v = h.length >= 10 ? u16(h, 8) : 0;
  return v === 1 ? 44 : v === 2 ? 64 : 28;
}

async function walkStsd(file: Blob, stsd: Box, handler: string, patches: Patch[], removed: string[]) {
  // FullBox : version/flags(4) + entry_count(4), puis les entrées.
  const entries = await readBoxes(file, stsd.start + stsd.headerSize + 8, stsd.start + stsd.size);
  for (const e of entries) {
    const fixed = await sampleEntryFixed(file, e, handler);
    const start = e.start + e.headerSize + fixed;
    if (start > e.start + e.size) throw new MalformedFileError('Vidéo MP4/MOV invalide (description d\'échantillon tronquée).');
    let subs: Box[];
    try {
      subs = await readBoxes(file, start, e.start + e.size);
    } catch (err) {
      throw new UnsupportedFormatError(EXTRA_TRACK_REFUSAL, { cause: err });
    }
    for (const b of subs) {
      if (b.type === 'free' || b.type === 'skip') zeroBody(b, patches);
      else if (!SAMPLE_ENTRY_KEEP.has(b.type)) {
        neutralize(b, patches);
        removed.push(`stsd/${e.type}/${b.type}`);
      }
    }
  }
}

async function walkVideo(file: Blob, container: Box, patches: Patch[], removed: string[], handler = '') {
  const keep = KEEP[container.type];
  const children = await readBoxes(file, container.start + container.headerSize, container.start + container.size);
  if (container.type === 'trak') {
    const mdia = children.find((c) => c.type === 'mdia');
    const hdlr = mdia && (await readBoxes(file, mdia.start + mdia.headerSize, mdia.start + mdia.size)).find((c) => c.type === 'hdlr');
    if (!hdlr) throw new MalformedFileError('Vidéo MP4/MOV invalide (piste sans type).');
    handler = await handlerOf(file, hdlr);
    if (!TRACK_HANDLERS.has(handler)) throw new UnsupportedFormatError(EXTRA_TRACK_REFUSAL);
  }
  for (const b of children) {
    if (b.type === 'free' || b.type === 'skip') zeroBody(b, patches);
    else if (!keep.has(b.type)) {
      neutralize(b, patches);
      removed.push(`${container.type}/${b.type}`);
    } else if (b.type === 'stsd' && handler) await walkStsd(file, b, handler, patches, removed);
    else if (KEEP[b.type]) await walkVideo(file, b, patches, removed, handler);
  }
}

// ---------- HEIF / AVIF : items Exif / XMP ----------

interface ItemInfo {
  id: number;
  type: string;
  contentType: string;
}

function cstr(b: Uint8Array, o: number): [string, number] {
  let e = o;
  while (e < b.length && b[e] !== 0) e++;
  return [String.fromCharCode(...b.subarray(o, e)), e + 1];
}

function parseInfe(b: Uint8Array, o: number, end: number): ItemInfo | null {
  const v = b[o];
  let p = o + 4;
  if (v < 2) {
    const id = u16(b, p);
    p += 4;
    const [, p2] = cstr(b.subarray(0, end), p);
    const [ct] = cstr(b.subarray(0, end), p2);
    return { id, type: '', contentType: ct };
  }
  const id = v === 2 ? u16(b, p) : u32(b, p);
  p += v === 2 ? 2 : 4;
  p += 2; // protection index
  const type = fourcc(b, p);
  p += 4;
  const [, p2] = cstr(b.subarray(0, end), p);
  let contentType = '';
  if (type === 'mime') [contentType] = cstr(b.subarray(0, end), p2);
  return { id, type, contentType };
}

interface Extent {
  method: number;
  offset: number;
  length: number;
}

/** Message client (non technique) ; le détail technique est dans `cause`. */
export const AVIF_REFUSAL =
  "Cette photo AVIF ne peut pas être nettoyée de ses métadonnées sans être modifiée : exportez-la en JPEG ou en AVIF simple puis réessayez. Aucun média n'a été modifié.";
const avifRefusal = (detail: string) => new UnsupportedFormatError(AVIF_REFUSAL, { cause: new Error(detail) });

function readN(b: Uint8Array, o: number, n: number): number {
  if (n === 0) return 0;
  if (n === 4) return u32(b, o);
  if (n === 8) return u64(b, o);
  throw avifRefusal(`iloc : taille de champ ${n} non gérée`);
}

function parseIloc(b: Uint8Array, o: number): Map<number, Extent[]> {
  const v = b[o];
  let p = o + 4;
  const offSize = b[p] >> 4;
  const lenSize = b[p] & 15;
  const baseSize = b[p + 1] >> 4;
  const idxSize = v >= 1 ? b[p + 1] & 15 : 0;
  p += 2;
  const count = v < 2 ? u16(b, p) : u32(b, p);
  p += v < 2 ? 2 : 4;
  const map = new Map<number, Extent[]>();
  for (let i = 0; i < count; i++) {
    const id = v < 2 ? u16(b, p) : u32(b, p);
    p += v < 2 ? 2 : 4;
    let method = 0;
    if (v >= 1) {
      method = u16(b, p) & 15;
      p += 2;
    }
    p += 2; // data_reference_index
    const base = readN(b, p, baseSize);
    p += baseSize;
    const n = u16(b, p);
    p += 2;
    const ext: Extent[] = [];
    for (let k = 0; k < n; k++) {
      p += idxSize;
      const off = readN(b, p, offSize);
      p += offSize;
      const len = readN(b, p, lenSize);
      p += lenSize;
      ext.push({ method, offset: base + off, length: len });
    }
    map.set(id, ext);
  }
  return map;
}

const META_KEEP = new Set(['hdlr', 'pitm', 'iloc', 'iinf', 'iref', 'iprp', 'idat', 'dinf', 'grpl']);
const IMAGE_ITEMS = new Set(['av01', 'grid']);

const EMPTY_TIFF = Uint8Array.from([0, 0, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0]);

async function neutralizeHeifItems(file: Blob, meta: Box, patches: Patch[], removed: string[]) {
  const b = await readSlice(file, meta.start, meta.start + meta.size);
  // meta est une FullBox : 4 octets version/flags après l'en-tête.
  const children = await readBoxes(file, meta.start + meta.headerSize + 4, meta.start + meta.size);
  const rel = (x: Box) => x.start - meta.start;
  const items: ItemInfo[] = [];
  let iloc: Map<number, Extent[]> | null = null;
  let idatStart = -1;
  let idatEnd = -1;
  for (const c of children) {
    if (c.type === 'iinf') {
      const o = rel(c) + c.headerSize;
      const v = b[o];
      const sub = await readBoxes(file, c.start + c.headerSize + 4 + (v === 0 ? 2 : 4), c.start + c.size);
      for (const s of sub) if (s.type === 'infe') {
        const info = parseInfe(b, rel(s) + s.headerSize, rel(s) + s.size);
        if (info) items.push(info);
      }
    } else if (c.type === 'iloc') iloc = parseIloc(b, rel(c) + c.headerSize);
    else if (c.type === 'idat') {
      idatStart = c.start + c.headerSize;
      idatEnd = c.start + c.size;
    } else if (c.type === 'free' || c.type === 'skip') zeroBody(c, patches);
    else if (!META_KEEP.has(c.type)) {
      neutralize(c, patches); // xml, bxml, ipro, boîtes inconnues…
      removed.push(`meta/${c.type}`);
    }
  }
  // LISTE BLANCHE des items : image AV1 (couleur ou alpha), grille ; Exif/XMP acceptés mais écrasés ci-dessous.
  for (const it of items) {
    const meta = it.type === 'Exif' || ((it.type === 'mime' || it.type === '') && /xmp|rdf\+xml/i.test(it.contentType));
    if (!meta && !IMAGE_ITEMS.has(it.type)) {
      throw avifRefusal(`item non autorisé : « ${it.type || it.contentType || '?'} »`);
    }
  }
  const targets = items.filter(
    (i) => i.type === 'Exif' || (i.type === 'mime' && /xmp|rdf\+xml/i.test(i.contentType)) || (i.type === '' && /xmp|rdf\+xml/i.test(i.contentType)),
  );
  for (const it of targets) {
    const ext = iloc?.get(it.id);
    if (!ext) continue; // item déclaré sans données
    for (const e of ext) {
      let start: number;
      if (e.method === 0) start = e.offset;
      else if (e.method === 1) {
        if (idatStart < 0) throw new MalformedFileError('HEIF/AVIF : idat absent.');
        start = idatStart + e.offset;
      } else throw avifRefusal('iloc construction_method 2 (référence par item) non gérée');
      const end = start + e.length;
      if (e.length === 0 || end > file.size || (e.method === 1 && end > idatEnd)) {
        throw avifRefusal('bloc de métadonnées mal délimité (extent vide ou hors fichier)');
      }
      if (it.type === 'Exif') {
        if (e === ext[0] && e.length >= EMPTY_TIFF.length) {
          patches.push({ start, end: start + EMPTY_TIFF.length, data: EMPTY_TIFF });
          if (e.length > EMPTY_TIFF.length) patches.push({ start: start + EMPTY_TIFF.length, end, zeros: true });
        } else patches.push({ start, end, zeros: true });
      } else {
        patches.push({ start, end, data: new Uint8Array(e.length).fill(0x20) });
      }
    }
    removed.push(it.type === 'Exif' ? 'item Exif' : 'item XMP');
  }
}

export async function stripIsobmff(file: Blob, mode: 'image' | 'video', mime: string): Promise<StripOutput> {
  const top = await readBoxes(file, 0, file.size);
  if (mode === 'video' && !top.some((b) => b.type === 'moov')) throw new MalformedFileError('Vidéo MP4/MOV invalide (moov absent).');
  if (mode === 'image' && !top.some((b) => b.type === 'meta')) throw new MalformedFileError('Image HEIF/AVIF invalide (meta absent).');
  const patches: Patch[] = [];
  const removed: string[] = [];
  for (const b of top) {
    if (b.type === 'free' || b.type === 'skip') zeroBody(b, patches);
    else if (b.type === 'meta' && mode === 'image') await neutralizeHeifItems(file, b, patches, removed);
    else if (!TOP_KEEP.has(b.type)) {
      neutralize(b, patches);
      removed.push(b.type);
    } else if (KEEP[b.type]) await walkVideo(file, b, patches, removed);
  }
  // Applique les patches (triés, sans chevauchement) sur les tranches du fichier d'origine.
  patches.sort((a, c) => a.start - c.start || c.end - a.end);
  const parts: Part[] = [];
  let pos = 0;
  for (const p of patches) {
    if (p.end <= pos) continue; // inclus dans un patch précédent
    if (p.start < pos) throw new MalformedFileError('Métadonnées imbriquées incohérentes.');
    if (p.start > pos) parts.push({ kind: 'src', start: pos, end: p.start });
    if (p.zeros) parts.push({ kind: 'zeros', length: p.end - p.start });
    else parts.push({ kind: 'bytes', data: p.data! });
    pos = p.end;
  }
  if (pos < file.size) parts.push({ kind: 'src', start: pos, end: file.size });
  return { blob: compose(file, parts, mime), removed, notes: [] };
}
