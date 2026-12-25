import { describe, expect, it } from 'vitest';
import { MediaError } from '../src/media/errors.ts';
import { stripMetadata } from '../src/media/strip/index.ts';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { geoBetweenScans, GPS_LAT, GPS_TEXT, makeAvif, makeJpeg, makeMp4, makePng, SERIAL } from './fixtures/geo.ts';

const toBlob = (b: Uint8Array) => new Blob([new Uint8Array(b)]);
const bytes = async (b: Blob) => Buffer.from(await b.arrayBuffer());
const has = (buf: Buffer, s: string) => buf.includes(Buffer.from(s, 'latin1'));

/** Blob instrumenté : enregistre la taille de chaque lecture (pour prouver qu'on ne lit que des en-têtes). */
function spyBlob(buf: Buffer) {
  const reads: number[] = [];
  const blob = toBlob(buf);
  const origSlice = blob.slice.bind(blob);
  (blob as Blob).arrayBuffer = () => {
    reads.push(blob.size);
    return Blob.prototype.arrayBuffer.call(blob);
  };
  blob.slice = (start?: number, end?: number, type?: string) => {
    const s = origSlice(start, end, type);
    const ab = s.arrayBuffer.bind(s);
    s.arrayBuffer = () => {
      reads.push(s.size);
      return ab();
    };
    return s;
  };
  return { blob, reads };
}

function assertClean(out: Buffer) {
  expect(has(out, GPS_LAT)).toBe(false);
  expect(has(out, GPS_TEXT)).toBe(false);
  expect(has(out, SERIAL)).toBe(false);
}

