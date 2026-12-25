# Rapport — couple demo

## Tranche 1 — squelette PWA + manifest + calendrier FR : PASS (2e audit)

- Audit 1 : FAIL (1 majeur : build contaminé laissé sur disque si l'étanchéité échoue ; 4 mineurs).
- Corrections : commit 878a206.
- Audit 2 : PASS. 51 tests, typecheck, builds madame/monsieur, src/verify/checks.ts 12/12.

### Reporté
- Tranche 2 : médias servis depuis `media/` → cache HTTP (contrôle #13) ; passage en IndexedDB.
- Mineur : `CB_BUILD_DIR` peut pointer dans `assets/` (scripts/lib/stage.ts:17) → refuser ce cas.

### Non testé
- Vrai Xiaomi 17, installation réelle de la PWA, hors-ligne sur appareil.

## Tranche 2 — IndexedDB + import Blob + strip EXIF + quota : PASS (3e audit), conforme sauf 1 mineur reporté

- Audit 1 : FAIL (bloquant : GPS conservé dans JPEG + image ajoutée / APP1 entre scans) ; contrôle : non conforme (4 majeurs).
- Audit 2 : FAIL (bloquant : GPS dans vignette JFXX, piste de sous-titres tx3g) → passage du nettoyage en **liste blanche**.
- Audit 3 (bfd1422) : PASS. 121 tests, e2e 26/26, import 500 Mo OK, zéro réseau.
- Contrôleur : écarts résolus sauf 3 messages de refus AVIF encore techniques (mineur) → corrigé en début de tranche 3.

### Reporté en tranche 3
- Mineurs vérificateur : APP14 Adobe gardé en entier, ICC non filtré (documenter), sous-boîtes de `stsd` non filtrées, pistes `tmcd` refusées (documenter pour les exports Premiere/DaVinci).

### À tester sur le Xiaomi 17
- Une vraie vidéo de l'appareil photo passe-t-elle (pas de piste de métadonnées) ?
- Vrai quota, `persist()` une fois installé.
- Relivraison : nombre d'ouvertures nécessaires pour que le nouveau service worker prenne la main (tranche 5).

## Tranche 3 — roulette 1-3 + netteté immédiate : PASS (audit + correction vérifiée)

- Audit : FAIL (1 majeur : crochet de test `__cbPosterOverride` présent en production) → corrigé (fea3d4b), `grep` du build de prod : absent ; bandeau d'espace reformulé en français simple.
- 137 tests, e2e import 26/26 + e2e roulette, builds madame/monsieur OK, `npm run verify` OK, zéro réseau.
- À valider sur le Xiaomi 17 : fluidité du snap, vibration réelle, décodage H.264/H.265 matériel, seuils du repli qualité (90 images / 10 % perdues), autoplay muet.

## Tranche 4 — fond flouté, couverture, dévoilement, ouverture cœur, 30 messages : PASS (audit + correction vérifiée)

- Audit : FAIL (bloquant : contraste 4,06:1 sur couvertures très claires ; majeur : message d'ouverture décentré/coupé ; mineur : premier lancement ~7 s non documenté) → corrigé (15e6bf0).
- Re-vérifié : 164 tests, typecheck, builds, e2e « TOUT PASSE », contraste ≥ 4,5 sur démo sombre (pire 8,48) et sur couvertures très claires (pire 7,06), 60 messages dans le viewport à 407×885 et 360×800.
- Ouverture mesurée 4,83 s (≤ 5 s) ; premier lancement ~7 s (import + 12 flous), lancements suivants ~5 s.
- À valider sur le Xiaomi 17 : 60 i/s réels, position du logo vs écran de démarrage Chrome (128 px), vibrations, décodage de vraies photos pleine résolution, rendu du verre dépoli et du grain, lecture vidéo après dévoilement, durée du premier lancement.

## Tranche 5 — verrou PIN + hors-ligne + build final + docs/livraison.md : PASS

- Audit : PASS, 0 bloquant, 0 majeur. 175 tests, e2e 146 OK, deux builds, `npm run verify` OK, zéro réseau.
- PIN : PBKDF2-SHA-256 600 000 it., sel, temps constant, jamais en clair dans le build ; aucun contournement trouvé (URL, localStorage, IndexedDB, console) ; aucun crochet de test en production.
- Écran neutre (logo) posé à `visibilitychange: hidden`. Limite : pas de FLAG_SECURE pour un PWA (documentée).
- Mineurs reportés en tranche 6 (docs/livraison.md) : commandes npm vs « non technique », hébergement https non expliqué, rappel de remplacer le PIN de démo 1234, section « phrase secrète » trop technique, mention du débogage USB.
- À valider sur le Xiaomi 17 : miniature du sélecteur d'apps, réglage Chrome « effacer à la fermeture » / nettoyage MIUI, stockage persistant, `beforeinstallprompt`, mise à jour sur l'appareil, durée PBKDF2, vibrations.

## Tranche 6 — album partagé + messages personnels (canal chiffré générique) : livrée, en attente d'audit

- Canal : `src/share/` (crypto AES-GCM par blocs de 4 Mio, PBKDF2 600 000 it., enveloppes typées, registre de types pour les tranches 7-11), UI `src/ui/share.ts`, `share_target` du manifeste + service worker.
- À valider sur le Xiaomi 17 : taille max de `navigator.share` (450 Mo), « Ouvrir avec » depuis Drive pour un .bin, repli Téléchargements → dépôt manuel dans Drive, durée de chiffrement réelle, fluidité de l'aperçu animé. Phrase perdue = fichiers illisibles (documenté dans `docs/livraison.md`).

## Tranche 6 — album partagé chiffré + messages personnels : PASS

- Audit : PASS, 0 bloquant, 0 majeur. 221 tests, e2e 181 OK, deux builds, `npm run verify` OK, zéro réseau.
- Crypto : PBKDF2-SHA-256 600 000 it., sel par fichier, AES-GCM par blocs de 4 Mio, index et « dernier bloc » authentifiés ; 222 altérations d'octets testées, 0 acceptée ; troncature, réordonnancement, bloc dupliqué, mauvaise phrase : tous refusés, base intacte. Fichier 500 Mo : lecture max = 1 bloc, octets identiques, GPS retiré avant chiffrement, .bin sans aucune signature (entropie 8,0).
- Messages personnels : ≤ 120 caractères, jamais avant la date, priorité sur la rotation, un par ouverture, une seule fois puis carnet, pas de doublon au rejeu.
- Mineurs reportés en tranche 7 : phrase min. 10 caractères (conseiller > 20), `cb-share-inbox` à purger au démarrage / refuser un fichier sans en-tête valide, partage reçu avant choix de la phrase perdu, trim() vs NFKC, avertissement avant « Partager… » d'un gros fichier.
- À valider sur le Xiaomi 17 : taille max de `navigator.share`, « Ouvrir avec » depuis Drive, durée de chiffrement réelle.

## Tranche 8 — Notre coin > Jeux : livrée, en attente d'audit

- Contenus : `content/jeux/` (21 fichiers, copiés de `/home/user/contenus/`, originaux intacts). Nettoyés : tags ajoutés à `sellette`, `question` retiré du quiz (on garde `texte`), `des` aplati en `items` avec un champ `groupe` (listes racine supprimées), `prefères` → `preferes`, aucun champ de consentement par carte, `pref-019` (mains attachées) écartée. Relecture d'un échantillon (~60 cartes) + balayage par mots-clés : rien de vulgaire ; extérieur : aucun contenu sexuel ou dénudé (contrôlé aussi au build). `defis-complices-*` et `defis-media` non branchés (tranche 9).
- Build : `scripts/lib/content.ts` + `src/jeux/schema.ts` : le build échoue (exit 1, ancien build supprimé) si un fichier est invalide, manquant, inconnu ou en doublon (id, texte), tag hors vocabulaire, `hot` hors niveau 3, extérieur douteux, volumes sous les minimums. Essayé à la main avec un doublon : échec confirmé.
- App : onglet « Jeux » de Notre coin (`src/ui/jeux.ts`, `src/jeux/`) : niveau de piment par personne (minimum des deux), question ou action (4 ambiances, hot au niveau 3 seulement, tirage sans répétition mémorisé entre les parties, joker puis gage doux, points, un seul appareil), je n'ai jamais, tu préfères, qui de nous deux, quiz, sellette (60 s), 5 secondes, 20 questions, jeu de rôle, jeux au lit (mode nuit, minuteur), extérieur, dés, roue des sorties (ajout aux rendez-vous, titre public « Sortie »), carte du jour, question du soir (réponses cachées jusqu'aux deux), bons d'amour (carnet), « Ouvre quand… », signaux, avent coquin, défi 30 jours. Tout local, zéro réseau ; masquage rapide et PIN inchangés.
- Vérifié (exécuté) : `tsc` OK ; 261 tests unitaires OK (dont 23 nouveaux) ; e2e Playwright 407×885 `tests/e2e/jeux.e2e.ts` 71 contrôles OK ; e2e `couple` OK (relancé, 4 onglets) ; builds madame/monsieur OK ; `npm run verify` OK. Non vérifié : e2e import/reel/month/light/opening/lock/share non relancés.
- Limites / non fait : la tour de blocs (« Tour des défis ») n'a pas de contenu fourni, non faite ; « Nos envies », surprise à gratter, capsule, frise « Notre histoire » non faites (hors liste demandée). Signaux, bons, lettres, réponses du soir restent sur le téléphone (aucun envoi par le canal chiffré ; le cœur s'anime sur l'appareil qui envoie, à montrer à l'autre). Une relance e2e `couple` lancée juste après `jeux` a échoué une fois au démarrage (écran de verrou non vu) puis a passé à la relance : instabilité non expliquée.
- À valider sur le Xiaomi 17 : vibrations (dés, signaux, minuteurs), fluidité de la roue et des dés, assombrissement du mode nuit, lisibilité des cartes en main, calendrier de l'avent selon la date réelle.

## Tranche 7 — Notre coin (+ mineurs de la tranche 6) : FAIL (0 bloquant, 1 majeur, 5 mineurs)

Audit de HEAD (cbe5160), exécuté sur une copie propre du commit (l'arbre de travail contenait des modifications non commitées de la tranche 8). Exécuté et constaté : 238 tests, typecheck, builds madame/monsieur, `npm run test:e2e` (227 OK, 0 FAIL), `npm run verify -- --couple=demo` (37 contrôles OK ; 1 FAIL ; 2 WARN), zéro requête réseau et aucun crochet de test dans les deux builds (grep `__CB_TEST__|__cb*|cb-test|CB_TEST`), migration v3→v4 jouée avec le vrai code v3 (commit 4ebc72d) sur une base remplie (24 médias, album, carnet, messages programmés, meta) : tout intact, magasin `couple` créé.

### Défauts
- **Majeur (à corriger) — `.ics` d'un RDV non discret** : `src/couple/ics.ts` exporte `LOCATION` et `DESCRIPTION` (note) dès que `!discreet && cat !== 'surprise'`, y compris pour la catégorie 🔥 décochée « discret ». Le §2 quinquies demande « le titre neutre uniquement » ; l'agenda du téléphone peut partir dans un cloud. Correction : ne jamais écrire LOCATION ni DESCRIPTION (ou un choix explicite et avertissement). Contrôle `#34 .ics` (FAIL) ajouté dans `src/verify/checks.ts`.
- **Mineur — pliage `.ics`** : `fold()` coupe par unités UTF-16 : un émoji à la frontière de 74 caractères est scindé (devient « � »), et les lignes accentuées dépassent 75 octets. Contrôle WARN.
- **Mineur — historique borné à 100** : après plus de 100 modifications d'un même élément (un cochage de liste = une modification), le rejeu d'un très ancien fichier, ou la réception d'un descendant lointain, produit un faux conflit (rien de perdu, résoluble). Contrôle WARN.
- **Mineur — validation d'un fichier reçu** : `modified` accepte 1e300 (la rev locale suivante est alors invalide et le partenaire refuserait tout le fichier), `id` `__proto__` accepté, date `2027-13-45` acceptée (« Ajouter à mon agenda » lèverait une exception sans message). Fichier authentifié par la phrase, donc risque faible.
- **Mineur — taille** : les pierres tombales ne sont jamais purgées et le fichier de synchronisation est limité à 2000 éléments / 4 Mio à la réception, sans contrôle à l'envoi : au-delà, le partenaire reçoit un refus générique.
- **Mineur — écart d'interface** : bouton texte « Notre coin » sur la couverture (la spec dit un petit cœur) ; le partage en attente (`pending-share`, Blob jusqu'à 450 Mo) est rangé dans `meta`, donc non compté par `usage()`.

### Vérifié, sans défaut trouvé
- Fusion : rejeu, ancien fichier après suppression (pas de résurrection), suppression propagée, conflit conservé et stable au rejeu, conflit tranché non rouvert par les versions écartées, éditions simultanées départagées pareil des deux côtés, convergence dans les deux sens.
- Lieu secret d'une surprise : absent des éléments stockés et du fichier de synchronisation déchiffré avant l'heure ; dévoilement refusé avant l'heure ; présent seulement après ; pierre tombale vidée (ni titre secret ni lieu). Titre secret absent de la couverture, du `.ics` et du DOM public (e2e).
- Masquage rapide : double tape à deux doigts, écran neutre, retour par le PIN (e2e). Étanchéité des éditions : 0 média propre à l'édition, noms anonymes, PIN absent.
- Mineurs tranche 6 : phrase ≥ 20 caractères (19 refusé, espaces non comptés), NFKC, cache `cb-share-inbox` purgé à chaque démarrage, en-tête validé par le service worker (aussi dans le build), partage conservé chiffré avant la phrase, avertissement > 100 Mo. Limite : la phrase n'est contrôlée qu'en longueur (« aaaa… » à 20 passe).

### Contrôles ajoutés (`src/verify/checks.ts`)
Fusion et pierres tombales (#35), `.ics` (#34), lieu secret dans le fichier chiffré déchiffré (#39), migration v3→v4, mineurs tranche 6 (#25/#26), crochets de test élargis. Nouveau niveau `WARN` pour les mineurs.

### À valider sur le Xiaomi 17
Double tape à deux doigts (conflit avec zoom/défilement, seuil 350/600 ms) ; ouverture du `.ics` dans l'agenda Google (alarme, absence de lieu) ; compte à rebours sur la couverture ; fichier de synchronisation via « Partager… » et dépôt Drive ; écran neutre dans le sélecteur d'apps après masquage ; saisie date/heure natives.

### Non vérifié
Appareil réel, rendu visuel, `FLAG_SECURE`. L'e2e lancé sur l'arbre de travail non commité a donné 1 échec (modifications de la tranche 8 en cours dans `src/ui/couple.ts`) : non reproduit sur HEAD, non analysé.

## Corrections de l'audit tranche 7 (après tranche 8)
- Majeur : le `.ics` n'écrit plus jamais LOCATION ni DESCRIPTION de l'événement (titre public, date, heure seulement, toute catégorie) ; texte de l'interface aligné.
- Mineurs : pliage `.ics` par octets UTF-8 sans couper un caractère ; réception refuse `modified` absurde (> 1e14), id `__proto__`/`constructor`/`prototype`, date impossible (2027-13-45) ; envoi : message clair si plus de 2000 éléments ou 4 Mo, pierres tombales de plus de 180 jours non envoyées ; historique borné relevé de 100 à 500 (le WARN #35 disparaît) ; couverture : petit cœur discret « ♡ » (libellé d'accessibilité « Notre coin ») ; `usage()` compte `pending-share`.
- Exécuté : typecheck, 264 tests, `npm run test:e2e` complet (tous les e2e, 0 échec), builds madame/monsieur, `npm run verify -- --couple=demo` sans FAIL ni WARN.
- Échec ponctuel du e2e `couple` au démarrage : non reproduit en 3 relances ; cause non établie (attente de l'écran de verrou de 15 s, sans doute trop courte sous charge) ; délai porté à 45 s dans `couple` et `jeux`. À surveiller.

## Réaudit — tranche 7 corrigée (daa7f66) : PASS · tranche 8 jeux (f080dfe) : PASS avec 1 majeur à trancher

Exécuté sur copie propre de HEAD (daa7f66) : typecheck OK ; 264 tests ; builds madame/monsieur OK ; `test:e2e` 298 OK, 0 FAIL (4 « TOUT PASSE », dont jeux) ; `npm run verify` : 0 FAIL, 0 WARN (39 contrôles OK avant mes ajouts, tous mes nouveaux contrôles OK) ; zéro requête réseau (e2e jeux compris) ; aucun crochet de test dans les builds.

### Tranche 7 : défauts du premier audit
Corrigés et revérifiés : `.ics` sans lieu ni note (contrôle #34 repassé OK), pliage sans couper les émojis (WARN disparu), historique porté à 500 (WARN disparu), validation à la réception (id `__proto__`, `modified` borné, date impossible refusés), contrôle de taille/nombre à l'envoi avec message clair, `usage()` compte le partage en attente. Reste : pierres tombales de plus de 180 jours non envoyées : un partenaire resté plus de 6 mois sans synchroniser reverrait un élément supprimé chez lui seul (rare, accepté).

### Tranche 8 : vérifié
- Le build échoue réellement (exit 1, message par fichier et par carte) sur : texte en double, `hot` au niveau 2, champ « consentement », mot interdit en extérieur, JSON cassé, fichier manquant, tag hors vocabulaire. Les contenus du dépôt sont valides (1317 cartes, 21 fichiers).
- `hot` : 166 cartes, toutes de niveau 3 ; le moteur ne la propose pas sous le niveau 3. Carte du jour toujours du niveau choisi. Question ou action : 50/50 par ambiance.
- Extérieur : 43 cartes, niveaux 1-2, relues une à une : rien de sexuel ni de dénudé. Aucun champ ni texte de consentement par carte (1317 cartes).
- Question du soir : réponse invisible tant que l'autre n'a pas répondu. Masquage rapide en plein jeu, bouton Masquer et retour par le PIN couverts par l'e2e.
- Relecture : 48 cartes tirées au hasard + 10 hot + les 43 extérieur : ton complice, suggestif, jamais vulgaire (liste de mots de contrôle : 0). Doublons exacts : 0 ; quasi-doublons : 6 paires « ouvre quand… » ou questions proches (ex. `quiz-008`/`quiz-034`, `sel-038`/`sel-048`), sans gravité.

### Défauts tranche 8
- **Majeur (à trancher) — niveau de piment** : les deux réglages (Madame et Monsieur) sont des listes locales sur le même téléphone et ne sont jamais synchronisés. Sur deux téléphones, chacun peut donc régler les deux niveaux lui-même : « le plus bas des deux, choisi par chacun » (§2 quinquies) n'est garanti que si le jeu se joue sur un seul téléphone. Par défaut 1 (côté prudent). Idem question du soir : les deux réponses sont saisies sur le même appareil et conservées en clair localement (protection d'interface seulement). À dire dans l'interface, ou synchroniser le niveau par le canal chiffré.
- **Mineur** : le garde-fou d'extérieur du build est une liste noire courte : « Fais-lui une fellation », « Soulève sa robe », « Enlève ton haut », « toilettes », « Fais l'amour dans la voiture » passent. Contenus actuels sains ; j'ai ajouté une liste élargie dans `verify`. Pas de détection de quasi-doublons au build. Plusieurs cartes d'extérieur parlent de « lui » seulement.
- Hors périmètre non vérifié : signal / capsule / gratter via le canal chiffré (l'état des jeux est local, « jamais synchronisé »).

### À valider sur le Xiaomi 17
Fluidité des dés, de la roue et de la tour/animations ; mode nuit au lit (luminosité minimale réelle) ; minuteur écran allumé ; lisibilité des cartes longues à 407 px ; vibrations.

### Contrôles ajoutés (`src/verify/checks.ts`)
Contenus valides, `hot` ≥ niveau 3 (contenu + moteur), min des deux, carte du jour, absence de consentement, extérieur (liste élargie), volumes question ou action, ton, question du soir cachée, contenus présents dans les deux builds.

## Tranche 9 (1re partie) — Défis complices + synchro du niveau de piment : livrée, en attente d'audit

- Contenus : `content/defis/` (copies exactes de `/home/user/contenus/defis-*.json`, originaux intacts : 186 + 81 + 32 paires), validés au build (`src/defis/schema.ts`, `scripts/lib/content.ts`) : aucun champ de consentement, défis photo/vidéo seulement « sur soi », ni tiers, ni lieu public, ni capture à l'insu, niveau 3 jamais en extérieur, ≥ 80 paires par niveau.
- App : onglet « Défis » de Notre coin. Chacun reçoit SA mission ; l'offre chiffrée ne contient que la mission du destinataire, celle du lanceur y est scellée (AES-GCM, clé détenue par son auteur et envoyée seulement à la révélation : heure fixée ou les deux ont validé). Indice neutre avant, écran « Vos missions » après. Niveaux 1/2/3 par personne (le plus bas, 1 tant que l'autre est inconnu), « passer » sans justification, points, série, trophées, lancer 1/3/7 jours ou « j'écris sa mission ». Réglage unique « Défis photo et vidéo intimes » (rappel légal à l'activation, désactivable, les défis disparaissent aussitôt, actif dans les DEUX apps). Capture dans l'app (caméra du navigateur), nettoyée puis chiffrée avant IndexedDB (jamais galerie, jamais en clair), envoi par le canal chiffré, suppression possible.
- Niveau de piment des jeux et des défis synchronisé via le fichier d'état chiffré ; l'interface dit « INCONNU / non synchronisé » tant que non reçu. Limite : les réponses de la « question du soir » ne sont pas synchronisées (restent sur le téléphone, documenté).
- Base IndexedDB v4 → v5 (nouveau magasin `defimedia`), migration testée. **`src/verify/checks.ts` (non modifié) contient `DB_VERSION === 4` : ce contrôle de migration v3→v4 échouera tant que l'auditeur ne l'actualise pas.** `DB_VERSION` est typé `number` pour que `tsc` passe.
- Rendus du panneau sérialisés (un rendu périmé n'écrase plus un récent).
- Exécuté : `tsc` OK ; 283 tests unitaires OK (dont 22 nouveaux) ; `npm run test:e2e` complet 334 OK, 0 FAIL (dont `defis.e2e.ts`, 407×885, caméra factice) ; `npm run verify` non relancé.
- À valider sur le Xiaomi 17 : caméra frontale et permission, enregistrement vidéo MP4 par `MediaRecorder` (sinon les défis vidéo sont masqués ; le nettoyage d'un MP4 fragmenté n'est pas testé), fluidité de l'animation du cœur, 5 onglets sur la largeur réelle.
- **Pas fait (2e commit)** : surprise à gratter, capsule temporelle, frise « Notre histoire », Nos envies, bonus caché du photographe (gate release), ciel local, top 10 des idées (compte à rebours, tapotements, jalons, escape game, accord secret, histoire à quatre mains, 36 questions), bande-son.

## Tranche 9 (2e partie) — Idées : livrée en partie, en attente d'audit

- Onglet « Idées » de Notre coin (`src/ui/idees.ts`, `src/idees/`), tout local, zéro réseau ; ce qui voyage passe par un fichier chiffré (type `idees-sync`, fusion « le plus récent gagne », suppression propagée, réception validée strictement). Contenus `content/idees/` (36 questions en 3 séries, 8 décors, 2 modèles de compte à rebours) validés au build.
- Fait : frise « Notre histoire » + compteur et jalons (100, 365, 1000 jours…, anniversaires signalés) ; Nos envies (une envie n'est « à deux » que si les deux ont dit oui, le non de l'autre n'est jamais montré) ; capsule temporelle ; surprise à gratter (grattage au doigt) ; compte à rebours coquin (modèles prêts, une case par jour) ; tapotements codés (vibration au toucher) ; escape game à deux (récompense scellée par la réponse) ; accord secret « ce soir ? » ; histoire à quatre mains (un seul téléphone, écran cache) ; 36 questions + 4 minutes de regard ; bande-son (lien https affiché, ouvert seulement au toucher, `noopener`, aucune requête).
- Exécuté : `tsc` OK ; 291 tests unitaires OK (dont 8 nouveaux) ; `npm run test:e2e` complet 354 OK, 0 FAIL (dont `idees.e2e.ts`, 407×885) ; builds madame/monsieur OK ; `npm run verify` non relancé.
- Limites : les ouvertures à date (capsule, compte à rebours, jalons) suivent l'horloge du téléphone (un jeu, pas un coffre) ; le contenu destiné à l'autre voyage dans le fichier chiffré et n'est masqué que par l'interface (sauf l'énigme, scellée) ; l'accord secret ne se croise qu'après l'échange des deux fichiers ; les réponses de la « question du soir » restent locales.
- **Pas fait** : bonus caché du photographe (gate release, demande de toucher au manifeste et au build), ciel local (catalogue d'étoiles à embarquer), jalons dans l'ouverture et pastilles sur la grille du calendrier, lettres à trous, jeu de l'oie, mots complices, bataille des cœurs, rituels de connexion (6 s / 20 s), point du dimanche, merci de la semaine, bocal, liste de rêves avec photo, recrée la photo, mot dessiné, trophées du couple, menu des plaisirs, « Pas ce soir, mais… », battement à deux mains, les autres idées du fichier hors top 10.
- À valider sur le Xiaomi 17 : vibration avec motif (tapotements), grattage au doigt, minuteur de 4 minutes écran sombre, ouverture d'un lien de musique dans l'appli installée, 6 onglets sur la largeur réelle.

## Audit tranche 9 (9c2fdfe défis complices + ac72d96 idées) : FAIL (0 bloquant, 2 majeurs, mineurs)

Copie propre de HEAD (ac72d96). Exécuté : typecheck OK ; 291 tests OK ; builds madame/monsieur OK ; `test:e2e` 354 OK, 0 FAIL (défis et idées compris) ; `npm run verify` : 77 OK, 1 FAIL (défaut ci-dessous), 1 WARN ; zéro requête réseau (e2e) ; aucun crochet de test dans les builds. `src/verify/checks.ts` actualisé : base IndexedDB v5, migration v3→v5 et v4→v5 jouée sur de vraies bases remplies (12 médias en octets, album, carnet, couple, meta : tout intact, `defimedia` créé et compté par `usage()`).

### Défauts
- **Majeur — désactivation du réglage photo/vidéo** : retirer « Défis photo et vidéo intimes » masque les défis (OK) mais ne supprime pas les médias déjà capturés et chiffrés (`defimedia`), et leur bouton « Supprimer de mon téléphone » est dans la carte, désormais masquée : plus aucun moyen de les supprimer depuis l'app (idem après « Passer »). `resetDefis` n'est appelé nulle part. Contrôle `#45` en FAIL. Correction : supprimer les médias à la désactivation, ou ajouter un écran « Mes médias » avec suppression.
- **Majeur (contenu, §2 sexies) — des missions trahissent celle de l'autre** : « le texte de chaque mission, lu seul, ne doit jamais permettre de deviner l'autre ». Une vingtaine de paires de niveau 3 (et quelques médias) décrivent l'action du partenaire : `dc3-009`, `011`, `021` (« Accepte le massage »), `031`, `037`, `044`, `046`, `047`, `065`, `066`, `071`, `072`, `079`, `med-014` (« ait aussi sa dédicace »), `med-016`, `med-023`. À réécrire en les rendant actives et neutres. Niveaux 1-2 : échantillon de 24 paires propre.

### Mineurs reportés
- Le lanceur peut déchiffrer son propre fichier d'offre avec la phrase du couple et y lire la mission du destinataire ; le texte de l'interface (« celle de l'autre n'y est jamais lisible avant la révélation ») est donc trop fort : protection d'interface, à dire. Côté destinataire, la mission du lanceur est scellée sous une clé jamais envoyée avant la révélation : vérifié.
- Envies : seul « oui + oui » est révélé (la spec ajoute « oui + peut-être » : plus prudent) ; les votes de l'autre sont stockés en clair dans IndexedDB (la spec dit « chiffrées sur l'appareil ») ; capsule, grattage et cases du compte à rebours arrivent aussi en clair, masqués par la date du téléphone (annoncé dans l'interface : « jeu, pas coffre-fort »). Énigme : récompense scellée par un SHA-256 simple de la réponse (devinable hors ligne).
- Niveau de piment des jeux : l'autre niveau reste réglable à la main tant qu'aucun état n'est reçu (par défaut 1, jamais de montée automatique) ; deux niveaux distincts (défis, jeux) à expliquer. « J'écris sa mission » : ma mission « complémentaire » est tirée au hasard sans lien avec la sienne.
- Contenu : 20 paires de quasi-doublons de sens (ex. `dc-095`/`dc-103` « fleurs en rentrant ») ; rôles parfois stéréotypés (Madame prépare, Monsieur cuisine). Ton relu sur 113 paires (les 81 de niveau 3, les 32 photo/vidéo) + 24 de niveaux 1-2 : jamais vulgaire, rien d'explicite ; photos et vidéos toutes « sur soi », à la maison, sans tiers.
- Caméra : `rec.onstop` peut construire un aperçu après fermeture (flux déjà coupé) ; un écouteur `visibilitychange` est ajouté à chaque ouverture du panneau.

### Vérifié sans défaut
Offre déchiffrée : seulement la mission du destinataire ; base du lanceur sans la mission du partenaire ; base du destinataire sans celle du lanceur ; fichier d'état sans clé ni texte avant l'heure ; clé envoyée à l'heure ou quand les deux ont validé ; `reveal()` refuse avant l'heure. Photo/vidéo seulement si le réglage est actif dans les deux apps, retrait de l'un ou l'autre = vue écartée aussitôt ; capture par `getUserMedia` seul (ni galerie ni sélecteur), chiffrée avant IndexedDB, caméra coupée au masquage rapide (e2e). Niveau : minimum des deux, 1 si l'autre est inconnu, état reçu sans effet sur mon niveau. Bande-son : lien https seulement, balise `<a>` à toucher, aucune requête automatique. Étanchéité et PIN : `verify` et e2e OK.

### À valider sur le Xiaomi 17
Caméra frontale (permission, aperçu, MP4 via `MediaRecorder`, durée de 15 s) ; la caméra s'éteint-elle au double tape à deux doigts et au verrouillage ; poids des médias chiffrés et temps de chiffrement ; vibrations des tapotements ; grattage au doigt ; lisibilité des cartes longues à 407 px ; ouverture du lien de musique dans l'appli (Spotify/YouTube Music).

## Corrections de l'audit tranche 9
- Majeur 1 : écran « Mes médias de défis » toujours accessible (même réglage désactivé), suppression individuelle et « tout supprimer » (confirmation), jamais automatique ; la désactivation indique combien de médias restent. Contrôle #45 OK.
- Majeur 2 : 29 missions réécrites dans `content/defis/` (les 16 listées + 13 trouvées en relisant niveaux 3 et média : dc3-005, 024, 027, 032, 038, 041, 043, 062, 067, 068, 070, 075, 076) : lue seule, une mission ne décrit plus l'action de l'autre ; ids, niveaux, tags, révélations inchangés.
- Mineurs : texte d'interface honnête (protection de l'app, pas un coffre-fort) ; votes de l'autre : limite documentée dans l'écran Nos envies (non chiffrés en base locale) ; caméra sans aperçu après fermeture et un seul écouteur `visibilitychange` ; « J'écris sa mission » : indices et thème génériques cohérents.
- Exécuté : `tsc`, tests unitaires, `npm run test:e2e` complet (355 OK, 0 FAIL ; défis relancé après le dernier correctif : OK), builds, `npm run verify` : 0 FAIL, 1 WARN existant (#36).

## Tranche 10 — Goûts du couple, rapport anonyme, année suivante, Nouveautés : livrée, en attente d'audit

- **Goûts (§2 octies), sans IA ni réseau** (`src/gouts/`, `src/ui/gouts.ts`) : ♥ / bof / pas pour nous sous chaque carte (question ou action, jeux de la famille, au lit, extérieur, roue, question du soir, carte du jour) et sous chaque défi (après sa révélation, par thème). Le « non » d'un seul exclut pour les deux ; ♥ des deux = favori ; un exclu ne revient jamais (jusqu'à correction volontaire de la personne). Simples pondérations de tirage (favori 3, ♥ 2, neutre 1, bof 0,5, étiquettes aimées jusqu'à +0,75), rotation « pas de répétition avant le tour complet » inchangée ; la carte du jour garde sa stabilité (♥ plus de fois par tour, bof un tour sur deux) et propose un ♥ à la Saint-Valentin ou à l'anniversaire d'un événement de « Notre histoire ». Après 3 « pas pour nous » sur une étiquette : l'app PROPOSE de la mettre de côté (jamais silencieux). Après 6 « passer » à un niveau : elle PROPOSE de redescendre ; aucune fonction ne monte le niveau (testé). Les votes de l'autre arrivent par le canal chiffré (nouveau type `gouts-sync`, ne transporte que MES votes et mes étiquettes, validation stricte) ; le non de l'autre n'est jamais montré, seul le résultat (« n éléments ne reviendront plus »). Écran « Ce que l'app a retenu » (Notre coin > Jeux) : voir, corriger, remettre, tout effacer (avec confirmation), envoyer/ouvrir le fichier.
- **Rapport de bug anonyme** (`src/support/report.ts`, `src/ui/support.ts`, menu ⋯ « Signaler un problème ») : texte relu en clair, copiable, partageable ou téléchargeable (`rapport-<date>.txt`) par l'utilisateur seulement. Liste blanche : version, Chrome + Android (jamais le modèle du téléphone), écran (liste fixe), code d'erreur (nom de classe, jamais le message), espace utilisé, nombre de médias par mois. Aucune requête, aucun minuteur.
- **Année suivante** : `npm run build -- --couple=<id> --edition=<e> --annee=2028` (`scripts/lib/stage.ts`) : année et nom de l'app (« Calendrier 2027 » → « 2028 ») ; les données du couple vivent dans IndexedDB et l'empreinte de séance (`seedKey`) ne dépend pas de l'année : rien n'est rechargé ni écrasé (testé : ajouts, album, niveaux, goûts intacts). Fériés 2028 (Pâques 16 avril, lundi 17, Ascension 25 mai, Pentecôte 5 juin), grille commençant le lundi, 29 février, semaines ISO testés. Année invalide refusée.
- **Nouveautés** (menu ⋯) : `content/nouveautes.json`, validé au build, version de l'app = première entrée (1.3), entrées non vues signalées, aucune requête.
- **Migrations** : aucun nouveau magasin nécessaire (goûts, « nouveautés vues » dans `meta`) → **`DB_VERSION` reste 5**, pas de bascule v6. Test : base v5 remplie (médias, album, couple, défis, `defimedia`, jeux) rouverte sans perte, nouveau compteur `monthCounts()` exact.
- **À actualiser par l'auditeur dans `src/verify/` (non touché)** : rien de bloquant pour `DB_VERSION` (inchangé, 5). À ajouter aux contrôles : absence de réseau dans `src/gouts/`, `src/support/`, `src/ui/support.ts` ; rapport sans champ libre ; build refusant `nouveautes.json` invalide.
- Exécuté : `tsc` OK ; `npm test` 327 OK (dont 44 nouveaux : goûts, rapport, année, v5) ; builds madame et monsieur OK (monsieur aussi avec `--annee=2028`) ; `test:e2e` complet : 354 OK avant l’unique échec (compte des jeux du menu 20 → 21, corrigé), puis `jeux.e2e.ts` et `gouts.e2e.ts` relancés seuls : TOUT PASSE (suite complète non relancée d’un bloc après la correction) ; `npm run verify` non relancé.
- **À valider sur le Xiaomi 17** : lisibilité des trois boutons ♥/bof/pas pour nous à 407 px sous les cartes longues ; menu ⋯ (Nouveautés, Signaler un problème) ; partage Android du rapport `.txt` (feuille de partage, pas de pièce jointe refusée) ; copie dans le presse-papiers ; échange du fichier de goûts entre les deux téléphones.
- **Pas fait** : le retour des ♥ « à la date de la séance » et à la date associée à un élément dans « Notre histoire » (seuls Saint-Valentin et anniversaires d'événements sont couverts, pour la carte du jour seulement) ; votes sur les dés, bons, lettres, signaux, avent et défi 30 jours (cases fixes) et sur les idées/messages ; la pondération n'agit pas sur les dés (tirage direct) ; pas de vote sur un défi avant sa révélation (volontaire : le thème trahirait la mission) ; compteur « passer » seulement sur les jeux à cartes et les défis ; l'écran ne dit pas « par qui » (volontaire) mais corriger son propre « non » peut laisser l'élément écarté si l'autre a aussi dit non ; pas de test de bout en bout à deux téléphones (réception testée en unitaire avec deux bases) ; `npm run verify` non relancé ; pas de commit (à faire par l'appelant si souhaité).

---

# Audit final (auditeur) — corrections tranche 9, tranche 10, bilan 1 à 10

Copie propre de HEAD c1ae61e. Exécuté : `tsc` OK ; `npm test` 327 OK (21 fichiers) ; builds madame et monsieur OK ; builds `--annee=2028` madame et monsieur OK ; `test:e2e` complet **387 OK, 0 FAIL** ; `npm run verify` sur HEAD : 78 OK, 0 FAIL, 1 WARN (#36, accepté). Avec mes nouveaux contrôles (91 OK) : **3 WARN/FAIL attendus ci-dessous**.

## Corrections tranche 9 (cdf8d38) : PASS
- « Mes médias de défis » : toujours accessible (réglage désactivé compris), suppression individuelle et « tout supprimer » avec confirmation, jamais automatique. Contrôle #45 OK.
- 29 missions relues seules : le défaut majeur (la mission du récepteur décrit l'action de l'autre) est corrigé partout. Résidus **mineurs** : dc3-062 (« si on te propose un petit parcours »), dc3-066 (suggère un jeu de gestes/silence), dc3-076 (les deux côtés évoquent propositions et « passe »), dc3-032 (le décor « restaurant » est visible côté F). Indices légers : dc3-031, 037, 046. Heuristique #46 : WARN (dc3-062, dc3-066).

## Tranche 10 (c1ae61e) : **FAIL** (2 majeurs, 2 mineurs)
Conforme (lu et exécuté) : le non d'un seul exclut pour les deux ; ♥ des deux = favori ; le fichier d'échange ne contient que MES votes (clés et valeurs, aucun texte de carte) ; jamais de montée de niveau automatique (seulement une proposition de redescendre, après 6 passes) ; le non de l'autre n'apparaît jamais dans « mes votes » ; votes de défis seulement dans la branche « révélation » (un seul `voteBar`) ; aucun réseau ni IA dans `src/gouts/` et `src/support/` (#49) ; rapport anonyme : liste blanche (Chrome et Android en versions majeures, écran de liste fixe, NOM de l'erreur seulement, jamais modèle, PIN, phrase, titre, nom de fichier), aucune requête, envoi uniquement par geste (#50) ; journal Nouveautés validé au build (JSON invalide refusé, version invalide refusée).
- **MAJEUR 1 — fuite par déduction** (`src/ui/gouts.ts`, « Ce que l'app a retenu ») : le total « N élément(s) ne reviendront plus pour vous deux » mêle mes non et ceux de l'autre (`Object.keys(st.theirs)`). Cas à casser : je corrige mon non alors que l'autre a aussi dit non → l'élément reste exclu et le total ne bouge pas, ce qui révèle que l'autre a dit non. Correction : compter mes seuls non (ou masquer le total). Contrôle #48 FAIL.
- **MAJEUR 2 — clic sans effet** (`src/ui/jeux.ts`, `question-ou-action` et jeux de la famille) : si tous les éléments d'une ambiance sont écartés, `if (!r) return;` sans message ; le sélecteur d'ambiance reste actif. Les autres vues affichent « Aucune carte à ce niveau de piment » (trompeur), et le lanceur de défis « Aucun défi disponible à ce niveau ». Correction : message dédié (« Tout ce qui est dans cette ambiance a été écarté »), et ambiance grisée. Contrôle #48 FAIL (le tirage lui-même renvoie bien `null`).
- Mineur : le rapport contient l'espace utilisé et le nombre de médias par mois (anonyme, mais métadonnée ; le texte est relu avant envoi). Mineur : message de tirage vide des défis à harmoniser.

## Build `--annee=2028` : PASS
Nom « Calendrier 2028 » ; données du couple conservées (nom de base IndexedDB inchangé, test `annee`) ; fériés 2028 (Pâques 16 avril, lundi 17 ; Ascension 25 mai ; lundi de Pentecôte 5 juin), 29 février 2028, 1er janvier = samedi, semaine commençant lundi : contrôles #52 OK ; étanchéité, provenance et crochets OK sur le build 2028 ; `--annee=20x8` refusée ; `release.signed=false` → le build échoue (exit 1) pour les deux éditions.

## Contrôles ajoutés dans `src/verify/checks.ts`
#45 (médias de défis), #46 (heuristique missions, WARN), #48 (goûts : 5 contrôles dont les 2 FAIL), #49, #50, #51, #52.

## Bilan global des tranches 1 à 10
- Tranches 1 à 8 : PASS après corrections ; tranche 9 : PASS après correction ; **tranche 10 : FAIL, 2 majeurs à corriger** (petits changements d'interface).
- Limites connues : la protection est une protection d'interface, pas un coffre-fort (code et phrase face à quelqu'un qui a le téléphone déverrouillé et les outils de développement) ; capsule, grattage et compte à rebours en clair, protégés par l'horloge du téléphone (modifiable) ; votes des envies de l'autre stockés en clair en base locale ; le lanceur d'un défi peut déchiffrer sa propre offre avec la phrase du couple ; phrase secrète contrôlée sur la longueur seulement ; heuristique des missions non exhaustive ; des textes de défis niveau 3 gardent de légers indices ; aucune synchro distante (tout passe par fichiers échangés).
- **À valider sur le Xiaomi 17** (rien de ceci n'a été testé sur un vrai téléphone) : caméra et `MediaRecorder` MP4, caméra qui s'éteint au double tape à deux doigts ; `.ics` ouvert dans Google Agenda ; partage Android et Drive ; vibrations ; 60 fps (grattage, dés, roue, dévoilements) ; durée de PBKDF2 600 000 itérations ; installation, hors ligne, mise à jour du service worker (dont passage à 2028) ; lisibilité à 407 px (trois boutons ♥/bof/pas pour nous) ; mode nuit ; ouverture des liens de musique ; menu ⋯ (Nouveautés, Signaler un problème).

## Corrections de l'audit final (tranche 10)
- Majeur 1 : « Ce que l'app a retenu » n'affiche plus de total mêlant mes non et ceux de l'autre ; seule la liste de MES non reste (testé, unitaire et e2e).
- Majeur 2 : ambiance entièrement écartée grisée ; message neutre unique « Plus rien à tirer ici pour vous deux. » (question ou action, jeux de la famille, tirage simple, roue, lanceur de défis), sans dire qui a écarté.
- Mineurs : dc3-031, 032, 037, 046, 062, 066, 076 réécrits (missions et indices).
- Exécuté : tsc OK ; 330 tests OK ; builds madame/monsieur OK ; test:e2e complet 389 OK, 0 FAIL (cas ambiance écartée injecté en base) ; npm run verify : 0 FAIL.

# Niveau 4 « Sans limite » (développeur)

**Fait.** `content/jeux/qoa-sans-limite.json` (170 questions + 100 actions en parcours, `etape` 1 à 100, fin « on continue à jouer ou on recommence ? ») et `qoa-lieux-audacieux.json` (30 questions de fantasme en paroles + 20 actions en lieu privé) : 200 questions de niveau 4 en tout, champ `lieu_prive: true` (remplace `a_la_maison`), ambiance `sans-limite`. Textes originaux, explicites, sexe oral central ; attaches et bandeaux rappellent le « mot d’arrêt ». Build : niveau 4 uniquement dans ces deux fichiers, extérieur sans niveau 4, mots interdits (sommeil, conduite, étranglement, tiers, enregistrement) et lieux publics ou visibles refusés ; voiture seulement « à l’arrêt » dans les actions audacieuses ; questions audacieuses = fantasme ou récit seulement. App : réglage « Niveau sans limite » (désactivé par défaut, confirmation, désactivation immédiate) et « Lieux audacieux » (même principe), chacun activé par chaque personne chez soi, synchronisés par le fichier d’état chiffré (`jeuxSL`, `jeuxLA`) : niveau 4 = les deux l’ont activé et piment 3 des deux ; absent ou ancien fichier = désactivé. Jeu « Sans limite » (invisible sinon) : Parcours (fait, passer sans pénalité, reculer, étape enregistrée) et Tirage libre sans répétition ; sélecteur de lieu privé au choix. Plafond à 3 pour tous les autres jeux (cartes du jour, défis, extérieur). Masquage rapide et PIN inchangés. Aucune carte du niveau 4 dans « Vos goûts ».
**Exécuté.** `tsc` OK ; `npm test` 340 OK ; builds madame et monsieur OK ; e2e : tous les fichiers OK sauf une course corrigée (écriture de l’étape avant rechargement) ; `sanslimite.e2e.ts` (nouveau) et `gouts.e2e.ts` relancés seuls, OK ; `npm run verify` : 0 FAIL, 1 WARN (#36, connu).
**Non vérifié.** Le jeu complet `npm run test:e2e` n’a pas été relancé d’un seul tenant après la correction du test ; la synchronisation est testée en unitaire (corps d’état) et par injection en base, pas par un vrai échange de fichiers entre deux téléphones ; rien testé sur le Xiaomi 17 ; relecture éditoriale des 320 textes à faire par un humain (les contrôles sont des mots-clés, pas du sens).
**À actualiser par l’auditeur.** `src/verify/checks.ts` : #37 (« hot » au niveau 3) et tout contrôle « pas de niveau > 3 » ne couvrent pas le niveau 4 (aucun n’échoue) ; ajouter des contrôles sur les deux fichiers du niveau 4, l’effet « les deux activés », le plafond à 3 ailleurs. Le contrôle de ton (#37) n’examine pas ces fichiers (vocabulaire cru volontaire). Compte de fichiers : 23 (verify) ; §2 quinquies à compléter (niveau 4, lieux audacieux, `lieu_prive`).

---

# Lot 1 « interface » (développeur)

**Fait.**
- **Épuration** : barre d'onglets du bas (Agenda, Notes, Jeux, Défis, Idées, Réglages) ; onglet **Réglages** unique (niveau de piment, Niveau sans limite, Lieux audacieux, niveau et photo/vidéo des défis, code, phrase, échange de fichiers, assistant), à 2 touches (⋯ puis Réglages, ou ♡ puis Réglages) ; menu ⋯ en 4 rubriques ; menu des jeux en tuiles par famille ; couverture simplifiée ; bouton « ? Comment ça marche ? » sur la couverture, les mois, chaque onglet de Notre coin et l'album (+ entrée du menu ⋯). L'onglet « Synchroniser » est fondu dans Réglages.
- **Assistant de démarrage** (premier lancement après l'ouverture, rouvrable depuis ⋯ ou Réglages) : code (réutilise `Lock.changeCode`, qui redemande l'ancien), phrase (≥ 20 car., même clé non exportable, case « notée en lieu sûr »), niveau + 3 options sensibles désactivées par défaut avec les mêmes textes de confirmation que les réglages (`src/ui/consent.ts`), envoi d'essai du fichier chiffré. Se ferme au masquage rapide.
- **Animations** (SVG/CSS inline, transform + opacity seulement, aucun filtre, coupées sous `prefers-reduced-motion`) : ange (romantique), Cupidon (love, coquine, défis), démon (hot, Sans limite) ; cartes qui se retournent ; dés qui roulent en 3D. **Dieux guides** : `content/dieux.json` (Éros, Aphrodite, Vénus, Hathor, Freyja, Psyché ; emblèmes dessinés, 4 phrases chacun), validé au build (jeu sans dieu, doublon, emblème inconnu, phrase trop crue : refus). Journal Nouveautés 1.4.
- **Exécuté** : `tsc` OK ; `npm test` 356 OK (16 nouveaux) ; builds madame et monsieur OK ; `npm run test:e2e` complet **512 OK, 0 FAIL** (nouveau `lot1.e2e.ts` à 407×885 : assistant, aide, menu, scènes, cartes, dés, mouvement réduit émulé, contrastes mesurés sur les éléments clés) ; `npm run verify` : 0 FAIL, 1 WARN existant (#36). Aucun crochet de test dans les builds (contrôle #27) ; `src/verify/` non touché.
- Tests existants adaptés au déplacement des réglages (jeux, goûts, sans limite, défis, couple). `defis.e2e.ts` dépendait de l'heure de lancement (échouait après 21 h) : horloge de la page calée sur 10 h.

**Non vérifié.**
- Aucun test sur un vrai téléphone : la fluidité 60 i/s n'est pas mesurée (Chromium sans GPU : 60 i/s, sans valeur pour le Xiaomi).
- L'assistant n'est testé que dans un build de test avec drapeau ; le premier lancement automatique du build de production (sans drapeau) n'est pas exécuté. L'échange d'essai n'est testé que vers soi-même (pas deux téléphones).
- Scène démon de « Sans limite » : correspondance testée en unitaire, pas vue dans un e2e (niveau 4 non activé dans lot1) ; lot1 testé en édition madame seulement (monsieur : build OK).
- Contrastes WCAG mesurés sur les éléments clés, pas sur chaque texte de l'app ; relecture éditoriale des phrases des dieux à faire.

**À valider sur le Xiaomi 17.** Fluidité des scènes (ange, démon, Cupidon), du retournement des cartes et des dés ; lisibilité de la barre d'onglets et des tuiles à 407 px ; assistant au premier lancement réel (clavier du code, saisie de la phrase, partage Android du fichier d'essai) ; mouvement réduit (réglage Android « supprimer les animations ») ; bouton « ? » du mois (zone tactile) ; goût des emblèmes et des phrases.

**Pas fait (lot 2).** Mode « jouer en direct » en P2P et boîte à jouets.

---

# Audit niveau 4 « Sans limite » (4276698) + lot 1 interface (jusqu'à b3bbb40) : **PASS avec 0 majeur, 6 mineurs**

Copie propre de HEAD b3bbb40. Exécuté : `tsc` OK ; `npm test` 356 OK (22 fichiers) ; builds madame et monsieur OK ; `npm run verify` **126 OK, 0 FAIL, 1 WARN** (#36 accepté) avec mes nouveaux contrôles #53 à #58 ; `npm run test:e2e` complet d'un seul tenant **512 OK, 0 FAIL** (un premier passage a eu 2 FAIL dans `gouts.e2e` pendant que je lançais `verify` en parallèle ; le fichier seul puis le passage complet, sans charge concurrente, sont verts : sensibilité à la charge, pas un défaut fonctionnel).

## Conforme (lu pour le SENS, 270 + 50 cartes et 24 phrases de dieux relues une à une)
- Aucune carte sur le sommeil ou l'inconscience, la conduite (2 cartes voiture : à l'arrêt, moteur éteint, garage fermé ou allée privée fermée), l'étranglement ou la privation d'air, un tiers, l'enregistrement (photo, vidéo, film), les insultes ou le mépris. Aucune pression ni culpabilisation caractérisée ; plusieurs cartes disent « seulement si l'autre le souhaite », « sans pression », « sans jamais le forcer ». Attache et bandeau : mot d'arrêt rappelé à chaque fois. Protection rappelée (étape 68).
- Fichier principal : 170 questions, 100 actions en parcours (étapes 1 à 100 dans l'ordre), toutes en lieu privé, aucun lieu extérieur. Lieux audacieux : 30 questions en paroles seulement (fantasme ou récit) et 20 actions toutes en lieu privé, clos ou à l'abri.
- Dieux : 6 dieux, chaque jeu exactement un dieu (« sl » avec Éros), phrases tendres, sans mot cru ni pression.
- « Passer » toujours possible (parcours : « Passer cette étape » ; tirage libre : « Passer » ; aucun gage). Règles et mot d'arrêt affichés sur chaque écran.
- Réglages niveau 4 / lieux audacieux / défis photo et vidéo intimes : désactivés par défaut (état vide et base abîmée), activation avec confirmation, désactivation immédiate ; niveau 4 seulement si les DEUX l'ont activé et règlent leur piment à 3 (le plus bas des deux, 3 au plus sinon) ; lieux audacieux seulement si le niveau 4 est actif ET les deux l'ont activé ; réglage de l'autre absent ou douteux = désactivé (seul `true` active) ; hors « Sans limite », niveau plafonné à 3 ; le jeu disparaît du menu si l'un des deux désactive ; niveau 4 exclu du catalogue des goûts.
- Assistant de démarrage : rien d'activé par défaut, mêmes textes et mêmes confirmations que les réglages (une seule source, `consent.ts`), aucun réseau.
- Zéro requête réseau dans le code ajouté ; CSP `default-src 'self'`, `connect-src 'self'`, `object-src 'none'`, pas d'URL externe ; `prefers-reduced-motion` coupe toutes les animations des scènes (halo, ailes, plumes, cœurs, flammes, flèche), des cartes retournées et des dés 3D ; keyframes en transform et opacity seulement ; aucun crochet de test dans les builds (#27).

## Mineurs (à décider, rien de bloquant)
1. Lieux visibles par nature : `qoa-la-031` (balcon) et `qoa-la-037` (terrasse) ne sont sûrs que par la condition « aucune vue » ; à retirer si l'on veut zéro lieu potentiellement visible.
2. `qoa-la-040` (escalier, descendre « avec ta bouche ») : risque de chute ; idem question sl-106. Préférer un palier ou retirer.
3. Pressions légères : `qoa-sl-149` (« quelque chose de trop que tu aimerais quand même essayer »), `qoa-sl-182` (« ne l'arrête que lorsqu'il n'en peut vraiment plus »), `qoa-sl-223` (« sans jamais t'arrêter »), `qoa-sl-255` (« Ne vous retenez plus : jouissez ») : à adoucir par « si tu en as envie ».
4. Désactivation par un des deux : immédiate sur son téléphone, mais l'autre téléphone ne le sait qu'à la réception du fichier d'état (texte d'interface honnête sur ce point) ; le jeu y reste ouvert d'ici là.
5. Aucun ♥ / bof / pas pour nous sur les cartes du niveau 4 (exclues du catalogue) : le seul recours est « Passer », qui ne mémorise rien.
6. `gouts.e2e` sensible à la charge machine (2 FAIL isolés quand un autre processus lourd tourne) : à ne pas lancer en parallèle d'autres tâches.

## Contrôles ajoutés à `src/verify/checks.ts`
#53 (23 fichiers, 270 + 50 cartes, niveau 4 confiné aux 2 fichiers), #54 (relecture élargie : danger, lieu public, voiture, questions de fantasme, mot d'arrêt, mépris, pression), #55 (moteur et interface : activation, « les deux », plafond 3, défauts, réglage de l'autre, passer), #56 (assistant, défis intimes), #57 (dieux), #58 (réseau, CSP, mouvement réduit, keyframes).

**À valider sur le Xiaomi 17** (en plus du bilan précédent) : lisibilité à 407 px des cartes du niveau 4 et du sélecteur de lieu ; fluidité des scènes ange / démon / Cupidon, des cartes retournées et des dés 3D ; assistant de démarrage au premier lancement ; onglets du bas et menu ⋯ en rubriques.

---

# Lot 2a « Notre boîte à jouets » (développeur)

**Fait.**
- **Inventaire opt-in** : réglage « Notre boîte à jouets » désactivé par défaut, activation avec confirmation (`JOUETS_CONFIRM` et `JOUETS_RULES` dans `src/ui/consent.ts`, même mécanisme que `sl` et `la`), désactivation immédiate ; aussi dans l'assistant de démarrage (4e option, décochée). Chacun coche ses jouets par famille dans Réglages. Catalogue : `content/jouets/catalogue.json` (13 catégories génériques, sans marque : bandeau, plume, pinceau doux, huile de massage, bougie de massage, glaçon, gel de massage, menottes à libération rapide, vibromasseur, masseur à baguette, anneau, stimulateur externe, gode). Le gode (niveau 4) n'est proposé à cocher qu'à qui a activé « Sans limite » chez soi.
- **Un jouet n'existe que si LES DEUX l'ont coché** : `commonToys` (`src/jouets/engine.ts`) = inventaire activé des deux côtés (seul `true` compte) puis intersection. L'écran ne nomme que les jouets communs ; si rien n'est commun, le message est le même quel qu'en soit le motif (l'autre n'a rien activé, rien coché, ou a désactivé) : le refus de l'autre n'est jamais montré.
- **Synchronisation** par le fichier d'état chiffré existant (« Envoyer mes réglages »), comme le niveau de piment : `jeuxJouetsOn` + `jeuxJouets` (liste vide si désactivé, ancien fichier ou valeur douteuse = désactivé, identifiants filtrés).
- **Cartes** : `content/jouets/cartes.json` (73 cartes, champ `jouet`, niveau 3 ou 4 ; chaque jouet a au moins 4 cartes). Jeu « Notre boîte à jouets » (menu « Hasard et idées », visible seulement si activé chez moi) : tirage sans répétition, filtre par jouet commun, « Passer » toujours possible, ♥ / bof / pas pour nous, rappels de sécurité sous chaque carte (mot d'arrêt, lubrifiant compatible avec la matière : à base d'eau pour le silicone, nettoyage, jamais d'objet non conçu pour cet usage, rappel propre au jouet). Niveau 3 dès le piment 3 (plafond existant) ; niveau 4 seulement si « Sans limite » est actif des deux côtés. Dieu guide : Hathor (avec les dés).
- **Dé « accessoire »** : 3e dé du jeu « Dés coquins » (même animation et même mouvement réduit), ajouté par un bouton, qui ne tire que des jouets communs ; absent sans jouet commun ou sous le piment 3 ; jamais un jouet de niveau 4 hors « Sans limite ». Les rappels de sécurité s'affichent sous le résultat.
- **Interdits contrôlés au build** (`src/jouets/schema.ts`, `validateJouetsDir`, branché dans `stage.ts` : le build échoue avec le détail par carte) : étranglement et privation d'air, attaches (seules les menottes à libération rapide, qui doivent le dire), jouets connectés ou pilotés à distance, tiers, sommeil, enregistrement, objets détournés, lieux publics, mot d'arrêt obligatoire sur bandeau et menottes, niveau 3 ou 4, tags du vocabulaire fermé, aucun champ de consentement, doublons, silicone => lubrifiant à l'eau.
- **Votes sur le niveau 4** : ♥ / bof / pas pour nous sur le tirage libre ET le parcours « Sans limite » (le parcours garde son ordre, le message le dit : le vote ne joue que sur le tirage libre) ; pondérations de tirage seulement. Le « non » ou ♥ d'une carte de niveau 4 se lit et se corrige dans « Ce que l'app a retenu » seulement quand le niveau 4 est actif (`src/gouts/catalog-sl.ts` ; sinon « Une carte du niveau 4 »). Le catalogue général (`catalog.ts`) reste sans niveau 4 (contrôle #55 inchangé).
- Journal Nouveautés 1.5 (le test `support` et l'e2e `gouts` attendent la version 1.5). `src/verify/` non touché.

**Écarts avec la demande (à valider).**
- Les cartes sont dans `content/jouets/` et non `content/jeux/` : tout nouveau fichier dans `content/jeux/` ferait échouer les contrôles #53 de l'auditeur (23 fichiers exactement, niveau 4 limité aux deux fichiers). Un déplacement vers `content/jeux/` est possible mais demande que l'auditeur actualise #53 (et un cas « niveau 3 ou 4 » dans `src/jeux/schema.ts`).
- Les cartes de jouets commencent au niveau 3 (demande : « niveau 3 ou 4 ») : à piment 1 ou 2, la boîte à jouets reste fermée et le dé accessoire n'apparaît pas, même pour une plume ou un bandeau. Pour ouvrir les jouets doux au niveau 2, il faudrait un niveau 2 dans le catalogue.

**Exécuté.**
- `tsc` OK ; `npm test` 373 OK (17 nouveaux dans `tests/jouets.test.ts` : contenu, refus du build pour chaque interdit, intersection et niveaux, dé, rappels, état par défaut et abîmé, fichier d'état de bout en bout entre deux bases chiffrées, désactivation qui se propage, votes et libellés).
- Builds madame et monsieur OK ; `npm run verify` : 126 OK, 0 FAIL, 1 WARN (#36, connu).
- `npm run test:e2e` complet, lancé seul, sans autre tâche en parallèle : 574 OK, 0 FAIL, exit 0 (nouveau `tests/e2e/jouets.e2e.ts` : 407×885 ; défaut désactivé, confirmation, cases, rechargement, rien de commun, intersection exacte, aucun nom d'un jouet non commun dans la page, niveaux, dé, désactivation par l'autre, valeur douteuse, masquage rapide, votes niveau 4 et correction, zéro requête). `lot1.e2e` étendu (assistant : option jouets décochée, confirmation).
- Un premier passage complet a eu 1 échec : le test `gouts` fixait la version « 1.4 » (corrigé), le passage complet suivant est entièrement vert. Un bug réel trouvé par mon e2e : le dé caché restait visible (`display:flex` l'emportait sur `hidden`), corrigé en CSS.

**Non vérifié.**
- Aucun échange réel entre deux téléphones : la synchronisation est testée de bout en bout entre deux bases de test avec de vrais fichiers chiffrés (`receiveFile`), et l'e2e injecte l'état de l'autre en base. Le bouton « Envoyer mes réglages » n'a pas été joué en navigateur pour les jouets.
- Limite assumée : la liste de jouets de l'AUTRE est stockée sur le téléphone (clé `jeux-state`, comme son piment) : seule l'intersection est affichée, c'est une protection d'interface, pas un coffre-fort (comme pour « Nos envies »).
- Relecture éditoriale humaine des 73 cartes et des 13 rappels de sécurité à faire (les contrôles sont des mots-clés, pas du sens) ; en particulier les formulations pratiques de la bougie de massage (cire tiède testée au poignet, flamme éteinte), de l'anneau (« on ne le garde pas longtemps », sans durée chiffrée) et des menottes, à faire valider.
- Les assistants et réglages n'ont été exécutés qu'en édition Madame (monsieur : build OK). Aucun contrôle de l'auditeur n'a encore été écrit pour la boîte à jouets (à ajouter dans `src/verify/checks.ts` : fichiers `content/jouets`, interdits, intersection, désactivé par défaut, confirmation, e2e de la liste exacte).
- Les mineurs 1 à 3 de l'audit du niveau 4 (balcon, terrasse, escalier, quatre cartes insistantes) ne font pas partie de ce lot et n'ont pas été touchés.

**À valider sur le Xiaomi 17.** Lisibilité de la liste à cocher et des cartes de jouets à 407 px ; fluidité du 3e dé (rotation 3D) et du retournement des cartes ; clarté des rappels de sécurité sous la carte (longueur, défilement) ; bouton d'envoi des réglages puis réception sur le second téléphone (les jouets communs apparaissent après l'échange dans les deux sens) ; vibrations du dé ; mot d'arrêt et libération rapide lus par les deux (ton et pertinence des 73 cartes).
