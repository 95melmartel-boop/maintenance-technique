/** État des idées (IndexedDB, clé `meta`) + canal chiffré (type « idees-sync »). Zéro réseau. */
import type { MediaStore } from '../media/db.ts';
import type { Edition } from '../manifest/schema.ts';
import { registerType, type OpenedShare, type Prepared, type ReceiveDeps } from '../share/channel.ts';
import { encryptPayload, type EncryptOptions } from '../share/crypto.ts';
import { newShareId, packEnvelope, type BaseMeta } from '../share/envelope.ts';
import { BAD_FORMAT, ShareError } from '../share/errors.ts';
import { mergeItems, sanitizeIdees, validateItem, MAX_ITEMS, type IdeesState, type Item } from './model.ts';

export const IDEES_TYPE = 'idees-sync';
const KEY = 'idees-state';
const MAX_BYTES = 2 * 1024 * 1024;
type Store = Pick<MediaStore, 'getMeta' | 'setMeta'>;

export const loadIdees = async (store: Store): Promise<IdeesState> => sanitizeIdees(await store.getMeta<unknown>(KEY));
export const saveIdees = (store: Store, st: IdeesState): Promise<void> => store.setMeta(KEY, st);
export const ideesChanged = (): void => void (typeof document !== 'undefined' && document.dispatchEvent(new Event('cb-idees-changed')));

/** Fichier chiffré : tous les éléments communs (jamais l'état local : tapotements joués, histoire à un téléphone…). */
export function buildIdeesFile(st: IdeesState, edition: Edition, base: CryptoKey, now: number, opts: EncryptOptions = {}): Promise<Blob> {
  const items = Object.values(st.items);
  if (items.length > MAX_ITEMS) throw new ShareError('BAD_INPUT', 'Il y a trop d’éléments à envoyer. Supprimez-en quelques-uns, puis recommencez.');
  const body = new Blob([JSON.stringify({ items })]);
  if (body.size > MAX_BYTES) throw new ShareError('BAD_INPUT', 'Le fichier serait trop gros (plus de 2 Mo). Supprimez des éléments, puis recommencez.');
  const meta: BaseMeta = { v: 1, type: IDEES_TYPE, id: newShareId(), modified: now, from: edition };
  return encryptPayload(packEnvelope(meta, body), base, opts);
}

registerType(IDEES_TYPE, async (o: OpenedShare, d: ReceiveDeps): Promise<Prepared> => {
  if (o.body.size > MAX_BYTES) throw new ShareError('BAD_FORMAT', BAD_FORMAT);
  let items: Item[];
  try {
    const raw = JSON.parse(await o.body.text()) as { items?: unknown };
    if (!Array.isArray(raw.items) || raw.items.length > MAX_ITEMS) throw new Error('items');
    items = raw.items.map((x) => validateItem(x));
  } catch {
    throw new ShareError('BAD_FORMAT', BAD_FORMAT);
  }
  return {
    type: IDEES_TYPE,
    announce: '',
    confirm: false,
    async commit() {
      const st = await loadIdees(d.store);
      const n = mergeItems(st, items);
      await saveIdees(d.store, st);
      ideesChanged();
      return n === 0 ? 'Déjà à jour : rien de nouveau.' : `Idées mises à jour : ${n} élément${n > 1 ? 's' : ''}.`;
    },
  };
});
