/**
 * Fichiers FACTICES géolocalisés pour les tests du retrait de métadonnées.
 * Chaque générateur renvoie le fichier complet ET la version attendue après retrait,
 * construite ICI, indépendamment du code de production (liste des segments conservés,
 * ou mêmes octets avec les boîtes de métadonnées neutralisées).
 */
import { deflateSync } from 'node:zlib';

export const GPS_LAT = '48.858370';
export const GPS_TEXT = '+48.8584+002.2945/';
export const SERIAL = 'SN-CAM-0042-XYZ';
export const MAKE = 'FakeCam';

const be16 = (n: number) => [n >> 8, n & 255];
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const asc = (s: string) => [...Buffer.from(s, 'latin1')];
const cat = (...a: Array<Uint8Array | number[]>) => Buffer.concat(a.map((x) => Buffer.from(x)));

/** TIFF/Exif big-endian : IFD0 (Make, Orientation, ExifIFD, GPSIFD), ExifIFD (BodySerialNumber), GPS IFD. */
export function exifTiff(orientation = 6): Buffer {
  const make = asc(`${MAKE}\0`);
  const serial = asc(`${SERIAL}\0`);
  const lat = asc(`${GPS_LAT}\0`); // valeur non standard mais repérable (ASCII) pour les tests
  // Mise en page : header(8) | IFD0 (2+4*12+4=54) @8 | ExifIFD (2+12+4=18) @62 | GPS (2+2*12+4=30) @80 | data @110
  const dataStart = 110;
  const makeOff = dataStart;
  const serialOff = makeOff + make.length;
  const latOff = serialOff + serial.length;
  const entry = (tag: number, type: number, count: number, val: number[]) => [...be16(tag), ...be16(type), ...be32(count), ...val];
  const ifd0 = [
    ...be16(4),
    ...entry(0x010f, 2, make.length, be32(makeOff)),
    ...entry(0x0112, 3, 1, [...be16(orientation), 0, 0]),
    ...entry(0x8769, 4, 1, be32(62)),
    ...entry(0x8825, 4, 1, be32(80)),
    ...be32(0),
  ];
  const exif = [...be16(1), ...entry(0xa431, 2, serial.length, be32(serialOff)), ...be32(0)];
  const gps = [...be16(2), ...entry(0x0001, 2, 2, asc('N\0').concat([0, 0])), ...entry(0x0002, 2, lat.length, be32(latOff)), ...be32(0)];
  const t = cat(asc('MM'), be16(42), be32(8), ifd0, exif, gps, make, serial, lat);
  if (62 !== 8 + ifd0.length || 80 !== 62 + exif.length || dataStart !== 80 + gps.length) throw new Error('mise en page TIFF');
  return t;
}

