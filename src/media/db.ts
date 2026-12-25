/**
 * Base IndexedDB des médias. Les médias sont stockés en Blob (jamais en base64, jamais en localStorage).
 *
 * Garanties :
 * - Chaque opération = UNE transaction IndexedDB. Toute erreur (quota, abandon, exception) annule la
 *   transaction entière : la base n'est jamais dans un état intermédiaire et aucun média existant
 *   n'est perdu (un remplacement n'efface l'ancien que si le nouveau est écrit dans la même transaction).
 * - Plafond : 3 médias par mois. Un 4e ajout est refusé par la couche de données (MonthFullError).
 *   L'interface l'évite en amont : à 3/3, « Ajouter » devient « Remplacer » (src/ui/importer.ts).
 */
import type { Crop } from '../manifest/schema.ts';
import { MediaError, MonthFullError, QuotaError } from './errors.ts';
import type { Edition } from '../manifest/schema.ts';
import { nextDue, type InboxMessage, type OutboxMessage } from '../share/messages.ts';
import type { MediaKind } from './strip/types.ts';
import type { Item as CoupleItem } from '../couple/model.ts';

/** Magasins portant des Blob : TOUS comptés par usage(). Tout nouveau magasin doit être classé ici (test). */
export const BLOB_STORES = ['media', 'album', 'blur', 'defimedia'] as const;
export const PLAIN_STORES = ['meta', 'inbox', 'outbox', 'couple'] as const;

export const DB_NAME = 'calendrier-boudoir';
export const DB_VERSION: number = 5;
export const MAX_PER_MONTH = 3;

export type Origin = 'seance' | 'client' | 'album';

export interface MediaRecord {
  id: string;
  /** 1..12 */
  month: number;
  /** Position dans le mois (0..2), contiguë. */
  order: number;
  /** Exactement un média de couverture par mois non vide. */
  cover: boolean;
  origin: Origin;
  kind: MediaKind;
  mime: string;
  /** Octets du média (+ poster) : sert au calcul d'espace. */
  size: number;
  blob: Blob;
  poster: Blob | null;
  caption: string;
  crop: Crop | null;
  addedAt: number;
  /** Médias de séance : empreinte SHA-256 du fichier livré par le build (détecte une relivraison). */
  sourceSha?: string;
}

/** Média reçu par le canal de partage (espace distinct du calendrier). */
export interface AlbumRecord {
  id: string;
  origin: 'album';
  /** Édition de l'expéditeur. */
  from: Edition;
  kind: MediaKind;
  mime: string;
  /** Octets du média (+ poster). */
  size: number;
  blob: Blob;
  poster: Blob | null;
  modified: number;
  receivedAt: number;
}

/** Photo/vidéo d'un défi : `blob` est le fichier d'album CHIFFRÉ (métadonnées retirées avant chiffrement), illisible sans la phrase du couple. */
export interface DefiMediaRecord {
  id: string;
  /** Défi (entrée) auquel il appartient. */
  entryId: string;
  kind: MediaKind;
  size: number;
  blob: Blob;
  createdAt: number;
}

export interface NewMedia {
  id?: string;
  origin: Origin;
  kind: MediaKind;
  mime: string;
  blob: Blob;
  poster?: Blob | null;
  caption?: string;
  crop?: Crop | null;
}

export interface StoreOptions {
  name?: string;
  /** Fabrique IndexedDB (fake-indexeddb en test). */
  factory?: IDBFactory;
  /** Test uniquement : appelé dans la transaction, juste avant validation (pour simuler une panne). */
  faultBeforeCommit?: (op: string) => void;
}

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });

/** Formule unique de fin pour une écriture annulée. */
export const CANCELLED = "Import annulé : aucun média n'a été modifié.";

function mapError(e: unknown): Error {
  if (e instanceof MediaError) return e;
  const name = (e as { name?: string } | null)?.name;
  if (name === 'QuotaExceededError') {
    return new QuotaError(`Espace de stockage insuffisant sur le téléphone. ${CANCELLED}`, { cause: e });
  }
  // Détail technique conservé dans `cause` (pour le débogage), jamais montré au client.
  return new MediaError('STORAGE', `L'enregistrement sur le téléphone a échoué. ${CANCELLED}`, { cause: e });
}

const newId = () =>
  `c-${Date.now().toString(36)}-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('')}`;

