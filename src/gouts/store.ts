/** Goûts du couple (IndexedDB, clé `meta` locale) + canal chiffré (type « gouts-sync »). Tout reste sur le téléphone, zéro réseau. */
import type { MediaStore } from '../media/db.ts';
import type { Edition } from '../manifest/schema.ts';
import { registerType, type OpenedShare, type Prepared, type ReceiveDeps } from '../share/channel.ts';
import { encryptPayload, type EncryptOptions } from '../share/crypto.ts';
import { newShareId, packEnvelope, type BaseMeta } from '../share/envelope.ts';
import { BAD_FORMAT, ShareError } from '../share/errors.ts';
import { applyBody, buildBody, parseBody, sanitizeGouts, type GoutsState, type SyncBody } from './engine.ts';

export const GOUTS_TYPE = 'gouts-sync';
export const KEY = 'gouts-state';
const MAX_BYTES = 1024 * 1024;
type Store = Pick<MediaStore, 'getMeta' | 'setMeta'>;

export const loadGouts = async (store: Store): Promise<GoutsState> => sanitizeGouts(await store.getMeta<unknown>(KEY));
export const saveGouts = (store: Store, st: GoutsState): Promise<void> => store.setMeta(KEY, st);
export const goutsChanged = (): void => void (typeof document !== 'undefined' && document.dispatchEvent(new Event('cb-gouts-changed')));

/** Fichier chiffré : mes votes (clés et valeurs seulement, jamais le texte des cartes) et mes étiquettes mises de côté. */
export function buildGoutsFile(st: GoutsState, edition: Edition, base: CryptoKey, now: number, opts: EncryptOptions = {}): Promise<Blob> {
  const body: SyncBody = buildBody(st);
  const meta: BaseMeta = { v: 1, type: GOUTS_TYPE, id: newShareId(), modified: now, from: edition };
  return encryptPayload(packEnvelope(meta, new Blob([JSON.stringify(body)])), base, opts);
}

registerType(GOUTS_TYPE, async (o: OpenedShare, d: ReceiveDeps): Promise<Prepared> => {
  if (o.body.size > MAX_BYTES) throw new ShareError('BAD_FORMAT', BAD_FORMAT);
  let body: SyncBody;
  try {
    body = parseBody(JSON.parse(await o.body.text()));
  } catch {
    throw new ShareError('BAD_FORMAT', BAD_FORMAT);
  }
  const at = Number(o.meta.modified) || 0;
  return {
    type: GOUTS_TYPE,
    announce: '',
    confirm: false,
    async commit() {
      const st = await loadGouts(d.store);
      const n = applyBody(st, body, at);
      await saveGouts(d.store, st);
      goutsChanged();
      return n === 0 ? 'Goûts déjà à jour : rien de nouveau.' : 'Goûts de l’autre reçus : les tirages en tiennent compte (vous ne voyez que le résultat).';
    },
  };
});