const xmp = () =>
  asc(
    `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
      `<rdf:Description exif:GPSLatitude="${GPS_LAT}" aux:SerialNumber="${SERIAL}"/></rdf:RDF></x:xmpmeta>`,
  );

// ---------------- JPEG ----------------
const seg = (marker: number, body: number[] | Buffer) => cat([0xff, marker, ...be16(body.length + 2)], body);

export interface Built {
  file: Buffer;
  expected: Buffer;
}

/**
 * JPEG factice : SOI, APP0 JFIF, APP1 Exif(GPS+série), APP1 XMP, APP2 ICC, APP13 IPTC, COM, DQT, SOF0, DHT,
 * SOS + données « entropiques » pseudo-aléatoires, EOI. Attendu : mêmes segments sans métadonnées,
 * APP1 minimal (orientation seule) à la place de l'Exif.
 */
export function makeJpeg(opts: { orientation?: number; entropyBytes?: number; mpfTrailer?: boolean; trailingJunk?: boolean; appendGeoJpeg?: boolean; zeroPadding?: number; jfifThumb?: boolean; jfxxThumb?: boolean; unknownApp?: boolean } = {}): Built {
  const orientation = opts.orientation ?? 6;
  const soi = Buffer.from([0xff, 0xd8]);
  // JFIF : avec option, vignette RGB 6×1 dont les octets « contiennent » la position (doit disparaître).
  const thumb = asc(GPS_LAT + '12345678').slice(0, 18);
  const app0 = opts.jfifThumb ? seg(0xe0, cat(asc('JFIF\0'), [1, 1, 0, 0, 1, 0, 1, 6, 1], thumb)) : seg(0xe0, cat(asc('JFIF\0'), [1, 1, 0, 0, 1, 0, 1, 0, 0]));
  const app0Expected = seg(0xe0, cat(asc('JFIF\0'), [1, 1, 0, 0, 1, 0, 1, 0, 0]));
  // JFXX : vignette au format JPEG, elle-même géolocalisée (doit disparaître entièrement).
  const jfxx = opts.jfxxThumb ? seg(0xe0, cat(asc('JFXX\0'), [0x10], [0xff, 0xd8], seg(0xe1, cat(asc('Exif\0\0'), exifTiff(1))), [0xff, 0xd9])) : Buffer.alloc(0);
  // APP5 inconnu (donnée constructeur avec numéro de série).
  const app5 = opts.unknownApp ? seg(0xe5, asc(`vendor ${SERIAL} ${GPS_TEXT}`)) : Buffer.alloc(0);
  const app1 = seg(0xe1, cat(asc('Exif\0\0'), exifTiff(orientation)));
  const app1x = seg(0xe1, cat(asc('http://ns.adobe.com/xap/1.0/\0'), xmp()));
  const icc = seg(0xe2, cat(asc('ICC_PROFILE\0'), [1, 1], asc('fake-icc-profile-bytes')));
  const app13 = seg(0xed, cat(asc('Photoshop 3.0\0'), asc(`8BIM IPTC city=Paris ${GPS_TEXT}`)));
  const com = seg(0xfe, asc(`camera ${SERIAL}`));
  const dqt = seg(0xdb, [0, ...Array.from({ length: 64 }, (_, i) => (i % 50) + 1)]);
  const sof = seg(0xc0, [8, 0, 16, 0, 16, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  const dht = seg(0xc4, [0, ...Array(16).fill(0).map((_, i) => (i === 0 ? 1 : 0)), 0]);
  const sosHdr = seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);
  const n = opts.entropyBytes ?? 4096;
  const ent = Buffer.alloc(n);
  let x = 12345;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    ent[i] = (x >>> 16) & 0xfe; // jamais 0xFF : pas de marqueur parasite
  }
  const eoi = Buffer.from([0xff, 0xd9]);
  const primaryTail = cat(dqt, sof, dht, sosHdr, ent, eoi);
  let mpf = Buffer.alloc(0);
  let secondary = Buffer.alloc(0);
  if (opts.mpfTrailer) {
    // Image secondaire (aperçu) qui contient ELLE AUSSI un Exif GPS : doit disparaître.
    secondary = cat(soi, app1, dqt, sof, sosHdr, ent.subarray(0, 64), eoi);
  }
  const build = (primarySize: number) => {
    const tiff = cat(asc('MM'), be16(42), be32(8), be16(1), be16(0xb002), be16(7), be32(32), be32(26), be32(0), be32(0), be32(primarySize), be32(0), be32(0), be32(0), be32(0), be32(0), be32(0), be32(0));
    return seg(0xe2, cat(asc('MPF\0'), tiff));
  };
  if (opts.mpfTrailer) {
    mpf = build(0);
    const primarySize = soi.length + app0.length + jfxx.length + app5.length + app1.length + app1x.length + icc.length + mpf.length + app13.length + com.length + primaryTail.length;
    mpf = build(primarySize);
  }
  // 2e JPEG complet et géolocalisé collé après le premier, SANS MPF (doit être refusé).
  const appended = opts.appendGeoJpeg ? cat(soi, app1, dqt, sof, dht, sosHdr, ent.subarray(0, 128), eoi) : Buffer.alloc(0);
  const file = cat(soi, app0, jfxx, app5, app1, app1x, icc, mpf, app13, com, primaryTail, secondary, appended, opts.trailingJunk ? asc('MOTIONPHOTO-MP4-DATA') : [], Buffer.alloc(opts.zeroPadding ?? 0));
  const minimal = orientation !== 1
    ? seg(0xe1, cat(asc('Exif\0\0'), asc('MM'), be16(42), be32(8), be16(1), be16(0x0112), be16(3), be32(1), be16(orientation), [0, 0], be32(0)))
    : Buffer.alloc(0);
  const expected = cat(soi, app0Expected, minimal, icc, primaryTail);
  return { file, expected };
}

// ---------------- PNG ----------------
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (b: Buffer) => {
  let c = 0xffffffff;
  for (const v of b) c = CRC[(c ^ v) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer | number[]) => {
  const td = cat(asc(type), data);
  return cat(be32(td.length - 4), td, be32(crc32(td)));
};

/** PNG RGB 8 bits VALIDE (décodable) + eXIf/tEXt/iTXt/zTXt géolocalisés. */
export function makePng(w = 16, h = 16): Built {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([x * 16, y * 16, 128], y * (w * 3 + 1) + 1 + x * 3);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = chunk('IHDR', [...be32(w), ...be32(h), 8, 2, 0, 0, 0]);
  const srgb = chunk('sRGB', [0]);
  const exif = chunk('eXIf', exifTiff(1));
  const text = chunk('tEXt', asc(`Serial\0${SERIAL}`));
  const itxt = chunk('iTXt', cat(asc('XML:com.adobe.xmp\0\0\0\0\0'), xmp()));
  const ztxt = chunk('zTXt', cat(asc('Location\0\0'), deflateSync(Buffer.from(GPS_TEXT))));
  const z = deflateSync(raw);
  const idat1 = chunk('IDAT', z.subarray(0, Math.floor(z.length / 2)));
  const idat2 = chunk('IDAT', z.subarray(Math.floor(z.length / 2)));
  const textAfter = chunk('tEXt', asc(`GPS\0${GPS_LAT}`));
  const iend = chunk('IEND', []);
  const cabx = chunk('caBX', asc(`c2pa manifest ${SERIAL} ${GPS_TEXT}`));
  return {
    file: cat(sig, ihdr, srgb, exif, text, itxt, ztxt, cabx, idat1, idat2, textAfter, iend),
    expected: cat(sig, ihdr, srgb, idat1, idat2, iend),
  };
}

// ---------------- ISOBMFF ----------------
const box = (type: string, ...body: Array<Buffer | number[]>) => {
  const b = cat(...body);
  return cat(be32(b.length + 8), asc(type), b);
};
const fullbox = (type: string, v: number, flags: number, ...body: Array<Buffer | number[]>) => box(type, [v, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255], ...body);

/** Remplace des plages [start, end) (boîtes) par `free` + zéros dans une copie. */
function neutralized(file: Buffer, ranges: Array<[number, number]>): Buffer {
  const e = Buffer.from(file);
  for (const [s, t] of ranges) {
    e.write('free', s + 4, 'latin1');
    e.fill(0, s + 8, t);
  }
  return e;
}

const XMP_UUID = [0xbe, 0x7a, 0xcf, 0xcb, 0x97, 0xa9, 0x42, 0xe8, 0x9c, 0x71, 0x99, 0x94, 0x91, 0xe3, 0xaf, 0xac];

/**
 * MP4 factice : ftyp, moov{mvhd, udta{©xyz, ©mak, ©mod-série}, meta{hdlr, keys, ilst}, trak{tkhd, udta{©xyz}, mdia{mdhd}}},
 * uuid XMP, free (avec résidu de métadonnées), mdat(payload). `mdatSize` peut être énorme : le payload
 * est fourni par `writeMdat` côté appelant (fichier sur disque) — ici on renvoie l'en-tête et l'attendu.
 */
export function mp4Header(mdatPayloadSize: number, brand = 'isom', handler = 'vide'): { head: Buffer; expectedHead: Buffer; mdatHeader: Buffer } {
  const ftyp = box('ftyp', asc(brand), be32(0x200), asc(brand), asc('mp42'));
  const mvhd = fullbox('mvhd', 0, 0, Buffer.alloc(96, 1));
  const xyz = box('\xa9xyz', be16(GPS_TEXT.length), be16(0x15c7), asc(GPS_TEXT));
  const mak = box('\xa9mak', be16(MAKE.length), be16(0), asc(MAKE));
  const mod = box('\xa9mod', be16(SERIAL.length), be16(0), asc(SERIAL));
  const udta = box('udta', xyz, mak, mod);
  const meta = box('meta', fullbox('hdlr', 0, 0, be32(0), asc('mdta'), Buffer.alloc(13)),
    fullbox('keys', 0, 0, be32(1), box('mdta', asc('com.apple.quicktime.location.ISO6709'))),
    box('ilst', box('\0\0\0\x01', box('data', be32(1), be32(0), asc(GPS_TEXT)))));
  const tkhd = fullbox('tkhd', 0, 3, Buffer.alloc(80, 2));
  const tudta = box('udta', box('\xa9xyz', be16(GPS_TEXT.length), be16(0), asc(GPS_TEXT)));
  const mdia = box('mdia', fullbox('mdhd', 0, 0, Buffer.alloc(20, 3)), fullbox('hdlr', 0, 0, be32(0), asc(handler), Buffer.alloc(13)));
  const trak = box('trak', tkhd, tudta, mdia);
  const moov = box('moov', mvhd, udta, meta, trak);
  const uuid = box('uuid', XMP_UUID, xmp());
  const free = box('free', asc(`old ${SERIAL}`));
  const head = cat(ftyp, moov, uuid, free);
  const mdatHeader = Buffer.from([...be32(mdatPayloadSize + 8), ...asc('mdat')]);
  if (mdatPayloadSize + 8 > 0xffffffff) throw new Error('mdat trop grand pour ce générateur');
  // Plages de métadonnées attendues neutralisées (positions absolues).
  const moovStart = ftyp.length;
  const udtaStart = moovStart + 8 + mvhd.length;
  const metaStart = udtaStart + udta.length;
  const trakStart = metaStart + meta.length;
  const tudtaStart = trakStart + 8 + tkhd.length;
  const uuidStart = moovStart + moov.length;
  const freeStart = uuidStart + uuid.length;
  const expectedHead = neutralized(head, [
    [udtaStart, udtaStart + udta.length],
    [metaStart, metaStart + meta.length],
    [tudtaStart, tudtaStart + tudta.length],
    [uuidStart, uuidStart + uuid.length],
  ]);
  expectedHead.fill(0, freeStart + 8, freeStart + free.length); // contenu des free remis à zéro
  return { head, expectedHead, mdatHeader };
}

export function makeMp4(payload: Buffer, brand = 'isom', handler = 'vide'): Built {
  const { head, expectedHead, mdatHeader } = mp4Header(payload.length, brand, handler);
  return { file: cat(head, mdatHeader, payload), expected: cat(expectedHead, mdatHeader, payload) };
}

/**
 * AVIF factice : ftyp(avif), meta{hdlr pict, pitm, iinf{infe av01, infe Exif, infe mime XMP}, iloc}, mdat{image, Exif, XMP}.
 * Attendu : item Exif = offset 0 + TIFF vide valide + zéros ; item XMP = espaces ; données image intactes.
 */
export function makeAvif(): Built {
  const image = Buffer.alloc(300);
  for (let i = 0; i < image.length; i++) image[i] = (i * 37 + 11) & 255;
  const exifPayload = cat(be32(0), exifTiff(1));
  const xmpPayload = Buffer.from(xmp());
  const ftyp = box('ftyp', asc('avif'), be32(0), asc('avif'), asc('mif1'), asc('miaf'));
  const infe = (id: number, type: string, extra: Buffer | number[] = []) => fullbox('infe', 2, 0, be16(id), be16(0), asc(type), [0], extra);
  const iinf = fullbox('iinf', 0, 0, be16(3), infe(1, 'av01'), infe(2, 'Exif'), infe(3, 'mime', cat(asc('application/rdf+xml\0'))));
  // iloc v0, offset_size=4 length_size=4 base=0 ; offsets absolus remplis après calcul.
  const mkIloc = (o1: number, o2: number, o3: number) =>
    fullbox('iloc', 0, 0, [0x44, 0x00], be16(3),
      be16(1), be16(0), be16(1), be32(o1), be32(image.length),
      be16(2), be16(0), be16(1), be32(o2), be32(exifPayload.length),
      be16(3), be16(0), be16(1), be32(o3), be32(xmpPayload.length));
  const metaOf = (iloc: Buffer) => fullbox('meta', 0, 0, fullbox('hdlr', 0, 0, be32(0), asc('pict'), Buffer.alloc(13)), fullbox('pitm', 0, 0, be16(1)), iinf, iloc);
  const metaLen = metaOf(mkIloc(0, 0, 0)).length;
  const mdatStart = ftyp.length + metaLen + 8;
  const o1 = mdatStart, o2 = o1 + image.length, o3 = o2 + exifPayload.length;
  const file = cat(ftyp, metaOf(mkIloc(o1, o2, o3)), box('mdat', image, exifPayload, xmpPayload));
  const expected = Buffer.from(file);
  const emptyTiff = Buffer.from([0, 0, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0]);
  expected.fill(0, o2, o2 + exifPayload.length);
  emptyTiff.copy(expected, o2);
  expected.fill(0x20, o3, o3 + xmpPayload.length);
  return { file, expected };
}

/**
 * Position du n-ième marqueur SOS d'un JPEG (parcours indépendant du code de production :
 * segments jusqu'au 1er SOS, puis données compressées en sautant FF00 / RSTn / FF de bourrage).
 */
export function nthSos(jpeg: Buffer, n: number): number {
  let p = 2;
  let seen = 0;
  for (;;) {
    const m = jpeg[p + 1];
    if (m === 0xda) {
      if (++seen === n) return p;
      p += 2 + jpeg.readUInt16BE(p + 2);
      while (!(jpeg[p] === 0xff && jpeg[p + 1] !== 0 && jpeg[p + 1] !== 0xff && !(jpeg[p + 1] >= 0xd0 && jpeg[p + 1] <= 0xd7))) p++;
      continue;
    }
    if (m === 0xd9) throw new Error(`moins de ${n} scans`);
    p += 2 + jpeg.readUInt16BE(p + 2);
  }
}

/** Insère un APP1 Exif géolocalisé et un COM avec numéro de série AVANT le 2e scan d'un JPEG progressif. */
export function geoBetweenScans(progressive: Buffer): Buffer {
  const at = nthSos(progressive, 2);
  const app1 = seg(0xe1, cat(asc('Exif\0\0'), exifTiff(6)));
  const com = seg(0xfe, asc(`camera ${SERIAL}`));
  return cat(progressive.subarray(0, at), app1, com, progressive.subarray(at));
}
