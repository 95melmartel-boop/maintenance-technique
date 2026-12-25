/**
 * Libellés des cartes du niveau 4 (« Sans limite », lieux audacieux, jouets de niveau 4), pour pouvoir CORRIGER un vote dans
 * « Ce que l'app a retenu ». Jamais mêlés au catalogue général : l'écran ne les montre que si « Sans limite » est actif des deux côtés.
 */
import { RAW } from '../jeux/content.ts';
import { TOY_CARDS } from '../jouets/content.ts';
import { keyOf } from './engine.ts';

let cache: Map<string, string> | null = null;
export function slLabels(): Map<string, string> {
  if (cache) return cache;
  const m = new Map<string, string>();
  for (const name of ['qoa-sans-limite', 'qoa-lieux-audacieux']) {
    for (const c of (RAW[name]?.items ?? []) as Array<{ id: string; texte: string }>) m.set(keyOf('carte', c.id), c.texte);
  }
  for (const c of TOY_CARDS) if (c.niveau === 4) m.set(keyOf('carte', c.id), c.texte);
  cache = m;
  return m;
}