describe('retrait EXIF/GPS — JPEG', () => {
  it('APP1 Exif/XMP, APP13, COM retirés ; orientation conservée ; flux image identique octet pour octet', async () => {
    const { file, expected } = makeJpeg({ orientation: 6 });
    expect(has(file, GPS_LAT) && has(file, SERIAL)).toBe(true); // le factice est bien « géolocalisé »
    const r = await stripMetadata(toBlob(file));
    const out = await bytes(r.blob);
    assertClean(out);
    expect(out.equals(expected)).toBe(true);
    // Le flux SOS→EOI d'origine est présent tel quel, à la fin.
    const sos = file.indexOf(Buffer.from([0xff, 0xda]));
    expect(out.subarray(out.length - (file.length - sos)).equals(file.subarray(sos))).toBe(true);
    expect(r.format).toBe('jpeg');
    expect(r.removed).toEqual(expect.arrayContaining(['APP1 Exif', 'APP1 XMP', 'APP13 Photoshop/IPTC', 'COM']));
  });

  it.each([
    ['APP0 JFIF avec vignette (octets géolocalisés) : JFIF reconstruit sans vignette', { jfifThumb: true }],
    ['APP0 JFXX avec vignette JPEG géolocalisée : retiré', { jfxxThumb: true }],
    ['APPn inconnu (APP5 constructeur) : retiré', { unknownApp: true }],
    ['les trois à la fois', { jfifThumb: true, jfxxThumb: true, unknownApp: true }],
  ])('liste blanche JPEG — %s', async (_n, o) => {
    const { file, expected } = makeJpeg(o);
    expect(has(file, GPS_LAT)).toBe(true);
    const out = await bytes((await stripMetadata(toBlob(file))).blob);
    assertClean(out);
    expect(out.equals(expected)).toBe(true);
  });

  it('APP14 Adobe avec données au-delà des 12 octets standard : réécrit à 12 octets', async () => {
    const { file } = makeJpeg();
    const sof = file.indexOf(Buffer.from([0xff, 0xdb]));
    const adobeLong = Buffer.concat([Buffer.from([0xff, 0xee, 0, 14 + 20]), Buffer.from('Adobe'), Buffer.from([0, 100, 0, 0, 0, 0, 1]), Buffer.from(SERIAL.padEnd(20, '.'))]);
    const f2 = Buffer.concat([file.subarray(0, sof), adobeLong, file.subarray(sof)]);
    const out = await bytes((await stripMetadata(toBlob(f2))).blob);
    expect(has(out, SERIAL)).toBe(false);
    const j = out.indexOf(Buffer.from('Adobe'));
    expect(out.readUInt16BE(j - 2)).toBe(14);
    expect(out.subarray(j, j + 12).equals(adobeLong.subarray(4, 16))).toBe(true);
  });

  it('orientation 1 : aucun APP1 réinjecté', async () => {
    const { file, expected } = makeJpeg({ orientation: 1 });
    const out = await bytes((await stripMetadata(toBlob(file))).blob);
    expect(out.equals(expected)).toBe(true);
    expect(out.includes(Buffer.from('Exif'))).toBe(false);
  });

  it('idempotent', async () => {
    const { file } = makeJpeg();
    const once = await bytes((await stripMetadata(toBlob(file))).blob);
    const twice = await bytes((await stripMetadata(toBlob(once))).blob);
    expect(twice.equals(once)).toBe(true);
  });

  it('MPF : image secondaire (avec son propre Exif GPS) supprimée, image principale intacte', async () => {
    const { file, expected } = makeJpeg({ mpfTrailer: true });
    const out = await bytes((await stripMetadata(toBlob(file))).blob);
    assertClean(out);
    expect(out.equals(expected)).toBe(true);
  });

  it('2e JPEG géolocalisé collé après le premier, sans MPF : refus (jamais de troncature silencieuse)', async () => {
    const { file } = makeJpeg({ appendGeoJpeg: true });
    const p = stripMetadata(toBlob(file));
    await expect(p).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
    await expect(p).rejects.toThrow(/seconde image/);
  });

  it('bourrage de zéros après EOI : accepté, retiré', async () => {
    const { file, expected } = makeJpeg({ zeroPadding: 4096 });
    expect((await bytes((await stripMetadata(toBlob(file))).blob)).equals(expected)).toBe(true);
  });

  it('JPEG progressif avec APP1 Exif GPS + COM entre deux scans : retirés, fichier = progressif d’origine octet pour octet', async () => {
    const prog = readFileSync(join(import.meta.dirname, 'fixtures/progressive.jpg'));
    const geo = geoBetweenScans(prog);
    expect(has(geo, GPS_LAT) && has(geo, SERIAL)).toBe(true);
    const r = await stripMetadata(toBlob(geo));
    const out = await bytes(r.blob);
    assertClean(out);
    expect(out.equals(prog)).toBe(true); // donc pixels décodés identiques (vérifié aussi dans Chromium : test:e2e)
    expect(r.removed).toEqual(expect.arrayContaining(['APP1 (entre deux scans)', 'COM (entre deux scans)']));
  });

  it('JPEG tronqué (pas de fin d’image) : refus', async () => {
    const { file } = makeJpeg();
    await expect(stripMetadata(toBlob(file.subarray(0, file.length - 2)))).rejects.toMatchObject({ code: 'MALFORMED' });
  });

  it('données inconnues après EOI (photo animée) : refus typé, pas de passage silencieux', async () => {
    const { file } = makeJpeg({ trailingJunk: true });
    await expect(stripMetadata(toBlob(file))).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
  });

  it('ne lit que de petites tranches (jamais le fichier entier)', async () => {
    const { file } = makeJpeg({ entropyBytes: 2_000_000 });
    const { blob, reads } = spyBlob(file);
    await stripMetadata(blob);
    expect(reads.length).toBeGreaterThan(3);
    expect(Math.max(...reads)).toBeLessThanOrEqual(1024 * 1024); // tranches bornées de 1 Mio max
    expect(reads.reduce((a, b) => a + b, 0)).toBeLessThan(3_000_000);
  });
});

