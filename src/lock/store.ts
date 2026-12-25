import type { AttemptState, LockRecord } from './logic.ts';

/** Petit stockage local (localStorage) : empreinte du code choisi par la cliente + compteur d'essais. Jamais le code lui-même. */
const PIN_KEY = 'cb-lock-pin';
const TRY_KEY = 'cb-lock-tries';

function read<T>(k: string): T | null {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}
function write(k: string, v: unknown): void {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* stockage indisponible : on garde le code de livraison */
  }
}

const isRecord = (r: unknown): r is LockRecord => {
  const o = r as Partial<LockRecord> | null;
  return !!o && typeof o.salt === 'string' && typeof o.hash === 'string' && Number.isInteger(o.iterations) && Number.isInteger(o.length);
};

/** Le code choisi par la cliente prime sur celui de la livraison (il survit aux relivraisons). */
export const loadRecord = (built: LockRecord): LockRecord => {
  const o = read<unknown>(PIN_KEY);
  return isRecord(o) ? o : built;
};
export const saveRecord = (r: LockRecord): void => write(PIN_KEY, r);
export const loadAttempts = (): AttemptState => {
  const o = read<Partial<AttemptState>>(TRY_KEY);
  return { fails: Number.isInteger(o?.fails) ? (o!.fails as number) : 0, until: typeof o?.until === 'number' ? o.until : 0 };
};
export const saveAttempts = (s: AttemptState): void => write(TRY_KEY, s);
