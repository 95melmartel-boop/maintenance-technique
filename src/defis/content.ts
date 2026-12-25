/** Contenus des défis complices embarqués : content/defis/*.json, lus à la compilation (aucune requête réseau). */
import { validateDefisAll, type Pair } from './schema.ts';

const files = import.meta.glob('../../content/defis/*.json', { eager: true, import: 'default' }) as Record<string, { items: Pair[] }>;
const RAW: Record<string, unknown> = Object.fromEntries(Object.entries(files).map(([p, d]) => [p.replace(/^.*\/([^/]+)\.json$/, '$1'), d]));
const errors = validateDefisAll(RAW);
if (errors.length) throw new Error(`Contenus des défis invalides :\n${errors.join('\n')}`);

/** Toutes les paires (défis complices + défis photo/vidéo), ordre des fichiers. */
export const PAIRS: Pair[] = Object.values(files).flatMap((d) => d.items);
