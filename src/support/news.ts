/**
 * Journal « Nouveautés » : content/nouveautes.json, embarqué à la compilation (aucune requête réseau), validé au build.
 * La version de l'app est celle de la première entrée.
 */
import { validateNews, type NewsItem } from './news-schema.ts';

export type { NewsItem };

const files = import.meta.glob('../../content/nouveautes.json', { eager: true, import: 'default' }) as Record<string, { items: NewsItem[] }>;
const data = Object.values(files)[0];
const errors = data ? validateNews(data) : ['content/nouveautes.json introuvable'];
if (errors.length) throw new Error(`Journal des nouveautés invalide :\n${errors.join('\n')}`);

export const NEWS: readonly NewsItem[] = data.items;
export const APP_VERSION: string = NEWS[0].version;

const num = (v: string) => v.split('.').map(Number);
/** Entrées plus récentes que la version déjà vue (« jamais vu » = tout). */
export function unseen(items: readonly NewsItem[], seen: string | null): NewsItem[] {
  if (!seen) return [...items];
  const s = num(seen);
  return items.filter((n) => {
    const a = num(n.version);
    for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (s[i] ?? 0)) return (a[i] ?? 0) > (s[i] ?? 0);
    return false;
  });
}
