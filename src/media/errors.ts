/** Erreurs typées de la couche médias. `code` est stable (utilisable par l'UI et les tests). */
export type MediaErrorCode =
  | 'MONTH_FULL'
  | 'QUOTA'
  | 'BUDGET'
  | 'UNSUPPORTED_FORMAT'
  | 'MALFORMED'
  | 'NOT_FOUND'
  | 'STORAGE';

export class MediaError extends Error {
  constructor(
    readonly code: MediaErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'MediaError';
  }
}

/** Le mois contient déjà le maximum de médias (3). Rien n'a été écrit. */
export class MonthFullError extends MediaError {
  constructor(
    readonly month: number,
    readonly max: number,
  ) {
    super('MONTH_FULL', `Ce mois contient déjà ${max} médias (maximum ${max}).`);
    this.name = 'MonthFullError';
  }
}

/** Le stockage du navigateur ne peut pas accueillir le fichier. Rien n'a été écrit. */
export class QuotaError extends MediaError {
  constructor(message: string, options?: { cause?: unknown }) {
    super('QUOTA', message, options);
    this.name = 'QuotaError';
  }
}

/** Le budget de l'app (20 Go) serait dépassé. Rien n'a été écrit. */
export class BudgetError extends MediaError {
  constructor(message: string) {
    super('BUDGET', message);
    this.name = 'BudgetError';
  }
}

/** Format non géré proprement pour le retrait des métadonnées : import refusé. */
export class UnsupportedFormatError extends MediaError {
  constructor(message: string, options?: { cause?: unknown }) {
    super('UNSUPPORTED_FORMAT', message, options);
    this.name = 'UnsupportedFormatError';
  }
}

/** Structure de fichier incohérente (tronqué, tailles impossibles) : import refusé. */
export class MalformedFileError extends MediaError {
  constructor(message: string) {
    super('MALFORMED', message);
    this.name = 'MalformedFileError';
  }
}
