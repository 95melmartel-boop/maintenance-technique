# Livraison au client — guide de remise

Pour la personne qui remet les deux téléphones (un par personne). Les parties 1 à 7 se lisent sans connaître le code ;
les commandes à taper sont regroupées dans l'**annexe « Pour le photographe »** à la fin.
Ce qui n'a pas pu être vérifié sans le vrai téléphone est marqué **« à vérifier sur le Xiaomi 17 »**.

## 1. Avant la remise (à faire chez vous, sur CHAQUE téléphone)

1. **Préparer les deux éditions** (une pour Madame, une pour Monsieur) : voir l'annexe. Madame reçoit les médias de Monsieur et
   inversement ; la préparation refuse toute édition qui contiendrait le média de l'autre personne.
2. **Mettre chaque édition en ligne** à une adresse **https** (une adresse par téléphone). https est obligatoire : sans lui
   Chrome refuse d'installer l'app et de la faire fonctionner hors ligne. N'importe quel hébergement de fichiers statiques
   convient (un simple espace web : il suffit qu'il serve les fichiers du dossier, sans programme à exécuter). Aucune donnée ne
   part ensuite du téléphone : l'adresse sert seulement à charger l'app la première fois, puis à la mettre à jour.
3. **Le piège n°1 de Chrome — vérifier et désactiver sur les DEUX téléphones.**
   Chrome peut être réglé pour **effacer les cookies et données de sites à la fermeture**. Dans ce cas, l'espace de
   stockage du site tombe à environ **300 Mo** et peut être vidé : l'app (et les photos/vidéos ajoutées) devient inutilisable.
   - Chrome → **⋮ → Paramètres → Confidentialité et sécurité → Cookies tiers / Cookies et données de sites**.
   - Désactiver **« Effacer les cookies et les données de sites à la fermeture de toutes les fenêtres »** si l'option existe.
   - Vérifier aussi dans **Paramètres → Applications → Chrome → Stockage** que « Effacer les données » n'est pas programmé
     (téléphones Xiaomi : **Sécurité → Nettoyer / Gestionnaire de batterie** → ne pas inclure Chrome dans le nettoyage automatique).
   - Contrôle final : ouvrir l'app, regarder la ligne en haut : « Place disponible sur ce téléphone » doit annoncer
     plusieurs Go, pas ~300 Mo. **À vérifier sur le Xiaomi 17.**
4. **Installer l'app** : ouvrir l'adresse dans **Chrome** → menu **⋮ → Installer l'application** (ou, dans l'app, bouton
   **⋯ → Installer l'app**, qui n'apparaît que si Chrome la propose). L'icône apparaît sur l'écran d'accueil.
   Toujours l'ouvrir ensuite **depuis cette icône**, pas depuis Chrome.
5. **Premier lancement (connecté à internet, Wi-Fi conseillé)** : l'app charge les photos et vidéos (environ 7 s pour la
   démo, plus avec de vraies vidéos). Laisser faire jusqu'au bout. Ensuite elle fonctionne **sans réseau**.
