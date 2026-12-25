/** Erreurs du canal de partage. Les messages sont destinés au client (français simple). */
export type ShareErrorCode = 'NO_KEY' | 'UNREADABLE' | 'BAD_FORMAT' | 'OWN_FILE' | 'UNSUPPORTED_TYPE' | 'ALREADY' | 'BAD_INPUT';

export class ShareError extends Error {
  constructor(
    readonly code: ShareErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'ShareError';
  }
}

export const NOTHING_ADDED = "Rien n'a été ajouté.";

/** Une mauvaise phrase et un fichier abîmé sont indiscernables (AES-GCM) : un seul message honnête pour les deux. */
export const UNREADABLE = `Ce fichier ne peut pas être ouvert : la phrase secrète n'est pas la même que celle de l'expéditeur, ou le fichier est abîmé ou incomplet. ${NOTHING_ADDED}`;
export const BAD_FORMAT = `Ce fichier n'est pas un partage de cette app (ou il vient d'une version plus récente). ${NOTHING_ADDED}`;
