/**
 * Assistant de démarrage : logique pure (aucun accès au DOM), testée seule.
 * Il ne crée aucun mécanisme nouveau : code (Lock.changeCode), phrase (share/crypto) et réglages (jeux/defis) sont ceux de l'app.
 */
import { checkPhrase, normalizePhrase } from '../share/crypto.ts';

export const WIZARD_KEY = 'wizard-done';
export const STEPS = ['code', 'phrase', 'niveau', 'envoi'] as const;
export type WizardStep = (typeof STEPS)[number];

export const STEP_TITLES: Record<WizardStep, string> = {
  code: 'Votre code',
  phrase: 'La phrase secrète du couple',
  niveau: 'Votre niveau de piment et vos options',
  envoi: 'Un premier envoi à l’autre téléphone',
};

/** Options sensibles : TOUTES désactivées au départ. */
export interface SensitiveOptions {
  sansLimite: boolean;
  lieuxAudacieux: boolean;
  defisMedia: boolean;
}
export const DEFAULT_OPTIONS: Readonly<SensitiveOptions> = Object.freeze({ sansLimite: false, lieuxAudacieux: false, defisMedia: false });

/** Phrase secrète : au moins 20 caractères (règle de l'app) et deux saisies identiques. */
export function phraseError(a: string, b: string): string | null {
  return checkPhrase(a) ?? (normalizePhrase(a) !== normalizePhrase(b) ? 'Les deux phrases ne sont pas identiques.' : null);
}

type MetaStore = { getMeta<T>(k: string): Promise<T | undefined | null>; setMeta(k: string, v: unknown): Promise<void> };
/** Premier lancement : l'assistant s'ouvre tant qu'il n'a pas été fermé une fois (terminé ou « plus tard »). */
export async function isFirstRun(store: Pick<MetaStore, 'getMeta'>): Promise<boolean> {
  return (await store.getMeta<boolean>(WIZARD_KEY)) !== true;
}
export const markSeen = (store: Pick<MetaStore, 'setMeta'>): Promise<void> => store.setMeta(WIZARD_KEY, true);

/** Index suivant / précédent, borné. */
export const nextStep = (i: number): number => Math.min(STEPS.length - 1, i + 1);
export const prevStep = (i: number): number => Math.max(0, i - 1);
