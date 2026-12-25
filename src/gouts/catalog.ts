/** Catalogue des éléments votables : cartes des jeux (content/jeux) et défis (content/defis, par thème). Lecture seule, local. */
import { RAW } from '../jeux/content.ts';
import { PAIRS } from '../defis/content.ts';
import { TOY_CARDS } from '../jouets/content.ts';
import { keyOf } from './engine.ts';

export interface Item {
  key: string;
  label: string;
  tags: string[];
}
let cache: Map<string, Item> | null = null;
/** Libellé lisible d'une carte quel que soit son paquet (texte, titre ou texte de la 1re ligne). */
const labelOf = (c: Record<string, unknown>): string => String(c.texte ?? c.titre ?? c.id ?? '');
export function catalog(): Map<string, Item> {
  if (cache) return cache;
  const m = new Map<string, Item>();
  // Le niveau 4 « Sans limite » n'est jamais voté ni listé dans « ce que l'app a retenu ».
  for (const [name, d] of Object.entries(RAW)) {
    if (name === 'qoa-sans-limite' || name === 'qoa-lieux-audacieux') continue;
    for (const c of d.items as Array<Record<string, unknown>>) {
      if (typeof c.id !== 'string') continue;
      m.set(keyOf('carte', c.id), { key: keyOf('carte', c.id), label: labelOf(c), tags: Array.isArray(c.tags) ? (c.tags as string[]) : [] });
    }
  }
  // Boîte à jouets : les cartes de niveau 3 se votent comme les autres ; celles du niveau 4 restent hors catalogue (voir catalog-sl.ts).
  for (const c of TOY_CARDS) if (c.niveau < 4) m.set(keyOf('carte', c.id), { key: keyOf('carte', c.id), label: c.texte, tags: c.tags });
  for (const p of PAIRS) m.set(defiKey(p.theme), { key: defiKey(p.theme), label: `Défi « ${p.theme} »`, tags: p.tags });
  cache = m;
  return m;
}
/** Un défi se vote par son THÈME : c'est la seule chose que les deux voient avant la révélation (jamais l'identifiant de la paire). */
export const defiKey = (theme: string): string => keyOf('defi', theme.slice(0, 80));
