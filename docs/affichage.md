# Affichage des médias (tranche 3)

- **Roulette** : carrousel CSS `scroll-snap` (x mandatory, `scroll-snap-stop: always`), compteur « 2 / 3 », `navigator.vibrate(12)` en fin de course. Pas de librairie, pas d'animation de bobine. Code : `src/ui/reel.ts`, logique pure testée : `src/reel/logic.ts`.
- **Plafond 3 médias** tenu par l'interface : à 3/3 le bouton devient « Remplacer », un sélecteur de miniatures indique lequel sera écrasé, l'annonce d'import le répète. La couche de données refuse toujours un 4e média (filet de sécurité).
- **Netteté immédiate** : toutes les images d'un mois sont décodées (`img.decode()`) AVANT d'être insérées ; couvertures de N−1 et N+1 préchargées et décodées (`Preloader`, URL révoquées hors fenêtre). Aucune recompression : `<img>`/`<video>` pointent sur des `blob:` du Blob stocké (la CSP interdit même `fetch(blob:)`).
  - Limite connue : `decode()` décode à la résolution native de la photo, pas à devicePixelRatio × taille affichée (réduire passerait par un canvas, donc un rééchantillonnage ; refusé pour garder « octets affichés = octets stockés »).
- **Vidéo** : muette, `playsinline`, `poster` défini, autoplay muet seulement quand elle est visible (IntersectionObserver ≥ 60 %), pause sinon. Poster des vidéos client extrait à l'import (canvas → JPEG, stocké à part, compté dans `size` et dans l'annonce) ; la vidéo n'est jamais recompressée. Vidéo de séance sans poster : poster extrait en mémoire à l'affichage.
- **Repli qualité** (`src/reel/quality.ts`) : seulement si l'appareil ne suit pas (erreur de décodage, ou > 10 % d'images perdues après 90 images). La lecture s'arrête, l'image fixe s'affiche, un message en clair l'annonce ; le fichier stocké reste intact.
  - **À valider sur le Xiaomi 17** : seuils (90 images / 10 %), décodage matériel H.265, fluidité du snap, vibration réelle. Chromium headless ne reproduit pas le décodeur du téléphone.

## Durée de l'ouverture : premier lancement vs lancements suivants (tranche 4)

- Le « ≤ 5 s » de l'ouverture (cœur, éclats, message) se compte **à partir de l'état « playing »**. Il ne comprend pas la préparation qui précède.
- **Premier lancement (base IndexedDB vide)** : import des médias + calcul des 12 fonds floutés AVANT « playing ». Mesuré (Chromium headless, démo, 407×885) : **~2,5 s** de la navigation à « playing » (~2,2 s dans l'audit), soit **~7 s** de la navigation à la fin de l'ouverture. Pendant ce temps, le logo de départ (cœur qui bat) reste affiché.
- **Lancements suivants (fonds floutés déjà en base)** : **~80 ms** de la navigation à « playing » (3 rechargements : 85, 83, 76 ms), donc ~5 s au total.
- Comportement volontairement inchangé : seule la documentation a été ajoutée.
- **À valider sur le Xiaomi 17** : les deux durées (le CPU et le décodage du téléphone diffèrent de Chromium headless) et le ressenti du premier lancement.
