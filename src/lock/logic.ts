/**
 * Verrou à code : logique pure (aucun accès au DOM), identique côté navigateur et côté build (WebCrypto).
 * Le code n'est JAMAIS stocké : seulement PBKDF2-SHA-256 (600 000 itérations) avec un sel aléatoire.
 */
export const ITERATIONS = 600_000;
export const PIN_PATTERN = /^\d{4,6}$/;
export const DEFAULT_LOCK_DELAY_S = 30;
/** Nombre d'erreurs tolérées avant le premier délai d'attente. */
export const FREE_TRIES = 5;
const BASE_DELAY_MS = 30_000;
const MAX_DELAY_MS = 600_000;

/** Empreinte salée d'un code (tout est en base64 ; `length` = nombre de chiffres, pour valider seul à la dernière touche). */
export interface LockRecord {
  salt: string;
  hash: string;
  iterations: number;
  length: number;
}

export interface LockSettings {
  record: LockRecord;
  /** Délai en arrière-plan au-delà duquel le verrou se remet. */
  delaySeconds: number;
}

export interface AttemptState {
  fails: number;
  /** Instant (ms, Date.now) avant lequel plus aucun essai n'est accepté ; 0 = aucun délai. */
  until: number;
}

export const toB64 = (u: Uint8Array): string => {
  let s = '';
  for (const b of u) s += String.fromCharCode(b);
  return btoa(s);
};
export const fromB64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256);
  return new Uint8Array(bits);
}

/** Crée l'empreinte d'un code (sel aléatoire par défaut). */
export async function makeRecord(pin: string, iterations = ITERATIONS, salt: Uint8Array = crypto.getRandomValues(new Uint8Array(16))): Promise<LockRecord> {
  if (!PIN_PATTERN.test(pin)) throw new Error('Le code doit contenir 4 à 6 chiffres.');
  return { salt: toB64(salt), hash: toB64(await derive(pin, salt, iterations)), iterations, length: pin.length };
}

/** Comparaison à temps constant (sans sortie anticipée sur le premier octet différent). */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export async function verifyPin(pin: string, rec: LockRecord): Promise<boolean> {
  if (!PIN_PATTERN.test(pin)) return false;
  return constantTimeEqual(await derive(pin, fromB64(rec.salt), rec.iterations), fromB64(rec.hash));
}

/** Délai imposé après `fails` erreurs consécutives : aucun jusqu'à 4, puis 30 s, 1 min, 2 min… plafonné à 10 min. Jamais définitif. */
export function delayMs(fails: number): number {
  if (fails < FREE_TRIES) return 0;
  return Math.min(BASE_DELAY_MS * 2 ** (fails - FREE_TRIES), MAX_DELAY_MS);
}

export const remainingMs = (s: AttemptState, now: number): number => (s.until > now ? Math.min(s.until - now, MAX_DELAY_MS) : 0);

export function afterFailure(s: AttemptState, now: number): AttemptState {
  const fails = s.fails + 1;
  const d = delayMs(fails);
  return { fails, until: d ? now + d : 0 };
}

/** Faut-il remettre le verrou au retour au premier plan ? (horloge reculée => on verrouille par prudence) */
export function shouldRelock(hiddenAt: number, now: number, delaySeconds: number): boolean {
  const elapsed = now - hiddenAt;
  return !(elapsed >= 0 && elapsed < delaySeconds * 1000);
}
