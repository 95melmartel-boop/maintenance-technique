/**
 * Contenus des jeux embarqués dans l'app : content/jeux/*.json, lus à la compilation (aucune requête réseau).
 * Les fichiers sont validés par le build (scripts/lib/stage.ts) : un fichier invalide ou en doublon fait échouer le build.
 */
import { validateAll, type Card, type Deck } from './schema.ts';

const files = import.meta.glob('../../content/jeux/*.json', { eager: true, import: 'default' }) as Record<string, Deck>;

export const RAW: Record<string, Deck> = Object.fromEntries(Object.entries(files).map(([p, d]) => [p.replace(/^.*\/([^/]+)\.json$/, '$1'), d]));

const errors = validateAll(RAW);
if (errors.length) throw new Error(`Contenus des jeux invalides :\n${errors.join('\n')}`);

export const deck = <T extends Card = Card>(name: string): T[] => (RAW[name]?.items ?? []) as T[];

export interface AmbCard extends Card { ambiance: 'romantique' | 'love' | 'coquine' | 'hot'; type?: 'question' | 'action' }
export const qoaCards = (): AmbCard[] => [...deck<AmbCard>('qoa-romantique-love'), ...deck<AmbCard>('qoa-coquine-hot')];
