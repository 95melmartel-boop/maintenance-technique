import type { LockSettings } from '../lock/logic.ts';
import type { Crop, Edition, MediaType } from '../manifest/schema.ts';

/**
 * Données d'une édition, injectées au build (anonymisées : ni identifiant de couple,
 * ni nom de fichier d'origine, ni référence de release).
 */
export interface EditionMedia {
  /**
   * Chemin relatif dans le build, ex. media/ed-madame-01-1.png. Sert UNIQUEMENT au chargement
   * initial vers IndexedDB (fetch no-store) ; l'affichage passe toujours par IndexedDB.
   */
  src: string;
  type: MediaType;
  /** Image d'attente (vidéos uniquement), sinon null. */
  poster: string | null;
  crop: Crop | null;
  caption: string;
  /** Octets à stocker (média + poster) : estimation avant chargement en IndexedDB. */
  bytes: number;
  /** SHA-256 (hex) du fichier livré : une relivraison au contenu différent est détectée et remplacée. */
  sha256: string;
}

export interface EditionMonth {
  month: number;
  cover: number;
  media: EditionMedia[];
}

export interface EditionData {
  edition: Edition;
  year: number;
  appName: string;
  theme: { background: string; surface: string; text: string; accent: string; holiday: string };
  /** 30 messages d'ouverture de l'édition (validés au build). */
  openingMessages: string[];
  months: EditionMonth[];
  /** Empreinte salée du code (jamais le code) et délai de reverrouillage. */
  lock: LockSettings;
}

declare const __EDITION__: EditionData;
export const EDITION: EditionData = __EDITION__;
