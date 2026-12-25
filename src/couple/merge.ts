/**
 * Fusion de deux jeux d'éléments (sans réseau, sans horloge partagée) :
 *  - même révision, ou révision déjà connue comme ancêtre → rien à faire (un fichier rejoué ne change rien) ;
 *  - la version reçue descend de la nôtre → on la prend (modification ou suppression propagée) ;
 *  - sinon les deux ont modifié depuis le dernier point commun : « le plus récent gagne » s'affiche, et l'AUTRE version
 *    est conservée dans `conflicts`, visible, jusqu'à ce que quelqu'un choisisse. Rien n'est jamais perdu en silence.
 */
import { MAX_HIST, strip, type Item } from './model.ts';

export interface MergeStats {
  added: number;
  updated: number;
  removed: number;
  conflicts: number;
  unchanged: number;
}

const sameContent = (a: Item, b: Item): boolean => a.deleted === b.deleted && JSON.stringify(a.d) === JSON.stringify(b.d);
const newer = (a: Item, b: Item): boolean => a.modified > b.modified || (a.modified === b.modified && a.rev > b.rev);
const union = (...l: string[][]): string[] => [...new Set(l.flat())].slice(-MAX_HIST);

type Outcome = { item: Item; kind: 'added' | 'updated' | 'removed' | 'conflict' | 'unchanged' };

export function mergeOne(l: Item | undefined, remote: Item): Outcome {
  const r = strip(remote);
  if (!l) return { item: r, kind: 'added' };
  if (l.rev === r.rev || l.hist.includes(r.rev) || l.conflicts.some((c) => c.rev === r.rev || c.hist.includes(r.rev))) return { item: l, kind: 'unchanged' };
  if (r.hist.includes(l.rev)) {
    // la version reçue descend de la nôtre : elle remplace ; un conflit en attente reste ouvert s'il n'est pas dépassé
    const keep = l.conflicts.filter((c) => c.rev !== r.rev && !r.hist.includes(c.rev));
    return { item: { ...r, conflicts: keep } as Item, kind: r.deleted ? 'removed' : 'updated' };
  }
  // divergence : deux modifications depuis le dernier point commun
  const win = newer(r, l) ? r : l;
  const lose = win === r ? strip(l) : r;
  if (sameContent(win, lose)) {
    // même résultat des deux côtés : rien à trancher ; on retient qu'on descend des deux
    return { item: { ...win, hist: union(win.hist, lose.hist, [lose.rev]), conflicts: l.conflicts } as Item, kind: 'unchanged' };
  }
  const known = [...l.conflicts, lose].filter((c, i, a) => a.findIndex((x) => x.rev === c.rev) === i && c.rev !== win.rev && !win.hist.includes(c.rev));
  return { item: { ...(win === l ? l : r), conflicts: known } as Item, kind: 'conflict' };
}

export function mergeItems(local: Item[], remote: Item[]): { changed: Item[]; stats: MergeStats } {
  const map = new Map(local.map((i) => [i.id, i]));
  const touched = new Set<string>();
  const stats: MergeStats = { added: 0, updated: 0, removed: 0, conflicts: 0, unchanged: 0 };
  for (const r of remote) {
    const before = map.get(r.id);
    const o = mergeOne(before, r);
    if (o.kind === 'unchanged') {
      if (o.item !== before) {
        // même contenu mais ascendance enrichie : on l'écrit, sans l'annoncer comme un changement
        map.set(r.id, o.item);
        touched.add(r.id);
      }
      stats.unchanged++;
      continue;
    }
    map.set(r.id, o.item);
    touched.add(r.id);
    if (o.kind === 'added') {
      if (o.item.deleted) stats.unchanged++; // pierre tombale d'un élément inconnu : conservée, rien à annoncer
      else stats.added++;
    } else if (o.kind === 'updated') stats.updated++;
    else if (o.kind === 'removed') stats.removed++;
    else stats.conflicts++;
  }
  return { changed: [...touched].map((id) => map.get(id)!), stats };
}

export function describeMerge(s: MergeStats): string {
  const p: string[] = [];
  if (s.added) p.push(`${s.added} ajouté${s.added > 1 ? 's' : ''}`);
  if (s.updated) p.push(`${s.updated} modifié${s.updated > 1 ? 's' : ''}`);
  if (s.removed) p.push(`${s.removed} supprimé${s.removed > 1 ? 's' : ''}`);
  if (s.conflicts) p.push(`${s.conflicts} conflit${s.conflicts > 1 ? 's' : ''} à trancher (les deux versions sont conservées)`);
  return p.length ? `Synchronisé : ${p.join(', ')}.` : 'Déjà à jour : rien de nouveau dans ce fichier.';
}