export class MediaStore {
  private constructor(
    private readonly db: IDBDatabase,
    private readonly opts: StoreOptions,
  ) {}

  static open(opts: StoreOptions = {}): Promise<MediaStore> {
    const factory = opts.factory ?? indexedDB;
    const r = factory.open(opts.name ?? DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('media')) {
        const s = db.createObjectStore('media', { keyPath: 'id' });
        s.createIndex('month', 'month');
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      // v2 : fond flouté dérivé (un par mois, clé = mois de la couverture source). Jetable, recalculable.
      if (!db.objectStoreNames.contains('blur')) db.createObjectStore('blur', { keyPath: 'month' });
      // v3 : canal de partage — album reçu (Blob), messages reçus (carnet) et messages programmés (expéditeur).
      if (!db.objectStoreNames.contains('album')) db.createObjectStore('album', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('inbox')) db.createObjectStore('inbox', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'id' });
      // v4 : coin du couple — rendez-vous et notes (pierres tombales comprises). Aucun magasin existant n'est touché.
      if (!db.objectStoreNames.contains('couple')) db.createObjectStore('couple', { keyPath: 'id' });
      // v5 : défis complices — photos/vidéos capturées dans l'app (fichiers DÉJÀ chiffrés par la phrase du couple). Aucun magasin existant n'est touché.
      if (!db.objectStoreNames.contains('defimedia')) db.createObjectStore('defimedia', { keyPath: 'id' });
    };
    return req(r).then((db) => new MediaStore(db, opts));
  }

  close(): void {
    this.db.close();
  }

  /** Exécute `fn` dans une transaction ; résout après `complete`, rejette (et annule tout) sinon. */
  private tx<T>(stores: string[], mode: IDBTransactionMode, op: string, fn: (t: IDBTransaction) => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let t: IDBTransaction;
      try {
        t = this.db.transaction(stores, mode);
      } catch (e) {
        reject(mapError(e));
        return;
      }
      let result: T;
      let failure: unknown = null;
      t.oncomplete = () => resolve(result);
      t.onabort = () => reject(mapError(failure ?? t.error));
      t.onerror = (ev) => {
        failure ??= t.error ?? (ev.target as IDBRequest | null)?.error;
      };
      fn(t)
        .then((r) => {
          result = r;
          if (mode === 'readwrite') this.opts.faultBeforeCommit?.(op);
        })
        .catch((e) => {
          failure = e;
          try {
            t.abort();
          } catch {
            /* déjà terminée */
          }
        });
    });
  }

  private monthRecords(t: IDBTransaction, month: number): Promise<MediaRecord[]> {
    return req(t.objectStore('media').index('month').getAll(month) as IDBRequest<MediaRecord[]>).then((l) =>
      l.sort((a, b) => a.order - b.order),
    );
  }

  /** Médias d'un mois, dans l'ordre. */
  listMonth(month: number): Promise<MediaRecord[]> {
    return this.tx(['media'], 'readonly', 'list', (t) => this.monthRecords(t, month));
  }

  listAll(): Promise<MediaRecord[]> {
    return this.tx(['media'], 'readonly', 'listAll', (t) =>
      req(t.objectStore('media').getAll() as IDBRequest<MediaRecord[]>).then((l) => l.sort((a, b) => a.month - b.month || a.order - b.order)),
    );
  }

  get(id: string): Promise<MediaRecord | undefined> {
    return this.tx(['media'], 'readonly', 'get', (t) => req(t.objectStore('media').get(id) as IDBRequest<MediaRecord | undefined>));
  }

  /** Nombre de médias par mois (index 0 = janvier), sans lire les Blob : sert au rapport de problème anonyme. */
  monthCounts(): Promise<number[]> {
    return this.tx(['media'], 'readonly', 'monthCounts', async (t) => {
      const out = new Array<number>(12).fill(0);
      await new Promise<void>((res, rej) => {
        const c = t.objectStore('media').index('month').openKeyCursor();
        c.onsuccess = () => {
          const cur = c.result;
          if (!cur) return res();
          const m = Number(cur.key);
          if (Number.isInteger(m) && m >= 1 && m <= 12) out[m - 1]++;
          cur.continue();
        };
        c.onerror = () => rej(c.error);
      });
      return out;
    });
  }

  /** Octets occupés par l'app : TOUS les magasins portant des Blob (calendrier, album reçu, fonds floutés dérivés). */
  usage(): Promise<number> {
    return this.tx([...BLOB_STORES, 'meta'], 'readonly', 'usage', async (t) => {
      let n = 0;
      // Partage reçu en attente de la phrase secrète (Blob chiffré jusqu'à 450 Mo, rangé dans meta).
      const pending = await req(t.objectStore('meta').get('pending-share') as IDBRequest<unknown>);
      if (pending instanceof Blob) n += pending.size;
      for (const name of BLOB_STORES) {
        const all = (await req(t.objectStore(name).getAll())) as Array<{ size?: number; blob: Blob }>;
        n += all.reduce((s, r) => s + (name === 'blur' ? r.blob.size : (r.size ?? r.blob.size)), 0);
      }
      return n;
    });
  }

  /** Noms des magasins de la base (test : chacun doit être classé dans BLOB_STORES / PLAIN_STORES). */
  storeNames(): string[] {
    return Array.from(this.db.objectStoreNames);
  }

  // --- Album reçu ---
  listAlbum(): Promise<AlbumRecord[]> {
    return this.tx(['album'], 'readonly', 'listAlbum', (t) =>
      req(t.objectStore('album').getAll() as IDBRequest<AlbumRecord[]>).then((l) => l.sort((a, b) => b.receivedAt - a.receivedAt)),
    );
  }

  getAlbum(id: string): Promise<AlbumRecord | undefined> {
    return this.tx(['album'], 'readonly', 'getAlbum', (t) => req(t.objectStore('album').get(id) as IDBRequest<AlbumRecord | undefined>));
  }

  /** Écrit (ou remplace, même identifiant) un média reçu : une transaction, tout ou rien. */
  putAlbum(rec: AlbumRecord): Promise<void> {
    return this.tx(['album'], 'readwrite', 'putAlbum', async (t) => {
      await req(t.objectStore('album').put(rec));
    });
  }

  removeAlbum(id: string): Promise<void> {
    return this.tx(['album'], 'readwrite', 'removeAlbum', async (t) => {
      await req(t.objectStore('album').delete(id));
    });
  }

  // --- Messages reçus (carnet) ---
  listInbox(): Promise<InboxMessage[]> {
    return this.tx(['inbox'], 'readonly', 'listInbox', (t) => req(t.objectStore('inbox').getAll() as IDBRequest<InboxMessage[]>));
  }

  /**
   * Enregistre un message reçu. Même identifiant déjà reçu : ignoré, sauf version plus récente d'un message
   * encore non affiché (remplacé). Un message déjà affiché n'est jamais ré-affiché.
   */
  putInbox(m: InboxMessage): Promise<'added' | 'updated' | 'ignored'> {
    return this.tx(['inbox'], 'readwrite', 'putInbox', async (t) => {
      const s = t.objectStore('inbox');
      const cur = (await req(s.get(m.id))) as InboxMessage | undefined;
      if (cur && (cur.state === 'shown' || cur.modified >= m.modified)) return 'ignored';
      await req(s.put(m));
      return cur ? 'updated' : 'added';
    });
  }

  /**
   * Message personnel à afficher à cette ouverture : le plus ancien dont la date est atteinte. Il est marqué
   * « affiché » dans la même transaction (affiché une seule fois, puis relisible dans le carnet).
   */
  claimNextMessage(now: number): Promise<InboxMessage | undefined> {
    return this.tx(['inbox'], 'readwrite', 'claimNext', async (t) => {
      const s = t.objectStore('inbox');
      const due = nextDue((await req(s.getAll())) as InboxMessage[], now);
      if (!due) return undefined;
      const shown: InboxMessage = { ...due, state: 'shown', shownAt: now };
      await req(s.put(shown));
      return shown;
    });
  }

  // --- Messages programmés (expéditeur) ---
  listOutbox(): Promise<OutboxMessage[]> {
    return this.tx(['outbox'], 'readonly', 'listOutbox', (t) =>
      req(t.objectStore('outbox').getAll() as IDBRequest<OutboxMessage[]>).then((l) => l.sort((a, b) => a.modified - b.modified)),
    );
  }

  putOutbox(m: OutboxMessage): Promise<void> {
    return this.tx(['outbox'], 'readwrite', 'putOutbox', async (t) => {
      await req(t.objectStore('outbox').put(m));
    });
  }

  /** Annule un message programmé NON ENVOYÉ. Déjà envoyé : refusé (l'annulation n'est pas garantie). */
  cancelOutbox(id: string): Promise<'cancelled' | 'sent' | 'missing'> {
    return this.tx(['outbox'], 'readwrite', 'cancelOutbox', async (t) => {
      const s = t.objectStore('outbox');
      const cur = (await req(s.get(id))) as OutboxMessage | undefined;
      if (!cur) return 'missing';
      if (cur.state === 'sent') return 'sent';
      await req(s.delete(id));
      return 'cancelled';
    });
  }

  /** Marque un message programmé comme envoyé (le fichier a été produit et remis au partage). */
  markSent(id: string, at: number): Promise<void> {
    return this.tx(['outbox'], 'readwrite', 'markSent', async (t) => {
      const s = t.objectStore('outbox');
      const cur = (await req(s.get(id))) as OutboxMessage | undefined;
      if (cur) await req(s.put({ ...cur, state: 'sent', sentAt: at }));
    });
  }

  /** Ajoute un média en fin de mois. Refuse un 4e média (MonthFullError) sans rien écrire. */
  add(month: number, m: NewMedia): Promise<MediaRecord> {
    checkMonth(month);
    return this.tx(['media', 'blur'], 'readwrite', 'add', async (t) => {
      const existing = await this.monthRecords(t, month);
      if (existing.length >= MAX_PER_MONTH) throw new MonthFullError(month, MAX_PER_MONTH);
      const rec = toRecord(month, m, existing.length, existing.length === 0);
      await req(t.objectStore('media').add(rec));
      if (existing.length === 0) await dropBlur(t, month); // nouvelle couverture ; sinon la couverture ne change pas
      return rec;
    });
  }

  /** Remplace un média (même mois, même position, même statut de couverture) — atomique. */
  replace(id: string, m: NewMedia): Promise<MediaRecord> {
    return this.tx(['media', 'meta', 'blur'], 'readwrite', 'replace', async (t) => {
      const s = t.objectStore('media');
      const old = (await req(s.get(id))) as MediaRecord | undefined;
      if (!old) throw new MediaError('NOT_FOUND', 'Média introuvable.');
      const rec = toRecord(old.month, m, old.order, old.cover);
      await req(s.add(rec));
      await req(s.delete(id));
      await dropBlur(t, old.month);
      if (old.origin === 'seance') await dismiss(t, id);
      return rec;
    });
  }

  /** Retire un média ; renumérote ; la couverture passe au premier si besoin. */
  remove(id: string): Promise<void> {
    return this.tx(['media', 'meta', 'blur'], 'readwrite', 'remove', async (t) => {
      const s = t.objectStore('media');
      const old = (await req(s.get(id))) as MediaRecord | undefined;
      if (!old) throw new MediaError('NOT_FOUND', 'Média introuvable.');
      await req(s.delete(id));
      await dropBlur(t, old.month);
      if (old.origin === 'seance') await dismiss(t, id);
      const rest = (await this.monthRecords(t, old.month)).filter((r) => r.id !== id);
      const hasCover = rest.some((r) => r.cover);
      for (const [i, r] of rest.entries()) {
        const cover = hasCover ? r.cover : i === 0;
        if (r.order !== i || r.cover !== cover) await req(s.put({ ...r, order: i, cover }));
      }
    });
  }

  /** Désigne la couverture du mois. */
  setCover(id: string): Promise<void> {
    return this.tx(['media', 'blur'], 'readwrite', 'setCover', async (t) => {
      const s = t.objectStore('media');
      const target = (await req(s.get(id))) as MediaRecord | undefined;
      if (!target) throw new MediaError('NOT_FOUND', 'Média introuvable.');
      await dropBlur(t, target.month);
      for (const r of await this.monthRecords(t, target.month)) {
        if (r.cover !== (r.id === id)) await req(s.put({ ...r, cover: r.id === id }));
      }
    });
  }

  /**
   * Déplace un média d'une position (delta = −1 : vers la gauche, +1 : vers la droite) en l'échangeant
   * avec son voisin. Sans effet aux extrémités. La couverture suit le média (elle ne change pas).
   */
  move(id: string, delta: -1 | 1): Promise<void> {
    return this.tx(['media'], 'readwrite', 'move', async (t) => {
      const s = t.objectStore('media');
      const target = (await req(s.get(id))) as MediaRecord | undefined;
      if (!target) throw new MediaError('NOT_FOUND', 'Média introuvable.');
      const list = await this.monthRecords(t, target.month);
      const i = list.findIndex((r) => r.id === id);
      const j = i + delta;
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      for (const [k, r] of list.entries()) if (r.order !== k) await req(s.put({ ...r, order: k }));
    });
  }

  /** Identifiants des médias de séance retirés ou remplacés par le client (jamais réinjectés). */
  dismissedSession(): Promise<Set<string>> {
    // (lecture seule ; l'écriture se fait dans remove/replace, même transaction)
    return this.tx(['meta'], 'readonly', 'dismissed', async (t) => new Set(((await req(t.objectStore('meta').get(DISMISSED))) as string[] | undefined) ?? []));
  }

  /**
   * Écrit un média de séance à un identifiant déterministe (reprise possible après interruption).
   * - Retiré/remplacé par le client → 'dismissed' (son choix est respecté, jamais réinjecté).
   * - Déjà présent, même contenu → 'present'.
   * - Déjà présent, contenu différent (relivraison du photographe) → 'updated' : contenu remplacé,
   *   position et couverture conservées.
   * - Mois déjà plein (ajouts du client) → 'full' : rien d'écrit, AUCUNE erreur (le démarrage ne doit pas bloquer).
   */
  putSession(month: number, id: string, m: Omit<NewMedia, 'id' | 'origin'> & { sourceSha?: string }, cover: boolean): Promise<'written' | 'present' | 'updated' | 'dismissed' | 'full'> {
    checkMonth(month);
    return this.tx(['media', 'meta', 'blur'], 'readwrite', 'seed', async (t) => {
      const s = t.objectStore('media');
      const dismissed = ((await req(t.objectStore('meta').get(DISMISSED))) as string[] | undefined) ?? [];
      if (dismissed.includes(id)) return 'dismissed';
      const cur = (await req(s.get(id))) as MediaRecord | undefined;
      if (cur) {
        if (cur.origin !== 'seance' || cur.month !== month || cur.sourceSha === m.sourceSha) return 'present';
        const fresh = toRecord(month, { ...m, id, origin: 'seance' }, cur.order, cur.cover);
        await req(s.put({ ...fresh, sourceSha: m.sourceSha, addedAt: cur.addedAt }));
        await dropBlur(t, month);
        return 'updated';
      }
      const existing = await this.monthRecords(t, month);
      if (existing.length >= MAX_PER_MONTH) return 'full';
      const rec = { ...toRecord(month, { ...m, id, origin: 'seance' }, existing.length, false), sourceSha: m.sourceSha };
      await req(s.add(rec));
      await dropBlur(t, month);
      // Couverture : celle du manifeste si demandée, sinon la première tant qu'aucune n'est désignée.
      const all = [...existing, rec];
      const want = cover ? rec.id : (all.find((r) => r.cover)?.id ?? all[0].id);
      for (const r of all) if (r.cover !== (r.id === want)) await req(s.put({ ...r, cover: r.id === want }));
      return 'written';
    });
  }

  /**
   * Fond flouté du mois `month` (dérivé de sa couverture). `undefined` s'il manque, s'il ne vient pas de la
   * couverture actuelle (`srcId`) ou si son cadrage ne correspond plus à l'écran (`aspect`, tolérance 2 %).
   */
  getBlur(month: number, srcId: string, aspect: number): Promise<BlurRecord | undefined> {
    return this.tx(['blur'], 'readonly', 'getBlur', async (t) => {
      const r = (await req(t.objectStore('blur').get(month))) as BlurRecord | undefined;
      if (!r || r.srcId !== srcId || Math.abs(r.aspect / aspect - 1) > 0.02) return undefined;
      return r;
    });
  }

  putBlur(rec: BlurRecord): Promise<void> {
    checkMonth(rec.month);
    return this.tx(['blur', 'media'], 'readwrite', 'putBlur', async (t) => {
      // N'écrit que si la couverture n'a pas changé entre-temps (sinon dérivé périmé).
      const list = await this.monthRecords(t, rec.month);
      if (list.find((r) => r.cover)?.id !== rec.srcId) return;
      await req(t.objectStore('blur').put(rec));
    });
  }

  /** Mois ayant un fond flouté stocké (tests, diagnostic). */
  blurMonths(): Promise<number[]> {
    return this.tx(['blur'], 'readonly', 'blurMonths', async (t) => (await req(t.objectStore('blur').getAllKeys())) as number[]);
  }

  /** Éléments du coin du couple (rendez-vous, notes, pierres tombales comprises). */
  listCouple(): Promise<CoupleItem[]> {
    return this.tx(['couple'], 'readonly', 'listCouple', (t) => req(t.objectStore('couple').getAll() as IDBRequest<CoupleItem[]>));
  }

  /** Écrit plusieurs éléments dans UNE transaction (une fusion est tout ou rien). */
  putCouple(items: CoupleItem[]): Promise<void> {
    return this.tx(['couple'], 'readwrite', 'putCouple', async (t) => {
      for (const i of items) await req(t.objectStore('couple').put(i));
    });
  }

  // --- Défis complices : médias capturés (Blob chiffré, jamais dans la galerie du téléphone) ---
  putDefiMedia(rec: DefiMediaRecord): Promise<void> {
    return this.tx(['defimedia'], 'readwrite', 'putDefiMedia', async (t) => {
      await req(t.objectStore('defimedia').put(rec));
    });
  }
  getDefiMedia(id: string): Promise<DefiMediaRecord | undefined> {
    return this.tx(['defimedia'], 'readonly', 'getDefiMedia', (t) => req(t.objectStore('defimedia').get(id) as IDBRequest<DefiMediaRecord | undefined>));
  }
  listDefiMedia(): Promise<DefiMediaRecord[]> {
    return this.tx(['defimedia'], 'readonly', 'listDefiMedia', (t) => req(t.objectStore('defimedia').getAll() as IDBRequest<DefiMediaRecord[]>));
  }
  removeDefiMedia(id: string): Promise<void> {
    return this.tx(['defimedia'], 'readwrite', 'removeDefiMedia', async (t) => {
      await req(t.objectStore('defimedia').delete(id));
    });
  }

  getMeta<T>(key: string): Promise<T | undefined> {
    return this.tx(['meta'], 'readonly', 'getMeta', (t) => req(t.objectStore('meta').get(key) as IDBRequest<T | undefined>));
  }

  setMeta(key: string, value: unknown): Promise<void> {
    return this.tx(['meta'], 'readwrite', 'setMeta', async (t) => {
      await req(t.objectStore('meta').put(value, key));
    });
  }
}

