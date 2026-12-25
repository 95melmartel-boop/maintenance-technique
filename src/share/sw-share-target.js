/* Réception d'un partage Android (share_target) : POST multipart → cache temporaire → redirection vers l'app.
   Aucun accès réseau. Le fichier est chiffré (illisible sans la phrase secrète du couple). */
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'POST' || !new URL(req.url).pathname.endsWith('/share-target')) return;
  event.respondWith(
    (async () => {
      try {
        const form = await req.formData();
        const file = form.get('partage');
        // Seul un fichier à en-tête de partage chiffré valide (version 1, bloc 2^12..2^24, 600 000..10 000 000 itérations) est gardé.
        let valid = false;
        if (file && typeof file !== 'string' && file.size >= 54) {
          const h = new Uint8Array(await file.slice(0, 30).arrayBuffer());
          const it = new DataView(h.buffer).getUint32(2);
          valid = h.length === 30 && h[0] === 1 && h[1] >= 12 && h[1] <= 24 && it >= 600000 && it <= 10000000;
        }
        if (valid) {
          const cache = await caches.open('cb-share-inbox');
          await cache.put(self.registration.scope + 'share-pending', new Response(file, { headers: { 'content-type': 'application/octet-stream' } }));
        }
      } catch (e) {
        /* fichier illisible : l'app s'ouvre sans rien trouver */
      }
      return Response.redirect(self.registration.scope + '?share=1', 303);
    })(),
  );
});
