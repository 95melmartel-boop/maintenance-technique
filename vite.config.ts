import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// Ce fichier est piloté par scripts/build.ts et scripts/dev.ts (ne pas lancer `vite` directement).
const stage = process.env.CB_STAGE;
const outDir = process.env.CB_OUT;
if (!stage || !outDir) throw new Error('Utiliser `npm run dev` ou `npm run build` (CB_STAGE/CB_OUT absents).');
const edition = JSON.parse(readFileSync(join(stage, 'edition.json'), 'utf8'));

export default defineConfig({
  base: './',
  publicDir: join(stage, 'public'),
  // __CB_TEST__ : vrai UNIQUEMENT pour un build de test (CB_TEST=1) ; faux en production => code de test éliminé du bundle.
  define: { __EDITION__: JSON.stringify(edition), __CB_TEST__: JSON.stringify(process.env.CB_TEST === '1') },
  build: { outDir, emptyOutDir: true, assetsInlineLimit: 0, sourcemap: false },
  server: { host: true },
  plugins: [
    {
      // Source UNIQUE de theme-color : client.config.json (theme.background), injectée ici.
      name: 'theme-color-from-config',
      transformIndexHtml: () => [{ tag: 'meta', attrs: { name: 'theme-color', content: edition.theme.background }, injectTo: 'head' }],
    },
    {
      // Réception d'un partage Android : script du service worker (voir src/share/sw-share-target.js).
      name: 'share-target-sw',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'share-target-sw.js', source: readFileSync(join(import.meta.dirname, 'src/share/sw-share-target.js'), 'utf8') });
      },
    },
    VitePWA({
      registerType: 'prompt', // « Nouvelle version disponible » : appliquée à la demande de la cliente
      injectRegister: false, // enregistrement fait par src/main.ts
      includeAssets: [],
      manifest: {
        name: edition.appName,
        short_name: edition.appName,
        description: 'Calendrier personnel',
        lang: 'fr-FR',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: edition.theme.background,
        theme_color: edition.theme.background,
        // Logo fourni (/home/user/logo) ; la masquable a un fond plein et le motif dans la zone sûre.
        // Réception d'un fichier chiffré depuis le partage Android / Drive (« Ouvrir avec ») ; le POST est traité par le service worker.
        share_target: {
          action: './share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: { files: [{ name: 'partage', accept: ['application/octet-stream', '.bin'] }] },
        },
        icons: [
          { src: 'icons/logo-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/logo-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/logo-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Coquille seule en précache. Les médias ne vont NI en précache NI dans le cache HTTP :
        // chargés une fois avec fetch(no-store) puis servis depuis IndexedDB (src/media/session.ts).
        // manifest.webmanifest est déjà ajouté au précache par le plugin : pas de doublon.
        globPatterns: ['**/*.{js,css,html}'],
        globIgnores: ['media/**'],
        importScripts: ['share-target-sw.js'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        runtimeCaching: [],
      },
    }),
  ],
});
