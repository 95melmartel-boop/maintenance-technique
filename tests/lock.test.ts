import { describe, expect, it } from 'vitest';
import { afterFailure, constantTimeEqual, delayMs, fromB64, ITERATIONS, makeRecord, remainingMs, shouldRelock, verifyPin, type AttemptState } from '../src/lock/logic.ts';
import { validateClientConfig } from '../src/config/schema.ts';

const FAST = 1000; // itérations réduites pour les tests de logique ; un test dédié vérifie le vrai coût

describe('empreinte du code (PBKDF2-SHA-256)', () => {
  it('accepte le bon code, refuse les autres', async () => {
    const r = await makeRecord('1234', FAST);
    expect(await verifyPin('1234', r)).toBe(true);
    expect(await verifyPin('1235', r)).toBe(false);
    expect(await verifyPin('123', r)).toBe(false);
    expect(await verifyPin('12345', r)).toBe(false);
    expect(await verifyPin('abcd', r)).toBe(false);
  });
  it('sel aléatoire : deux empreintes du même code diffèrent', async () => {
    const a = await makeRecord('1234', FAST);
    const b = await makeRecord('1234', FAST);
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
    expect(fromB64(a.salt).length).toBe(16);
    expect(fromB64(a.hash).length).toBe(32);
  });
  it("le code n'apparaît jamais dans l'enregistrement", async () => {
    const r = await makeRecord('482915', FAST);
    expect(JSON.stringify(r)).not.toContain('482915');
    expect(r.length).toBe(6);
  });
  it('refuse un code hors 4-6 chiffres', async () => {
    await expect(makeRecord('123', FAST)).rejects.toThrow();
    await expect(makeRecord('1234567', FAST)).rejects.toThrow();
    await expect(makeRecord('12a4', FAST)).rejects.toThrow();
  });
  it('paramètres de production : ≥ 600 000 itérations (mesuré)', async () => {
    expect(ITERATIONS).toBeGreaterThanOrEqual(600_000);
    const t = performance.now();
    const r = await makeRecord('0000');
    expect(r.iterations).toBe(ITERATIONS);
    expect(await verifyPin('0000', r)).toBe(true);
    expect(await verifyPin('0001', r)).toBe(false);
    console.log(`PBKDF2 ${ITERATIONS} it. : ${((performance.now() - t) / 3).toFixed(0)} ms / calcul`);
  }, 30_000);
});

describe('comparaison à temps constant', () => {
  it('égalité et différences à toute position / longueur', () => {
    const a = Uint8Array.from([1, 2, 3, 4]);
    expect(constantTimeEqual(a, Uint8Array.from([1, 2, 3, 4]))).toBe(true);
    for (let i = 0; i < 4; i++) {
      const b = Uint8Array.from(a);
      b[i] ^= 1;
      expect(constantTimeEqual(a, b)).toBe(false);
    }
    expect(constantTimeEqual(a, Uint8Array.from([1, 2, 3]))).toBe(false);
    expect(constantTimeEqual(a, Uint8Array.from([1, 2, 3, 4, 0]))).toBe(false);
  });
});

describe('limitation des essais', () => {
  it("aucun délai pour les 4 premières erreurs, puis croissant, plafonné, jamais définitif", () => {
    expect([1, 2, 3, 4].map(delayMs)).toEqual([0, 0, 0, 0]);
    expect(delayMs(5)).toBe(30_000);
    expect(delayMs(6)).toBe(60_000);
    expect(delayMs(7)).toBe(120_000);
    expect(delayMs(8)).toBe(240_000);
    expect(delayMs(9)).toBe(480_000);
    expect(delayMs(10)).toBe(600_000);
    expect(delayMs(500)).toBe(600_000);
    expect(Number.isFinite(delayMs(10_000))).toBe(true);
  });
  it("enchaîne les erreurs et l'attente s'écoule", () => {
    let s: AttemptState = { fails: 0, until: 0 };
    const t0 = 1_000_000;
    for (let i = 0; i < 4; i++) s = afterFailure(s, t0);
    expect(remainingMs(s, t0)).toBe(0);
    s = afterFailure(s, t0);
    expect(s.fails).toBe(5);
    expect(remainingMs(s, t0)).toBe(30_000);
    expect(remainingMs(s, t0 + 10_000)).toBe(20_000);
    expect(remainingMs(s, t0 + 30_000)).toBe(0);
    s = afterFailure(s, t0 + 30_000);
    expect(remainingMs(s, t0 + 30_000)).toBe(60_000);
  });
  it("une valeur 'until' absurde dans le stockage ne bloque pas plus de 10 min", () => {
    expect(remainingMs({ fails: 9, until: Date.now() + 10 ** 12 }, Date.now())).toBeLessThanOrEqual(600_000);
  });
});

describe('reverrouillage après arrière-plan', () => {
  it('déclenché au-delà du délai, ou si l’horloge a reculé', () => {
    expect(shouldRelock(1000, 1000 + 29_999, 30)).toBe(false);
    expect(shouldRelock(1000, 1000 + 30_000, 30)).toBe(true);
    expect(shouldRelock(1000, 500, 30)).toBe(true);
    expect(shouldRelock(1000, 1000, 0)).toBe(true);
  });
});

describe('config client', () => {
  const base = { instance: 'x', couple: 'x', edition: 'madame', appName: 'A', theme: { background: '#000000', surface: '#000000', text: '#ffffff', accent: '#ffffff', holiday: '#ffffff' }, pin: '1234' };
  it('lockDelaySeconds optionnel, borné', () => {
    expect(validateClientConfig(base).ok).toBe(true);
    expect(validateClientConfig({ ...base, lockDelaySeconds: 60 }).ok).toBe(true);
    expect(validateClientConfig({ ...base, lockDelaySeconds: -1 }).ok).toBe(false);
    expect(validateClientConfig({ ...base, pin: '12' }).ok).toBe(false);
  });
});
