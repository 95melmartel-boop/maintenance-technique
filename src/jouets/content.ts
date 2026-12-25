/**
 * Contenus de « Notre boîte à jouets » : content/jouets/*.json, lus à la compilation (aucune requête réseau)
 * et validés au build (scripts/lib/stage.ts) ET au chargement.
 */
import { validateToyCards, validateToys, type Toy, type ToyCard } from './schema.ts';

const cat = import.meta.glob('../../content/jouets/catalogue.json', { eager: true, import: 'default' }) as Record<string, { items: Toy[] }>;
const crt = import.meta.glob('../../content/jouets/cartes.json', { eager: true, import: 'default' }) as Record<string, { items: ToyCard[] }>;
const C = Object.values(cat)[0];
const K = Object.values(crt)[0];
const errors = [...(C ? validateToys(C) : ['content/jouets/catalogue.json introuvable']), ...(K && C ? validateToyCards(K, C.items) : ['content/jouets/cartes.json introuvable'])];
if (errors.length) throw new Error(`Boîte à jouets invalide :\n${errors.join('\n')}`);

export const TOYS: readonly Toy[] = C.items;
export const TOY_CARDS: readonly ToyCard[] = K.items;
export const toyById = (id: string): Toy | undefined => TOYS.find((t) => t.id === id);
