/**
 * Dieux guides : content/dieux.json, embarqué à la compilation (aucune requête réseau), validé au build ET au chargement.
 */
import { GAME_IDS, validateDieux, type Dieu, type GameId } from './schema.ts';

export type { Dieu, GameId };

const files = import.meta.glob('../../content/dieux.json', { eager: true, import: 'default' }) as Record<string, { items: Dieu[] }>;
const data = Object.values(files)[0];
const errors = data ? validateDieux(data) : ['content/dieux.json introuvable'];
if (errors.length) throw new Error(`Dieux guides invalides :\n${errors.join('\n')}`);

export const DIEUX: readonly Dieu[] = data.items;

const BY_GAME = new Map<string, Dieu>(DIEUX.flatMap((d) => d.jeux.map((g): [string, Dieu] => [g, d])));
export const dieuOf = (game: GameId): Dieu => BY_GAME.get(game)!;
export { GAME_IDS };

/** Phrase d'ambiance : la suivante dans la liste à chaque appel (rotation, jamais deux fois de suite la même). */
const cursor = new Map<string, number>();
export function phraseOf(d: Dieu): string {
  const n = cursor.get(d.id) ?? Math.floor(Math.random() * d.phrases.length);
  cursor.set(d.id, (n + 1) % d.phrases.length);
  return d.phrases[n % d.phrases.length];
}
