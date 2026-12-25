# Préparer les médias d'une séance (guide du photographe)

Le build et l'app retirent les métadonnées **sans jamais réencoder** : seul ce qui sert à l'affichage est gardé
(liste blanche). Un fichier qui contient autre chose qu'on ne peut pas retirer sans le modifier est **refusé** :
le build échoue avec un message clair. Exportez donc des fichiers « simples ».

## Photos
- **JPEG** (qualité 95, pleine résolution) ou **AVIF**. Pas de HEIC, WebP, RAW.
- Conservé : JFIF (sans vignette), profil couleur **ICC tel quel**, segment Adobe standard (12 octets), tables de
  décodage, orientation. Les profils ICC standard (sRGB, Display P3, Adobe RGB) ne contiennent aucune donnée personnelle ;
  n'utilisez pas de profil personnalisé portant votre nom ou celui d'un client.
- Retiré : Exif (GPS, boîtier, numéro de série), XMP, IPTC, commentaires, vignettes, aperçus MPF.
- Refusé : photo suivie d'une seconde image sans MPF (« Motion Photo »), AVIF contenant autre chose que l'image
  (grille/alpha acceptés) — exportez en AVIF simple.

## Vidéos
- **MP4 ou MOV, H.265 4:2:0 10 bits, 1440p** (voir le budget), une piste image et au plus une piste son.
- Refusé : toute autre piste — **code temporel (tmcd)**, sous-titres (drones DJI : GPS dans les sous-titres),
  pistes de métadonnées (iPhone, GoPro).
  - **Premiere Pro** : Exporter → Effets/Métadonnées : décocher l'export des métadonnées ; dans Paramètres vidéo,
    désactiver « Inclure le code temporel source » (ou exporter via Media Encoder en MP4 H.265).
  - **DaVinci Resolve** : Deliver → Format MP4, Codec H.265 ; dans « File », ne pas inclure le timecode
    (sur MOV, choisir MP4 ou décocher l'écriture du timecode) ; aucune piste de sous-titres.
  - En dernier recours : `ffmpeg -i in.mov -map 0:v:0 -map 0:a:0? -c copy -map_metadata -1 -write_tmcd 0 out.mp4`
    (copie sans réencodage, pistes image/son seulement).
- Retiré : udta (lieu ©xyz, marque, modèle), meta, uuid XMP, boîtes inconnues ; les données image/son ne sont jamais touchées.

## Budget
`npm run budget -- --couple=<id>` : 20 Go maximum par édition (le build échoue au-delà).