6. **Régler le code** : saisir le code de livraison, puis le faire changer par le client :
   **⋯ (en haut à droite) → Changer le code** (l'ancien code est demandé, puis le nouveau deux fois).
   Le code choisi reste sur le téléphone et **survit aux mises à jour**.
   **Avant une vraie livraison, remplacer le code de démonstration `1234`** par un autre code dans la configuration
   (voir l'annexe) : un build livré avec `1234` serait ouvert par n'importe qui connaissant le code de la démo.
7. **ACCORDER le stockage persistant** : la ligne du haut doit dire **« Vos médias sont protégés contre l'effacement
   automatique : oui »**. Si elle dit « non » : installer l'app (étape 4), la rouvrir depuis l'icône, accepter si Chrome
   demande une autorisation, puis relancer. Tant que c'est « non », Chrome peut vider les données quand le téléphone manque
   de place. **À vérifier sur le Xiaomi 17** (c'est Chrome qui décide).
8. **Choisir la phrase secrète du couple** (indispensable pour l'album et les messages, voir la partie 3) : sur chaque
   téléphone, **⋯ → Album et messages**, saisir **la même phrase** deux fois, puis **la faire noter par le couple**.
9. **Essai hors ligne** : mode avion → fermer complètement l'app → rouvrir depuis l'icône → code → l'ouverture « cœur »
   et les mois s'affichent. Puis remettre le réseau.

## 2. À dire au client à la remise

- **Téléphone perdu, cassé ou réinitialisé = les médias ajoutés par le client sont perdus.** Les photos/vidéos livrées sont
  refournies à la réinstallation, mais pas celles ajoutées depuis. Conseiller de garder les originaux ailleurs.
- **Code oublié** : impossible de le retrouver. Après 5 erreurs, l'app impose une attente croissante (30 s, 1 min, 2 min…
  jusqu'à 10 min) mais ne s'efface jamais et ne se bloque jamais définitivement. Seule issue : effacer les données du site
  (Chrome → Paramètres du site), ce qui supprime aussi les médias ajoutés. À éviter : bien noter le code.
- **Phrase secrète perdue = fichiers partagés illisibles, sans aucune récupération** (ni vous ni personne ne peut les ouvrir).
  Elle doit être **identique** sur les deux téléphones. Si le couple la change plus tard, les fichiers envoyés avec l'ancienne
  phrase ne s'ouvrent plus qu'avec l'ancienne : mieux vaut ne pas la changer.
- **Écran de verrou** : l'app se reverrouille toute seule quand on la quitte plus de 30 secondes. Menu **⋯ → Verrouiller maintenant**
  pour le faire à la main.
- **Ce que le code protège** : un curieux qui prend le téléphone. Ce n'est pas un coffre-fort contre un expert qui aurait
  extrait les données du téléphone (le code fait 4 à 6 chiffres) ; le téléphone doit aussi avoir son propre verrouillage d'écran.
  Si le **débogage USB** du téléphone est activé et que le téléphone est branché à un ordinateur déverrouillé, le contenu
  d'une application web peut être lu depuis l'ordinateur sans passer par le code : le laisser **désactivé** (Paramètres →
  Options pour les développeurs) et le dire au client.

## 3. Album partagé et messages personnels — mode d'emploi

L'app ne se connecte **à rien**. Pour s'envoyer une photo, une vidéo ou un petit mot, le couple utilise **son propre cloud**
(par exemple un dossier Google Drive partagé entre eux) : l'app fabrique un **fichier chiffré** (nom neutre
`partage-AAAA-MM-JJ-n.bin`, sans aucune information visible) et le confie au partage d'Android ; l'autre personne l'ouvre
dans son app. Le cloud ne voit qu'un fichier illisible.

**Phrase secrète** : choisie ensemble à la remise (partie 1, étape 8), **20 caractères au moins** (une vraie phrase, qui n’a de sens que pour vous deux : un souvenir, une réplique ; ni un mot, ni une date). Elle n'est écrite nulle part
sur le téléphone (seule une clé dérivée, non copiable, y est gardée) : l'app ne la redemande donc pas à chaque fois.
Si un fichier est reçu par le partage Android **avant** que la phrase soit choisie, il est conservé tel quel (chiffré) et s'ouvre
dès que la phrase est enregistrée. Un fichier de plus de **100 Mo** : l'app avertit avant « Partager… » (le partage direct d'Android
peut échouer) ; utiliser alors « Télécharger » et déposer le fichier à la main dans le dossier du cloud.
**Phrase perdue = fichiers illisibles, sans récupération.** Mauvaise phrase, fichier abîmé ou incomplet : l'app refuse
nettement (« Ce fichier ne peut pas être ouvert… Rien n'a été ajouté ») et ne touche à rien.

**Envoyer une photo ou une vidéo** : ⋯ → **Album et messages** → « Envoyer une photo ou une vidéo à lui/elle » → choisir le
fichier (les coordonnées GPS et autres métadonnées sont retirées avant chiffrement, l'image n'est jamais modifiée) → quand
« Fichier chiffré prêt » s'affiche : **Partager…** (choisir Drive ou une autre app) ou **Télécharger**.
Ce qui part de l'édition de Madame est pour Monsieur, et inversement : l'app ne devine rien (ni qui est qui, ni le contenu
des images).

**Recevoir** : ouvrir le fichier depuis Drive avec l'app (« Ouvrir avec » / partage vers l'app) ou, dans l'app,
**Album et messages → Ouvrir un partage reçu** puis choisir le fichier téléchargé. L'app annonce l'espace occupé
(compté dans les 20 Go de l'app), demande confirmation, puis range le média dans l'**album** (un espace séparé du calendrier).

**Message personnel** : onglet **Message pour lui/elle** → texte de 120 caractères au plus → **Aperçu animé** → choisir
« à sa prochaine ouverture » ou « à partir du … » (heure facultative) → **Programmer**. Le message reste **annulable tant qu'il
n'est pas envoyé** ; **Envoyer** produit le fichier chiffré. Une fois envoyé, l'annulation n'est **pas garantie** (le fichier
peut déjà être chez l'autre personne). À l'ouverture de l'app du destinataire, un message dont la date est atteinte passe
avant les 30 messages habituels (le plus ancien d'abord, un par ouverture), avec la mention « ♥ de lui » / « ♥ d'elle », puis
il est rangé dans le **Carnet** (relisible).

### Limites à valider sur le Xiaomi 17 (ne peuvent pas être testées sans le vrai téléphone)

- **Taille maximale acceptée par `navigator.share`** pour un gros fichier (une vidéo de 450 Mo donne un .bin d'environ 450 Mo) :
  elle dépend d'Android et de Chrome. L'app ne l'affiche que si Chrome dit pouvoir le partager ; si Android le refuse, elle le
  signale et propose le repli. **À mesurer** : une photo, une vidéo de 100 Mo, de 450 Mo.
- **Repli (toujours disponible) : « Télécharger »**. Le .bin va dans **Téléchargements**, puis le couple le **dépose à la main**
  dans le dossier partagé de Drive (application Drive → + → Importer). **Le dire au client** : pour les grosses vidéos,
  c'est la méthode prévue.
- **Réception depuis l'app Drive** : « Ouvrir avec » une fois l'app installée (`share_target` du manifeste, traité par le
  service worker). Android peut ne pas proposer l'app pour un fichier `.bin` ; **à vérifier**. Repli : télécharger le fichier
  depuis Drive, puis **Ouvrir un partage reçu**. Pour un très gros fichier, le sélecteur de fichiers est la voie sûre
  (le partage Android peut passer par la mémoire du navigateur).
- Durée de chiffrement/déchiffrement d'une vidéo de 450 Mo sur l'appareil (mesuré en test sur ordinateur : quelques secondes ;
  PBKDF2 600 000 itérations : une fraction de seconde par fichier), vibration et fluidité de l'aperçu animé.

## 3 bis. Notre coin (rendez-vous, notes) — mode d'emploi et limites

Accès : bouton **« Notre coin »** sur la couverture (ou ⋯ → Notre coin), derrière le code.
- **Rendez-vous** : date, heure, lieu, note ; catégories sortie, soirée à deux, surprise, 🔥. Chaque rendez-vous a un **titre public neutre**
  (« Dîner », « RDV ») : c'est le **seul** qui sorte de l'app (compte à rebours de la couverture, fichier d'agenda `.ics`, nom de fichier).
  Un **titre secret** facultatif ne s'affiche que dans l'app déverrouillée. Les rendez-vous 🔥 sont discrets par défaut.
- **Rappels** : pas de notification dans l'app (Chrome n'en propose pas sans serveur, et un serveur est exclu). Le bouton **« Ajouter à mon agenda »**
  produit un `.ics` (rappel au choix) qui ne contient que le titre public, la date et l'heure (pour un rendez-vous discret : ni lieu, ni note,
  ni tenue). L'agenda du téléphone peut se synchroniser dans un cloud : c'est pourquoi le titre est neutre.
- **Surprise** : date et tenue circulent à l'avance ; le **lieu secret reste sur le téléphone de l'organisateur** et n'entre dans aucun fichier
  avant l'heure choisie. À l'heure, l'organisateur touche **« Dévoiler le lieu »** puis envoie un nouveau fichier (onglet Synchroniser).
  Conséquence honnête : le lieu n'arrive chez l'autre qu'à ce moment-là ; l'organisateur doit penser à l'envoyer, et l'autre téléphone doit
  ouvrir le fichier. Ce n'est pas un coffre-fort : le titre public, la date et la tenue sont en clair dans l'app des deux côtés, et un titre secret
  est stocké sur le téléphone sans chiffrement propre (la protection est celle du code et du téléphone).
- **Synchronisation** : onglet Synchroniser, même canal chiffré et même phrase secrète que l'album. Chacun envoie sa version, ouvre celle de l'autre.
  Le plus récent gagne ; une suppression se propage ; si les deux ont modifié le même élément entre deux synchronisations, **les deux versions
  sont gardées et visibles** pour choisir. Rouvrir deux fois le même fichier ne change rien.
- **Masquage rapide** : **double tape à deux doigts** (ou ⋯ → « Masquer l'écran ») → calendrier banal et vierge ; le retour se fait par le code
  (toucher « Aujourd'hui » fait apparaître le clavier). **À vérifier sur le Xiaomi 17** : le geste (les gestes système du téléphone, un
  protège-écran, la sensibilité tactile) ; testé ici avec de vrais événements tactiles à deux doigts.

## 4. Limite honnête : l'aperçu dans le sélecteur d'applications

Une application web **ne peut pas** interdire les captures d'écran ni masquer sa miniature dans la liste des applications
récentes (le réglage Android `FLAG_SECURE` n'est pas accessible aux PWA). Ce qui est fait :
- dès que l'app passe en arrière-plan (événements `visibilitychange` / `pagehide`), **tout l'écran est recouvert
  immédiatement** d'un écran neutre (logo sur fond #0e0709), avant que Chrome ne prenne la miniature ;
- testé automatiquement : une capture pendant l'état « arrière-plan » ne contient que le logo.

Ce qui ne peut pas être garanti : sur certains appareils Android la miniature est prise **avant** l'événement, et les captures
d'écran faites par le système restent possibles. **À vérifier sur le Xiaomi 17** : ouvrir l'app (déverrouillée) → bouton
« applications récentes » → la vignette doit montrer le logo seul. Si ce n'est pas le cas, le dire au client (et lui
conseiller de verrouiller l'app à la main avant de quitter).

## 5. Relivraison (corriger ou ajouter des photos plus tard)

1. Refabriquer l'édition (annexe), la remettre en ligne **à la même adresse** (ancienne version remplacée).
2. **Ouverture 1** (téléphone connecté) : Chrome récupère la nouvelle version en tâche de fond ; l'app affiche en bas
   **« Nouvelle version disponible »**. Toucher **« Mettre à jour »** : la nouvelle version est active immédiatement, médias,
   album, messages et code conservés.
3. Si le client touche **« Plus tard »** ou ignore le bandeau : un simple rechargement **ne** change rien ; la nouvelle
   version prend la main à la **2e ouverture**, après avoir **fermé complètement l'app** (la retirer des applications
   récentes) puis l'avoir rouverte.
4. Les médias dont le contenu a changé sont remplacés au premier lancement de la nouvelle version (comparaison d'empreinte) ;
   ceux ajoutés par le client ne sont jamais touchés.
5. Le code choisi par le client est conservé ; changer le code dans la configuration ne le modifie **pas** sur un
   téléphone où il a déjà été changé.

## 6. Vidéos acceptées (rappel, voir `docs/preparation-photographe.md`)

- **MP4 ou MOV, H.265 (HEVC) 4:2:0 10 bits**, 1440p, une piste image et au plus une piste son.
- **Aucune piste annexe** : pas de code temporel (tmcd), pas de sous-titres, pas de métadonnées GPS (DJI, iPhone, GoPro).
  Exports Premiere / DaVinci : voir `docs/preparation-photographe.md`.
- Une vidéo non conforme est refusée avec un message en français ; les métadonnées (EXIF/GPS) des photos sont retirées
  automatiquement sans toucher aux pixels.

## 7. Checklist de remise (une par téléphone)

- [ ] Édition correcte : Madame reçoit les médias de Monsieur et inversement (contrôle de l'annexe : tout OK)
- [ ] **Code de démonstration `1234` remplacé** avant la livraison
- [ ] Adresse https en ligne, app ouverte une fois dans Chrome
- [ ] **Chrome n'efface PAS les données de sites à la fermeture** (étape 1.3), nettoyage automatique Xiaomi exclu pour Chrome
- [ ] Débogage USB désactivé
- [ ] App **installée** (icône sur l'écran d'accueil) et ouverte depuis l'icône
- [ ] Premier chargement terminé (les 12 mois s'affichent, vidéos lisibles)
- [ ] Ligne du haut : stockage persistant **« oui »**, place disponible de plusieurs Go
- [ ] Code de livraison saisi, puis **code personnel choisi par le client** et noté par lui
- [ ] **Phrase secrète identique** saisie sur les deux téléphones et **notée par le couple**
- [ ] Essai d'envoi d'un petit message et d'une photo entre les deux téléphones (Drive, ou repli Téléchargements)
- [ ] Essai **mode avion** réussi
- [ ] Vignette du sélecteur d'applications vérifiée (logo seul)
- [ ] Messages « téléphone perdu = médias ajoutés perdus », « code oublié = impossible à retrouver » et « phrase perdue = fichiers illisibles » dits au client
- [ ] Client informé du bandeau « Nouvelle version disponible » lors des relivraisons

## Annexe — Pour le photographe (commandes)

À lancer dans le dossier du projet, avec Node installé.

- **Fabriquer les deux éditions** :
  `npm run build -- --couple=<id> --edition=madame` puis `npm run build -- --couple=<id> --edition=monsieur`.
  Sorties : `build/<id>-madame/` et `build/<id>-monsieur/` (les dossiers à mettre en ligne). Le build échoue tout seul si une
  édition contient un média de l'autre personne, un nom lisible, ou plus de 20 Go.
- **Vérifier** : `npm run verify -- --couple=<id>` (tout doit être OK).
- **Code de livraison** : champ `pin` de `client.config.json` (4 à 6 chiffres). Le code de la démo est `1234` : **le remplacer
  avant toute vraie livraison**. Seule une empreinte salée (PBKDF2-SHA-256, 600 000 itérations, nouveau sel à chaque build)
  est écrite dans le build, jamais le code.
- **Tests** : `npm test` (unitaires), `npm run typecheck`, `npm run test:e2e` (navigateur réel ; ≥ 3,5 Go libres ; inclut le
  chiffrement d'une vidéo de 500 Mo entre deux « téléphones » simulés).
