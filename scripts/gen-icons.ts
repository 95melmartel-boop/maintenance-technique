/**
 * npm run icons:generate — icône PWA MASQUABLE à partir du logo fourni (src/ui/logo/logo.svg).
 * Fond #0e0709 plein cadre (aucun dégradé), motif réduit à 86 % autour du centre pour tenir
 * largement dans la zone sûre (cercle de rayon 40 % de la taille). Rendu par Chromium (Playwright,
 * outil de développement uniquement ; aucune dépendance au runtime).
 * Sorties : src/ui/logo/logo-maskable.svg (source) et public/icons/logo-maskable-512.png.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

export const MASKABLE_BG = '#0e0709';
const dir = resolve(import.meta.dirname, '..', 'public', 'icons');
/** Sources SVG du logo (hors public/ : pas livrées telles quelles ; l'animation viendra en tranche 4). */
const srcDir = resolve(import.meta.dirname, '..', 'src', 'ui', 'logo');

export function maskableSvg(logo: string): string {
  const defs = /<defs>[\s\S]*?<\/defs>/.exec(logo)?.[0] ?? '';
  const body = logo
    .replace(/^[\s\S]*?<\/defs>/, '')
    .replace(/<rect width="512" height="512" fill="url\(#bg\)"\/>/, '') // fond dégradé retiré
    .replace(/<\/svg>\s*$/, '');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">${defs}` +
    `<rect width="512" height="512" fill="${MASKABLE_BG}"/>` +
    `<g transform="translate(256 252) scale(0.86) translate(-256 -252)">${body}</g></svg>\n`
  );
}

async function main() {
  const svg = maskableSvg(readFileSync(join(srcDir, 'logo.svg'), 'utf8'));
  writeFileSync(join(srcDir, 'logo-maskable.svg'), svg);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { chromium } = createRequire(import.meta.url)('playwright') as any;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: 1 });
  await page.setContent(`<html><body style="margin:0;background:${MASKABLE_BG}">${svg}</body></html>`);
  writeFileSync(join(dir, 'logo-maskable-512.png'), await page.screenshot({ clip: { x: 0, y: 0, width: 512, height: 512 } }));
  await browser.close();
  console.log('public/icons/logo-maskable-512.png généré.');
}

await main();
