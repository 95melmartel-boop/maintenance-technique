/** Contenus des idées embarqués : content/idees/*.json (compilation, zéro réseau). */
import { validateIdeesAll } from './schema.ts';

const files = import.meta.glob('../../content/idees/*.json', { eager: true, import: 'default' }) as Record<string, { items: Array<Record<string, unknown>> }>;
const RAW = Object.fromEntries(Object.entries(files).map(([p, d]) => [p.replace(/^.*\/([^/]+)\.json$/, '$1'), d]));
const errors = validateIdeesAll(RAW);
if (errors.length) throw new Error(`Contenus des idées invalides :\n${errors.join('\n')}`);

export interface Q36 { id: string; texte: string; serie: 1 | 2 | 3; niveau: 1 | 2 }
export const QUESTIONS_36 = RAW['questions-36'].items as unknown as Q36[];
export const DECORS = RAW['decors-histoire'].items as unknown as Array<{ id: string; texte: string }>;
export const MODELES = RAW['modeles-compte-a-rebours'].items as unknown as Array<{ id: string; titre: string; cases: string[] }>;
