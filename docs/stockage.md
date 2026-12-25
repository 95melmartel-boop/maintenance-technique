# Stockage des médias (tranche 2)

## IndexedDB — `src/media/`
- Base `calendrier-boudoir`, magasins `media` (Blob + mois, ordre, couverture, origine `seance|client`) et `meta`.
- Une opération = une transaction : quota dépassé, abandon ou exception → tout est annulé, aucun média existant perdu
  (`replace` écrit le nouveau et supprime l'ancien dans la même transaction).
- 3 médias max par mois, appliqué par la couche de données (`MonthFullError`, code `MONTH_FULL`).
  L'UI « remplacer » est en tranche 3.
- Médias de séance : au premier lancement, `fetch(url, {cache:'no-store'})` puis IndexedDB ; affichage uniquement via
  `URL.createObjectURL` (révoquées à chaque changement d'écran). Chargement interrompu → reprise sans doublon.
  Un média de séance retiré ou remplacé par le client est mémorisé (meta `session-dismissed`, même transaction) et n'est
  jamais réinjecté. Relivraison du photographe : chaque média porte l'empreinte SHA-256 du fichier livré (`sha256` dans
  le build, `sourceSha` en base) ; un média au même identifiant mais au contenu changé, non modifié par le client, est
  remplacé (position et couverture gardées). Un mois déjà plein ne bloque jamais le démarrage : le média est ignoré et
  le client voit « N visuels de votre photographe n'ont pas été ajoutés car le mois est déjà complet ».
- Échec du premier chargement : message client (« fermez et rouvrez l'app ; si ça persiste, contactez votre
  photographe »), détail technique seulement dans `cause`.
- Rien en localStorage, rien en Cache Storage.

## Retrait EXIF/GPS — `src/media/strip/`
**Liste blanche** : seul ce qui est nécessaire à l'affichage est conservé, tout le reste est retiré ou refusé.
Aucun décodage, aucun canvas, aucune recompression : le fichier est recomposé à partir de `Blob.slice()` du fichier
d'origine ; seuls de petits en-têtes sont lus (≤ 16 Mio, refus au-delà).

| Format | Traitement | Refus si |
|---|---|---|
| JPEG | Gardés avant le 1er SOS : APP0 « JFIF » (sans vignette), APP2 ICC, APP14 « Adobe », DQT, DHT, DRI, SOFn + orientation reconstruite ; entre scans : DHT/DQT/DRI/SOS. Tout le reste retiré (Exif, XMP, IPTC, COM, JFXX, APPn inconnus). Données compressées parcourues par tranches de 1 Mio jusqu'au vrai EOI ; images secondaires MPF supprimées | données après l'EOI principal sans MPF (2e JPEG, photo animée) |
| PNG | eXIf, tEXt, iTXt, zTXt, caBX (C2PA) et données après IEND retirés | structure invalide |
| AVIF | sous-boîtes de meta en liste blanche ; items av01/grid gardés, items Exif (→ TIFF vide) et XMP (→ espaces) écrasés en place ; taille et décalages inchangés | autre type d'item, iloc méthode 2, bloc mal délimité |
| MP4/MOV | liste blanche par conteneur (moov, trak, mdia, minf, stbl, moof, traf…) : toute autre boîte (udta ©xyz, meta, uuid, inconnues) → `free` de même taille ; mdat jamais lu ni réécrit | moov absent, boîte tronquée, toute piste autre qu'image (vide) et son (soun) : sous-titres tx3g, timecode, métadonnées… |
| HEIC/HEIF, WebP, WebM, GIF, autres | — | toujours (message clair ; HEIC : non affichable par Chrome Android) |

Le même code s'applique au build (`scripts/lib/stage.ts`) : un média de séance au format non géré fait échouer le build
(extensions du manifeste : .jpg/.jpeg/.png/.avif, .mp4/.mov). Avant écriture, une photo importée doit se décoder
(`createImageBitmap`, sans réencodage). Structure et décodage sont vérifiés AVANT l'annonce de l'espace.

## Quota et budget
- Avant chaque import : `navigator.storage.estimate()` + somme des tailles en base ; annonce « ce fichier va occuper X,
  il restera Y sur 20 Go et Z autorisés par le navigateur (l'espace réel du téléphone peut être inférieur) » ;
  refus si budget 20 Go ou quota (fichier + réserve de sécurité de 64 Mo) insuffisant. Restes arrondis par défaut.
- Le build échoue si une édition dépasse 20 Go (vérifié avant toute copie).
- `navigator.storage.persist()` demandé au premier lancement (puis redemandé tant que non accordé) ; état affiché dans
  la barre d'espace, visible en permanence.

## Budget hors app
```bash
npm run budget -- --couple=demo          # exit 1 si une édition dépasse 20 Go
npm run seed -- --per-month=3 --all-video  # couple factice seed-data/pire-cas (ignoré par git)
npm run budget -- --couple=pire-cas      # 36 vidéos × 450 Mo = 16,2 Go par édition → OK
npm run seed -- --per-month=3 --all-video --size=600M --couple=depasse && npm run budget -- --couple=depasse  # → exit 1
rm -rf seed-data/                        # nettoyage
```
`seed` crée des fichiers **creux** (en-tête MP4 réel + trou) : 450 Mo apparents, ~quelques ko sur le disque.
Il vérifie l'espace libre (df) et refuse si le système de fichiers ne gère pas les fichiers creux et que ça ne tient pas
(utiliser alors `--size=10M`). Ne pas builder ces couples.

## Tests
- `npm test` : vitest (fake-indexeddb pour la base ; fichiers factices géolocalisés dans `tests/fixtures/geo.ts`).
- `npm run test:e2e` : Chromium headless, import réel d'un MP4 de ~500 Mo géolocalisé (créé dans le scratchpad puis
  supprimé), octets comparés par tranches de 16 Mio, refus avec `estimate()` simulé faible, base inchangée.
  Nécessite ≥ 3 Go libres. `CB_E2E_DIR` change le dossier temporaire.

## À vérifier sur les vrais Xiaomi 17
Les vidéos d'iPhone (pistes de métadonnées) et de drones/caméras pro (sous-titres GPS, timecode) sont refusées : à exporter sans ces pistes.
Quota réel accordé par Chrome, résultat de `persist()` une fois la PWA installée, import d'une vraie vidéo de 450 Mo
depuis la galerie, photos HEIC/« Motion Photo » du téléphone (refusées → message), réglage « effacer les données à la fermeture ».
