/**
 * Schéma du manifest.json d'un couple — SOURCE DE VÉRITÉ UNIQUE.
 *
 * Fichier : assets/<couple-id>/manifest.json
 * Les chemins `file` sont relatifs à assets/<couple-id>/<personne>/.
 * Le mois d'un média est donné UNIQUEMENT par sa position dans ce manifeste :
 * aucune logique ne doit déduire un mois d'un nom de fichier.
 * Les ajouts faits par le client dans son app vivent en base, jamais ici.
 */

export const MANIFEST_SCHEMA_VERSION = 1 as const;
export const MIN_MEDIA_PER_MONTH = 1;
export const MAX_MEDIA_PER_MONTH = 3;

export type Person = 'madame' | 'monsieur';
export type Edition = 'madame' | 'monsieur';
export type MediaType = 'photo' | 'video';

/** Autorisation de diffusion d'un visuel de séance. `signed` doit valoir true. */
export interface Release {
  signed: boolean;
  /** Date de signature, AAAA-MM-JJ. */
  date: string;
  /** Référence du document signé. */
  ref: string;
}

/** Recadrage en coordonnées normalisées (0..1) dans l'image source. */
export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SessionMedia {
  /** Chemin relatif à assets/<couple>/<personne>/. */
  file: string;
  type: MediaType;
  /**
   * Image `poster` de la vidéo (chemin relatif comme `file`, extension photo).
   * Obligatoire si type === 'video', interdit si type === 'photo'.
   */
  poster?: string;
  release: Release;
  /** null = pas de recadrage. */
  crop: Crop | null;
  /** Légende (peut être vide). */
  caption: string;
  /**
   * Média montrant les deux personnes, voulu dans LES DEUX éditions (choix explicite du couple).
   * Seul cas exempté du contrôle d'étanchéité. Absent ou false = comportement normal.
   */
  duo?: boolean;
}

export interface MonthEntry {
  /** 1..12 */
  month: number;
  /** Index (base 0) dans `media` du média de couverture. */
  cover: number;
  /** Liste ordonnée de 1 à 3 médias de séance. */
  media: SessionMedia[];
}

export interface PersonMedia {
  /** Exactement 12 entrées, mois 1..12. */
  months: MonthEntry[];
}

export interface CoupleManifest {
  schemaVersion: typeof MANIFEST_SCHEMA_VERSION;
  /** Identifiant technique du couple (= nom du dossier assets/<couple-id>). */
  couple: string;
  madame: PersonMedia;
  monsieur: PersonMedia;
}

/** Une édition embarque les médias de l'AUTRE personne. */
export function sourcePersonFor(edition: Edition): Person {
  return edition === 'madame' ? 'monsieur' : 'madame';
}

/** Alignées sur ce que src/media/strip sait nettoyer ET que Chrome Android affiche (pas de WebP/WebM/HEIC). */
export const PHOTO_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.avif'] as const;
export const VIDEO_EXTENSIONS = ['.mp4', '.mov'] as const;