const DISMISSED = 'session-dismissed';

/** Fond flouté dérivé de la couverture d'un mois (jamais le média net). */
export interface BlurRecord {
  /** Mois de la couverture source (affiché derrière la grille du mois précédent). */
  month: number;
  /** Identifiant du média source : un autre identifiant = dérivé périmé. */
  srcId: string;
  /** Rapport largeur/hauteur du cadrage (zone média de l'écran). */
  aspect: number;
  blob: Blob;
  mime: string;
}

/** Invalide le flou dérivé du mois (même transaction que la modification de la couverture source). */
async function dropBlur(t: IDBTransaction, month: number): Promise<void> {
  await req(t.objectStore('blur').delete(month));
}

/** Mémorise (dans la même transaction) qu'un média de séance a été retiré/remplacé par le client. */
async function dismiss(t: IDBTransaction, id: string): Promise<void> {
  const m = t.objectStore('meta');
  const list = ((await req(m.get(DISMISSED))) as string[] | undefined) ?? [];
  if (!list.includes(id)) await req(m.put([...list, id], DISMISSED));
}

function checkMonth(month: number) {
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new MediaError('NOT_FOUND', `Mois invalide : ${month}`);
}

function toRecord(month: number, m: NewMedia, order: number, cover: boolean): MediaRecord {
  return {
    id: m.id ?? newId(),
    month,
    order,
    cover,
    origin: m.origin,
    kind: m.kind,
    mime: m.mime,
    size: m.blob.size + (m.poster?.size ?? 0),
    blob: m.blob,
    poster: m.poster ?? null,
    caption: m.caption ?? '',
    crop: m.crop ?? null,
    addedAt: Date.now(),
  };
}
