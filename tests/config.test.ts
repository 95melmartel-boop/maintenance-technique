import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateClientConfig } from '../src/config/schema.ts';

const cfg = () => JSON.parse(readFileSync(resolve(import.meta.dirname, '../client.config.json'), 'utf8'));

describe('client.config.json', () => {
  it('exemple valide, année 2027', () => {
    const r = validateClientConfig(cfg());
    expect(r.errors).toEqual([]);
    expect(r.value?.year).toBe(2027);
  });
  it('année par défaut 2027 si absente', () => {
    const c = cfg();
    delete c.year;
    expect(validateClientConfig(c).value?.year).toBe(2027);
  });
  it.each(['123', '1234567', 'abcd', 1234])('PIN invalide %s', (pin) => {
    expect(validateClientConfig({ ...cfg(), pin }).ok).toBe(false);
  });
  it('édition invalide', () => expect(validateClientConfig({ ...cfg(), edition: 'les-deux' }).ok).toBe(false));
  it('couleur de thème invalide', () => {
    const c = cfg();
    c.theme.accent = 'red';
    expect(validateClientConfig(c).ok).toBe(false);
  });
});