describe('retrait EXIF/GPS — PNG', () => {
  it('eXIf/tEXt/iTXt/zTXt/caBX (C2PA) retirés ; IHDR/sRGB/IDAT/IEND identiques octet pour octet', async () => {
    const { file, expected } = makePng();
    expect(has(file, SERIAL)).toBe(true);
    const r = await stripMetadata(toBlob(file));
    const out = await bytes(r.blob);
    assertClean(out);
    expect(out.equals(expected)).toBe(true);
    expect(r.removed.sort()).toEqual(['caBX', 'eXIf', 'iTXt', 'tEXt', 'tEXt', 'zTXt']);
  });
});

describe('retrait EXIF/GPS — MP4/MOV', () => {
  const payload = Buffer.alloc(100_000);
  for (let i = 0; i < payload.length; i++) payload[i] = (i * 31 + 7) & 255;

  it('udta ©xyz/©mak/©mod, meta (clés Apple), trak/udta, uuid XMP neutralisés ; taille et mdat identiques', async () => {
    const { file, expected } = makeMp4(payload);
    expect(has(file, GPS_TEXT) && has(file, SERIAL)).toBe(true);
    const r = await stripMetadata(toBlob(file));
    const out = await bytes(r.blob);
    assertClean(out);
    expect(out.length).toBe(file.length);
    expect(out.equals(expected)).toBe(true);
    expect(out.subarray(out.length - payload.length).equals(payload)).toBe(true);
    expect(r.kind).toBe('video');
  });

  it('MOV (brand qt) : même traitement, type video/quicktime', async () => {
    const { file, expected } = makeMp4(payload, 'qt  ');
    const r = await stripMetadata(toBlob(file));
    expect(r.mime).toBe('video/quicktime');
    expect((await bytes(r.blob)).equals(expected)).toBe(true);
  });

  it.each(['meta', 'camm', 'gpmd', 'mebx'])('piste de métadonnées (handler %s) : refus clair', async (h) => {
    const { file } = makeMp4(payload, 'isom', h);
    const p = stripMetadata(toBlob(file));
    await expect(p).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
    await expect(p).rejects.toThrow(/données annexes/);
  });

  const fx = (n: string) => readFileSync(join(import.meta.dirname, 'fixtures', n));

  it('vraie vidéo de téléphone (ffmpeg : H.264 + AAC, pistes vide+soun, ©xyz/loci GPS) : acceptée, GPS retiré, échantillons identiques', async () => {
    const file = fx('telephone.mp4');
    expect(has(file, '+48.8584') || has(file, 'SN-CAM')).toBe(true);
    const out = await bytes((await stripMetadata(toBlob(file))).blob);
    expect(out.length).toBe(file.length);
    expect(has(out, '48.8584') || has(out, SERIAL)).toBe(false);
    // Tout octet modifié l'est à l'intérieur d'une boîte devenue `free` (jamais dans mdat).
    const mdat = file.indexOf(Buffer.from('mdat')) - 4;
    const mdatSize = file.readUInt32BE(mdat);
    expect(out.subarray(mdat, mdat + mdatSize).equals(file.subarray(mdat, mdat + mdatSize))).toBe(true);
    // Décodage réel image + son identique (si ffmpeg est présent) : empreintes par trame.
    const ff = spawnSync('ffmpeg', ['-version']);
    if (ff.status === 0) {
      const dir = mkdtempSync(join(tmpdir(), 'cb-mp4-'));
      try {
        writeFileSync(join(dir, 'a.mp4'), file);
        writeFileSync(join(dir, 'b.mp4'), out);
        const md5 = (f: string) => spawnSync('ffmpeg', ['-loglevel', 'error', '-i', join(dir, f), '-map', '0', '-f', 'framemd5', '-'], { encoding: 'utf8' }).stdout.split('\n').filter((l) => !l.startsWith('#')).join('\n');
        const a = md5('a.mp4');
        expect(a.split('\n').length).toBeGreaterThan(10);
        expect(md5('b.mp4')).toBe(a);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('stsd : sous-boîte inconnue d’une description d’échantillon neutralisée (liste blanche), décodage identique', async () => {
    const file = Buffer.from(fx('telephone.mp4'));
    const i = file.indexOf(Buffer.from('pasp'));
    file.write('abcd', i, 'latin1'); // boîte inconnue dans avc1
    const r = await stripMetadata(toBlob(file));
    expect(r.removed).toContain('stsd/avc1/abcd');
    const out = await bytes(r.blob);
    expect(out.toString('latin1', i, i + 4)).toBe('free');
    expect(out.length).toBe(file.length);
    // avcC / btrt / esds conservés
    for (const k of ['avcC', 'btrt', 'esds']) expect(has(out, k)).toBe(true);
  });

  it('piste de sous-titres tx3g portant le GPS (type DJI) : refus clair', async () => {
    const file = fx('soustitres-gps.mp4');
    expect(has(file, GPS_LAT)).toBe(true);
    const p = stripMetadata(toBlob(file));
    await expect(p).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
    await expect(p).rejects.toThrow(/données annexes \(sous-titres, position/);
  });

  it('piste de code temporel (tmcd, MOV) : refus clair', async () => {
    await expect(stripMetadata(toBlob(fx('timecode.mov')))).rejects.toThrow(/données annexes/);
  });

  it('boîte inconnue dans moov : neutralisée (liste blanche)', async () => {
    const { file } = makeMp4(payload);
    // Remplace le type de mvhd par une boîte inconnue « abcd » : elle doit devenir free.
    const i = file.indexOf(Buffer.from('mvhd'));
    const f2 = Buffer.from(file);
    f2.write('abcd', i, 'latin1');
    const r = await stripMetadata(toBlob(f2));
    expect(r.removed).toContain('moov/abcd');
    const out = await bytes(r.blob);
    expect(out.toString('latin1', i, i + 4)).toBe('free');
  });

  it('boîte tronquée : refus typé', async () => {
    const { file } = makeMp4(payload);
    await expect(stripMetadata(toBlob(file.subarray(0, file.length - 10)))).rejects.toBeInstanceOf(MediaError);
  });
});

describe('retrait EXIF/GPS — AVIF/HEIF', () => {
  it('items Exif et XMP écrasés en place ; données image et structure intactes', async () => {
    const { file, expected } = makeAvif();
    expect(has(file, GPS_LAT)).toBe(true);
    const r = await stripMetadata(toBlob(file));
    const out = await bytes(r.blob);
    assertClean(out);
    expect(out.equals(expected)).toBe(true);
    expect(r.removed).toEqual(['item Exif', 'item XMP']);
    expect(r.mime).toBe('image/avif');
  });
});

describe('AVIF : liste blanche des items', () => {
  it('item inconnu (ex. vignette JPEG intégrée) : refus clair', async () => {
    const { file } = makeAvif();
    const f2 = Buffer.from(file);
    const i = f2.indexOf(Buffer.from('mime'));
    f2.write('jpeg', i, 'latin1'); // l'item XMP devient un item « jpeg »
    const err = await stripMetadata(toBlob(f2)).catch((e) => e);
    expect(err.message).toBe("Cette photo AVIF ne peut pas être nettoyée de ses métadonnées sans être modifiée : exportez-la en JPEG ou en AVIF simple puis réessayez. Aucun média n'a été modifié.");
    expect(String(err.cause)).toMatch(/item non autorisé : « jpeg »/); // détail technique en cause seulement
  });
});

describe('formats non gérés : refus clair', () => {
  it.each([
    ['WebP', Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(20)])],
    ['WebM/MKV', Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0])],
    ['HEIC/HEIF', Buffer.from([0, 0, 0, 24, ...Buffer.from('ftypheic'), 0, 0, 0, 0, ...Buffer.from('mif1heic'), 0, 0, 0, 8, ...Buffer.from('meta')])],
    ['inconnu', Buffer.from('bonjour, je ne suis pas une image')],
  ])('%s', async (name, buf) => {
    const p = stripMetadata(toBlob(buf));
    await expect(p).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
    await expect(p).rejects.toThrow(new RegExp(name.replace('/', '\\/')));
  });
});
