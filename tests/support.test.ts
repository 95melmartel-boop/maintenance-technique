import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { browserOf, buildReport, clearLastError, lastErrorCode, noteError, reportFileName, safeCode, safeScreen, SCREENS } from '../src/support/report.ts';
import { validateNews } from '../src/support/news-schema.ts';
import { APP_VERSION, NEWS, unseen } from '../src/support/news.ts';
import { validateNewsFile } from '../scripts/lib/content.ts';
import { QuotaError } from '../src/media/errors.ts';

const ROOT = join(import.meta.dirname, '..');
const NOW = new Date(2027, 4, 9, 14, 30).getTime();
const UA = 'Mozilla/5.0 (Linux; Android 15; 2509FPN0BC Build/AP3A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.39 Mobile Safari/537.36';

describe('rapport de problème anonyme', () => {
  const base = { version: '1.3', userAgent: UA, screen: 'jeux', errorCode: 'QuotaError', usedBytes: 1_234_567, perMonth: [3, 3, 0, 1, 0, 0, 0, 0, 0, 0, 0, 2], now: NOW };
  it('contient seulement version, navigateur, écran, code, espace et médias par mois', () => {
    const t = buildReport(base);
    expect(t).toContain('Version de l’app : 1.3');
    expect(t).toContain('Navigateur : Chrome 131 sur Android 15');
    expect(t).toContain('Écran : jeux');
    expect(t).toContain('Code d’erreur : QuotaError');
    expect(t).toContain('Espace utilisé par l’app : 1,2 Mo');
    expect(t).toContain('Médias par mois (janvier à décembre) : 3, 3, 0, 1, 0, 0, 0, 0, 0, 0, 0, 2');
    expect(t).toContain('Date : 2027-05-09');
    expect(reportFileName(NOW)).toBe('rapport-2027-05-09.txt');
  });
  it('jamais le modèle du téléphone ni du contenu : texte, titre, PIN, phrase, nom de fichier', () => {
    const sneaky = buildReport({ ...base, screen: 'Mon titre secret : rendez-vous coquin', errorCode: 'Impossible de lire IMG_0042-maison.jpg (PIN 1234)', perMonth: [3, 'phrase du couple' as unknown as number, 500, -4, 1.5] });
    expect(sneaky.split('\n\n')[0]).not.toMatch(/2509FPN0BC|secret|coquin|IMG_0042|1234|phrase|maison|\.jpg/i);
    expect(sneaky).toContain('Écran : inconnu');
    expect(sneaky).toContain('Code d’erreur : aucun');
    expect(sneaky).toContain('Médias par mois (janvier à décembre) : 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0');
  });
  it('listes blanches : écran, code et navigateur', () => {
    expect(SCREENS).toContain(safeScreen('gouts'));
    expect(safeScreen("<script>alert('x')</script>")).toBe('inconnu');
    expect(safeCode('QuotaError')).toBe('QuotaError');
    expect(safeCode('Un message avec des espaces')).toBeNull();
    expect(safeCode('a'.repeat(41))).toBeNull();
    expect(safeCode(42)).toBeNull();
    expect(browserOf('autre chose')).toBe('navigateur inconnu sur système inconnu');
  });
  it('on ne retient que le NOM de l’erreur, jamais son message', () => {
    clearLastError();
    noteError(new Error('échec sur /Mes photos/IMG_0001.jpg'));
    expect(lastErrorCode()).toBe('Error');
    noteError(new QuotaError('Il ne reste que 2 Go'));
    expect(lastErrorCode()).toBe('QUOTA');
    noteError('une chaîne avec du texte');
    expect(lastErrorCode()).toBe('Error');
    clearLastError();
  });
  it('aucun envoi automatique : ni requête réseau ni minuteur dans le module de rapport et son écran', () => {
    for (const f of ['src/support/report.ts', 'src/ui/support.ts']) {
      const src = readFileSync(join(ROOT, f), 'utf8');
      expect(src, f).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|setInterval|setTimeout|mailto:/);
    }
    // Le partage n'est lancé que par un clic.
    const ui = readFileSync(join(ROOT, 'src/ui/support.ts'), 'utf8');
    expect(ui).toMatch(/btn\('Partager…'/);
  });
});

describe('journal « Nouveautés »', () => {
  it('le fichier embarqué est valide ; la version de l’app est la plus récente', () => {
    expect(validateNewsFile(join(ROOT, 'content/nouveautes.json'))).toEqual([]);
    expect(NEWS.length).toBeGreaterThanOrEqual(2);
    expect(APP_VERSION).toBe(NEWS[0].version);
    expect(APP_VERSION).toBe('1.5');
  });
  it('le build refuse un journal invalide ou absent', () => {
    expect(validateNews({ items: [] })).not.toEqual([]);
    expect(validateNews({ items: [{ version: 'x', titre: '', points: [] }] }).length).toBe(3);
    expect(validateNews({ items: [{ version: '1.0', titre: 'a', points: ['b'] }, { version: '1.0', titre: 'a', points: ['b'] }] })).toEqual(['nouveautes.json #2 : version en double (1.0)']);
    expect(validateNewsFile(join(ROOT, 'content/absent.json'))).toEqual([expect.stringContaining('introuvable')]);
  });
  it('ce qui est nouveau depuis la dernière version vue', () => {
    expect(unseen(NEWS, null)).toHaveLength(NEWS.length);
    expect(unseen(NEWS, '1.5')).toEqual([]);
    expect(unseen(NEWS, '1.1').map((n) => n.version)).toEqual(['1.5', '1.4', '1.3', '1.2']);
    expect(unseen([{ version: '1.10', titre: 't', points: ['p'] }], '1.9')).toHaveLength(1);
  });
});
