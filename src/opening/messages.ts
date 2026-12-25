/**
 * Messages d'ouverture : validation (au build) et rotation sans répétition.
 *
 * - 30 messages par édition, tous distincts, non vides.
 * - Rotation : ordre mélangé ; les 30 passent avant qu'un revienne ; jamais deux fois le même d'affilée,
 *   même au changement de cycle. L'état est stocké en IndexedDB (magasin `meta`), voir rotationStore().
 */
export const MESSAGES_PER_EDITION = 30;
export const MAX_MESSAGE_LENGTH = 140;
export const EDITIONS = ['madame', 'monsieur'] as const;
export type MessagesFile = Record<(typeof EDITIONS)[number], string[]>;

/** Valide le fichier complet ; renvoie la liste des erreurs (vide = valide). */
export function validateMessagesFile(data: unknown): string[] {
  const errors: string[] = [];
  if (typeof data !== 'object' || data === null) return ['messages-ouverture.json : objet attendu'];
  for (const ed of EDITIONS) errors.push(...validateMessages((data as Record<string, unknown>)[ed], ed));
  return errors;
}

export function validateMessages(list: unknown, label: string): string[] {
  if (!Array.isArray(list)) return [`${label} : tableau de ${MESSAGES_PER_EDITION} messages attendu`];
  const errors: string[] = [];
  if (list.length !== MESSAGES_PER_EDITION) errors.push(`${label} : ${list.length} message(s), exactement ${MESSAGES_PER_EDITION} attendus`);
  const seen = new Map<string, number>();
  list.forEach((m, i) => {
    if (typeof m !== 'string' || m.trim() === '') return void errors.push(`${label}[${i}] : texte non vide attendu`);
    if (m.length > MAX_MESSAGE_LENGTH) errors.push(`${label}[${i}] : ${m.length} caractères (maximum ${MAX_MESSAGE_LENGTH})`);
    const k = m.trim().toLowerCase();
    if (seen.has(k)) errors.push(`${label}[${i}] : doublon du message n°${seen.get(k)}`);
    else seen.set(k, i);
  });
  return errors;
}

/** État de rotation : `order` = permutation des indices, `pos` = prochain rang à servir. */
export interface RotationState {
  /** Empreinte de la liste : si le photographe change les messages, la rotation repart à zéro. */
  sig: string;
  order: number[];
  pos: number;
}

export const ROTATION_KEY = 'opening-rotation';

export function signature(list: readonly string[]): string {
  let h = 2166136261;
  for (const ch of list.join('\u0000')) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619) >>> 0;
  return `${list.length}:${h.toString(16)}`;
}

/** Mélange de Fisher-Yates ; `rnd` renvoie un réel dans [0, 1). */
export function shuffled(n: number, rnd: () => number): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Nouvel ordre dont le premier élément n'est pas `last` (jamais deux fois le même d'affilée). */
function freshOrder(n: number, last: number | null, rnd: () => number): number[] {
  const o = shuffled(n, rnd);
  if (n > 1 && last !== null && o[0] === last) {
    const k = 1 + Math.floor(rnd() * (n - 1));
    [o[0], o[k]] = [o[k], o[0]];
  }
  return o;
}

/** Tire le message suivant. Pure : renvoie l'indice choisi et le nouvel état. */
export function nextIndex(state: RotationState | undefined, list: readonly string[], rnd: () => number = Math.random): { index: number; state: RotationState } {
  const n = list.length;
  if (n === 0) throw new Error('Aucun message d’ouverture');
  const sig = signature(list);
  let st: RotationState;
  const valid = state && state.sig === sig && state.order.length === n && state.pos >= 0 && state.pos <= n && new Set(state.order).size === n;
  if (!valid) st = { sig, order: freshOrder(n, null, rnd), pos: 0 };
  else if (state.pos >= n) st = { sig, order: freshOrder(n, state.order[n - 1], rnd), pos: 0 };
  else st = state;
  return { index: st.order[st.pos], state: { sig, order: st.order, pos: st.pos + 1 } };
}

export interface MetaStore {
  getMeta<T>(key: string): Promise<T | undefined>;
  setMeta(key: string, value: unknown): Promise<void>;
}

/** Lit l'état en IndexedDB, tire le message suivant, ré-écrit l'état, renvoie le texte. */
export async function pickMessage(store: MetaStore, list: readonly string[], rnd: () => number = Math.random): Promise<string> {
  const { index, state } = nextIndex(await store.getMeta<RotationState>(ROTATION_KEY), list, rnd);
  await store.setMeta(ROTATION_KEY, state);
  return list[index];
}

export interface OpeningPick {
  text: string;
  /** Édition de l'expéditeur si c'est un message personnel du partenaire (sinon null : message de la rotation). */
  from: 'madame' | 'monsieur' | null;
}

/** Magasin pouvant fournir un message personnel (MediaStore). */
export interface PersonalSource extends MetaStore {
  claimNextMessage(now: number): Promise<{ text: string; from: 'madame' | 'monsieur' } | undefined>;
}

/**
 * Message de cette ouverture : un message personnel dont la date est atteinte passe AVANT la rotation des 30
 * (le plus ancien d'abord, un par ouverture, marqué affiché) ; sinon la rotation, sans qu'elle soit entamée.
 */
export async function pickOpeningMessage(store: PersonalSource, list: readonly string[], now: number = Date.now(), rnd: () => number = Math.random): Promise<OpeningPick> {
  const personal = await store.claimNextMessage(now);
  if (personal) return { text: personal.text, from: personal.from };
  return { text: await pickMessage(store, list, rnd), from: null };
}
