export type MediaFormat = 'jpeg' | 'png' | 'avif' | 'mp4' | 'mov';
export type MediaKind = 'photo' | 'video';

export interface StripOutput {
  blob: Blob;
  /** Métadonnées retirées / neutralisées (pour information et tests). */
  removed: string[];
  notes: string[];
}

export interface StripResult extends StripOutput {
  format: MediaFormat;
  kind: MediaKind;
  mime: string;
}
