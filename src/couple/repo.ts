/**
 * Dépôt du coin du couple (IndexedDB) + canal chiffré. Le LIEU SECRET d'une surprise reste dans `meta` (local, jamais
 * dans un élément synchronisé) : il ne quitte le téléphone de l'organisateur qu'au moment où il le dévoile.
 */
import type { MediaStore } from '../media/db.ts';
import type { Edition } from '../manifest/schema.ts';
import { registerType, type OpenedShare, type Prepared, type ReceiveDeps } from '../share/channel.ts';
import { encryptPayload, type EncryptOptions } from '../share/crypto.ts';
import { newShareId, packEnvelope, type BaseMeta } from '../share/envelope.ts';
import { BAD_FORMAT, ShareError } from '../share/errors.ts';
import { describeMerge, mergeItems, type MergeStats } from './merge.ts';
import { edit, LIM, revealTime, strip, tombstone, validateItem, type Item, type RdvItem } from './model.ts';

export const SYNC_TYPE = 'couple-sync';
const LOCAL = 'couple-local';
/** Âge au-delà duquel une pierre tombale n'est plus envoyée. */
export const TOMBSTONE_TTL = 180 * 86_400_000;
const MAX_SYNC_BYTES = 4 * 1024 * 1024;

export interface CoupleSecrets {
  /** id de rendez-vous surprise → lieu secret (jamais envoyé avant le dévoilement). */
  places: Record<string, string>;
}

export const changed = (): void => void (typeof document !== 'undefined' && document.dispatchEvent(new Event('cb-couple-changed')));

export class CoupleRepo {
  constructor(
    readonly store: Pick<MediaStore, 'listCouple' | 'putCouple' | 'getMeta' | 'setMeta'>,
    readonly edition: Edition,
    readonly now: () => number = Date.now,
  ) {}

  list(): Promise<Item[]> {
    return this.store.listCouple();
  }
  /** Éléments à afficher : pas de pierre tombale, sauf si un conflit est à trancher. */
  async visible(): Promise<Item[]> {
    return (await this.list()).filter((i) => !i.deleted || i.conflicts.length > 0);
  }
  async save(it: Item): Promise<void> {
    await this.store.putCouple([it]);
    changed();
  }
  async remove(it: Item): Promise<Item> {
    const t = tombstone(it, this.edition, this.now());
    await this.save(t);
    await this.setPlace(it.id, null);
    return t;
  }

  async secrets(): Promise<CoupleSecrets> {
    return (await this.store.getMeta<CoupleSecrets>(LOCAL)) ?? { places: {} };
  }
  async setPlace(id: string, place: string | null): Promise<void> {
    const s = await this.secrets();
    if (place === null || place === '') delete s.places[id];
    else s.places[id] = place.slice(0, LIM.place);
    await this.store.setMeta(LOCAL, s);
  }
  async place(id: string): Promise<string> {
    return (await this.secrets()).places[id] ?? '';
  }

  /** Dévoile le lieu d'une surprise (organisateur, heure atteinte) : le lieu entre dans l'élément, donc dans le prochain fichier. */
  async revealPlace(it: RdvItem): Promise<RdvItem> {
    if (it.d.cat !== 'surprise' || it.d.owner !== this.edition) throw new Error('Seul l’organisateur dévoile le lieu.');
    if (this.now() < revealTime(it.d)) throw new Error('Il n’est pas encore l’heure de dévoiler le lieu.');
    const place = await this.place(it.id);
    const next = edit(it, { ...it.d, place, placeHidden: false }, this.edition, this.now());
    await this.save(next);
    await this.setPlace(it.id, null);
    return next;
  }

  /** Fusionne des éléments reçus (une seule transaction). */
  async applyRemote(remote: Item[]): Promise<MergeStats> {
    const { changed: ch, stats } = mergeItems(await this.list(), remote);
    if (ch.length) await this.store.putCouple(ch);
    changed();
    return stats;
  }

  /** Fichier de synchronisation : tous les éléments (pierres tombales comprises), sans conflits ni lieu secret. */
  async buildSync(base: CryptoKey, opts: EncryptOptions = {}): Promise<Blob> {
    const cutoff = this.now() - TOMBSTONE_TTL;
    // Les pierres tombales de plus de 180 jours ne sont plus envoyées (le partenaire les a reçues depuis longtemps).
    const items = (await this.list()).filter((i) => !(i.deleted && i.conflicts.length === 0 && i.modified < cutoff)).map(strip);
    if (items.length > LIM.items) throw new ShareError('BAD_INPUT', `Il y a trop d’éléments à synchroniser (${items.length}, au plus ${LIM.items}). Supprimez des anciens rendez-vous ou notes, puis recommencez.`);
    const body = new Blob([JSON.stringify({ items })]);
    if (body.size > MAX_SYNC_BYTES) throw new ShareError('BAD_INPUT', 'Le fichier de synchronisation serait trop gros (plus de 4 Mo). Raccourcissez ou supprimez des notes, puis recommencez.');
    const meta: BaseMeta = { v: 1, type: SYNC_TYPE, id: newShareId(), modified: this.now(), from: this.edition };
    return encryptPayload(packEnvelope(meta, body), base, opts);
  }
}

registerType(SYNC_TYPE, async (o: OpenedShare, d: ReceiveDeps): Promise<Prepared> => {
  if (o.body.size > MAX_SYNC_BYTES) throw new ShareError('BAD_FORMAT', BAD_FORMAT);
  let items: Item[];
  try {
    const raw = JSON.parse(await o.body.text()) as { items?: unknown };
    if (!Array.isArray(raw.items) || raw.items.length > LIM.items) throw new Error('items');
    items = raw.items.map((x) => validateItem(x));
  } catch {
    throw new ShareError('BAD_FORMAT', BAD_FORMAT);
  }
  const repo = new CoupleRepo(d.store, d.edition, d.now);
  return {
    type: SYNC_TYPE,
    announce: '',
    confirm: false,
    async commit() {
      return describeMerge(await repo.applyRemote(items));
    },
  };
});
