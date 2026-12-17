# SEVENZ — Comment l'app a été construite

Document de contexte pour un assistant IA (ChatGPT) qui doit reprendre ou comprendre le projet.
État au 17/12/2026. Dépôt : `nina7t/Seven`, dossier local `/Applications/MAMP/htdocs/spoti/`.

## 1. Ce qu'est l'app

**SEVENZ** est un lecteur de musique perso (usage de Nina et de sa copine, pas de publication), dont l'interface imite l'appli mobile **Spotify** et dont le son vient de **YouTube**.

- Le dossier s'appelle « spoti » par style : **il n'y a aucune intégration Spotify** (pas d'OAuth ni de SDK Spotify, sauf l'import éventuel de playlists).
- Cibles : PWA web, APK Android, app iOS (Capacitor 8).
- Les métadonnées (artiste, titre, album, pochette) viennent de **Deezer**. Le son vient de **YouTube / YouTube Music**.

## 2. Stack

| Couche | Choix |
|---|---|
| Front | SPA monolithique en JS vanilla : `index.html` (~17 000 lignes), état global dans l'objet `S`, `localStorage`, routage manuel par `spaStack[]`. Pas de framework. |
| Style | Variables CSS, police Albert Sans, accent vert `#1ED760` |
| Serveur | Node/Express (`server/server.js`, port 3001), hébergé sur Render. Cache `node-cache`, rate limit 60 req/min |
| Moteur de reco | `server/discovery/` (radios, filtres, scoring) |
| Mobile | Capacitor 8, plugin audio maison `@sevenz/audio-player` (`local-plugins/sevenz-audio`) |
| Comptes / sync | Firebase (Auth, Firestore, Hosting : `sevenz-7beb7.web.app`) |
| Build | `build.js` copie `index.html` et les polices vers `www/` et écrit `version.json` (hash SHA-256) |

`config.js` pointe vers l'API Render. Une modification de `server/server.js` n'a aucun effet dans l'app tant que Render n'est pas redéployé à la main (« Manual Deploy »).

## 3. Principe central : métadonnées d'abord, audio au clic

1. Deezer fournit les entités « officielles » (`/api/search`, `/api/artist`, `/api/album/:id`).
2. Le `videoId` YouTube **n'existe pas à l'affichage** : il est résolu au clic (`resolveVideoId` / `ensureVideoId`). Une piste en attente a `id: null` et un objet `meta`.
3. Structure d'une piste : `{ id, title, channel, thumb, duration }`.

**Décision produit de Nina (11/09/2026), à ne pas défaire :** « je veux que ça fasse comme Spotify, exactement. Je cherche un titre, je l'ai, du bon artiste. » Elle a choisi Deezer et rejeté la recherche YouTube directe, qui remontait des reprises amateur. Le maillon faible est donc la résolution Deezer → YouTube, pas Deezer.

Autres règles produit : recherche **validée explicitement** (jamais de search-as-you-type), pas de badge Hi-Res (mensonger sur du flux YouTube).

## 4. Lecture audio

### Navigateur
YouTube IFrame Player API.

### Android natif (`android/app/src/main/java/com/sevenz/app/`)
- **Extraction** : NewPipeExtractor v0.26.3 (`resolver/NewPipeResolver`). La résolution fait d'abord une passe sur le catalogue **YouTube Music** (filtre `MUSIC_SONGS`), puis une recherche classique en repli. Scoring couvert par 22 tests unitaires hors ligne. Jusqu'à 3 candidats classés sont tentés en 8 s.
- **Lecture** : `AudioService.java` (ExoPlayer / Media3 1.4.1, service foreground + MediaSession), piloté par `AudioPlayerPlugin.java`.
- **Fondu enchaîné à deux lecteurs** : `player` (audible) et `nextPlayer` (préparé ~14 s avant la fin). Rampes `cos`/`sin` sur un `Handler`. Pas de `ValueAnimator`, car il obéit à l'échelle d'animation système et coupe sèchement si elle est désactivée. Le focus audio est géré à la main (`handleAudioFocus=false`).
- **Événements natif → JS** : `trackEnded`, `trackChanged` + `videoId`, `requestNextTrack`, `playbackError`, `crossfadeDebug`. Le JS recale sa file par identifiant, jamais par index. Risque principal : la double avance de piste.
- **Limite connue** : les vidéos YouTube « made for kids » n'ont pas de flux audio séparé. L'extraction échoue, et mettre à jour NewPipe ne règle rien.
- **Cache audio** : `AudioCache.java` (avec un test unitaire).

### iOS (`local-plugins/sevenz-audio`, Swift)
- L'extraction se fait **sur l'iPhone** avec **YouTubeKit** (`methods: [.local]` uniquement), flux m4a itag 140. Le serveur Render est bloqué par YouTube (« Sign in to confirm you're not a bot ») car son IP est celle d'un hébergeur.
- L'extraction prend 5–6 s par titre, d'où le préchargement (`plugin.preload`).
- Un repli serveur existe (`/api/stream/:videoId`, Invidious puis yt-dlp).
- **Résolution titre → vidéo sur l'iPhone** (17/12) : `YTMusicSearch.swift` interroge le catalogue YouTube Music (API InnerTube, client `WEB_REMIX`, filtre « titres »), comme NewPipe sur Android. Un résultat n'est gardé que si l'artiste correspond, le titre correspond, la durée est à ±20 s de Deezer et ce n'est pas une autre version (live, remix, cover, karaoké, slowed…). Sinon, repli sur l'ancien chemin (1er résultat YouTube via Render). Avant, l'iPhone passait toujours par Render : jusqu'à 45 s d'attente quand le serveur dormait.
- **Enchaînement écran verrouillé** (17/12) : la WebView iOS dort tout le temps du verrouillage. Le moteur natif prépare lui-même l'adresse du titre suivant (`preloadFirstUpcoming`) et garde une tâche d'arrière-plan pendant l'extraction (sinon iOS suspendait l'appli dans le silence entre deux titres). Le JS lui envoie 15 titres d'avance sur iOS (`NATIVE_UPCOMING_COUNT`, 5 sur Android).
- **Changement de titre** : l'ancien titre continue de jouer (`outgoing`) jusqu'à ce que le nouveau démarre, au lieu de 5–6 s de silence.
- **Écran de verrouillage** : titre, artiste nettoyé et pochette 600 px envoyés par `nativeMetaOf()` (repli sur la miniature YouTube si pas de pochette Deezer) ; la pochette est mise en cache côté Swift pour ne plus clignoter.

### Robustesse
Un audit a trouvé 10 impasses silencieuses. Corrigé : `markTrackDead` (pistes injouables contournées), `handlePlaybackFailure` (enchaîne, plafonné à 3 sauts), `onPlayerError` sur le lecteur principal, péremption du cache d'URL (paramètre `expire=`, TTL max 90 min), `extendQueueAhead()` pour que la file ne s'arrête pas quand la WebView est gelée en arrière-plan.

**Repli serveur Android** (17/12) : si les 3 tentatives d'extraction du téléphone échouent, `playViaServer()` appelle `/api/stream/:id?format=m4a` puis lit le `proxyUrl` relayé par le serveur (`plugin.play({url})`). Le lien googlevideo obtenu par le serveur est lié à son IP : le téléphone ne peut pas le lire en direct. Android seulement (iOS le fait dans `AudioEngine`). Pas encore validé sur un vrai échec.

### Comportements de l'app (17/12)
- **Reprise de la dernière écoute** : au lancement, l'app rouvre le dernier titre, sa file et sa position, **en pause** (comme Spotify). Sur téléphone, `restorePlayerState()` tourne au `DOMContentLoaded` natif (le lecteur YouTube web n'y est jamais chargé) ; le titre n'est relancé qu'à l'appui sur lecture (`S._resumePending`, puis `playTrack(i, {startAt})`). Si le service natif a survécu, il est simplement ré-synchronisé. Sur le web, relecture automatique seulement si la page est rechargée en lecture depuis moins de 10 min. La position est sauvegardée toutes les 15 s pendant la lecture (elle valait toujours 0 sur téléphone : `getCurrentTime()` n'existe pas sans lecteur web).
- **Un historique par onglet** : Accueil, Recherche et Bibliothèque gardent chacun leur pile et leur défilement (`goToTab`, `_tabStacks`). Retoucher l'onglet actif depuis une sous-page revient à sa racine. L'onglet reste allumé sur les pages ouvertes depuis lui. Retour Android à la racine d'un autre onglet : Accueil.
- **Clavier ouvert** : classe `body.kb-open` (focus d'un champ, écran tactile seulement) qui masque barre d'onglets et mini-lecteur ; fermeture détectée par le retour de la hauteur de `visualViewport` (le bouton retour Android garde le focus).
- **Erreurs de chargement** : artiste et album affichent un message en français avec « Réessayer » (`loadErrorHTML`), jamais le texte brut du navigateur. 404 = « introuvable », sans bouton. Après 5 s de chargement, « Le serveur se réveille… » (Render gratuit : 30 à 50 s à froid), `armWakeHint`.
- **Ligne en chargement** : le titre touché affiche un trait animé à sa base jusqu'au début du son (`markLoadingRow`), car sur iPhone l'extraction dure 5–6 s.
- **Likes et stockage plein** : toutes les écritures de `sevenz_favs` passent par `saveFavorites()`. Si le stockage local est plein, les caches jetables sont vidés puis l'écriture est retentée ; sinon un toast prévient. Avant, le like disparaissait au redémarrage sans un mot.
- **Bouton micro masqué** dans l'app et les navigateurs sans reconnaissance vocale (elle ne marche pas dans les WebViews). À réactiver avec un plugin vocal natif.

## 5. Radios et découverte (`server/discovery/`)

- **Radio par titre** : candidats Deezer, plus Last.fm et TIDAL en renfort, avec :
  - un filtre de cohérence ;
  - un garde-fou de **genre** (genres Deezer des 3 premiers albums) ;
  - un filtre d'**époque** (tags de décennie Last.fm, sinon MusicBrainz : naissance + 20 ans).
- **Radios par décennie** : `/api/decades` (années 60 à 2020), sources éditoriales Deezer, sans état serveur (le client renvoie `excludeKeys`). Rangée « Radios par décennie » à l'accueil.
- **TIDAL** : l'API ne se résout que par **ISRC**. La recherche texte et `filter[handle]` sont inutilisables. Le pont est Deezer → ISRC → TIDAL (`filter[isrc]`). L'API est en JSON:API (les relations sont dans `res.data.data.relationships`) et `collapseBy=NONE` est obligatoire pour les top tracks.
- Reste à faire : une liste d'époques en dur (~300 artistes), car MusicBrainz est limité à ~1 requête/s.

## 6. Design et rendu visuel

### Intention
Un clone visuel de **Spotify mobile**, sombre, dense et à base de pochettes. Nina trouvait la première interface « cheap » et voulait l'UX qu'elle connaît. Décision du 19/10/2026 : look « à l'identique », avec le vert `#1ED760` choisi à la place de l'ancien bleu SEVENZ `#16B9FF`. Exclus : le nom, le logo et les polices Spotify (Circular / SpotifyMix).

### Palette (variables CSS dans `:root`, `index.html` ~l.110)
| Rôle | Valeur |
|---|---|
| Fond général | `#121212` |
| Cartes, sidebar | `#1f1f1f` |
| Survol, éléments surélevés | `#2a2a2a` |
| Surface appuyée | `#191919` |
| Placeholder d'image en chargement | `#282828` |
| Barre de navigation du bas | `#030303` |
| Accent (lecture en cours, CTA) | `#1ED760` (survol `#3BE477`) |
| Accent secondaire (liens, focus, badges) | `#A57BFF` (violet) |
| Texte | `#FFFFFF` / secondaire `#B3B3B3` |
| Bordures | `rgba(255,255,255,0.07)` |
| Texte posé sur l'accent | noir `#000` (contraste 9,4:1 ; le blanc échoue à 2,2:1) |

Ces gris viennent des feuilles de style de Spotify : l'ancien fond bleu nuit faisait « une autre appli ». L'interface est **uniquement sombre**.

### Typographie
- **Albert Sans** (variable, 100–900) à la place de la police Spotify.
- Pas d'Inter, pas de police système.
- Icônes : **Tabler Icons** (`ti ti-home`, etc.).
- Écart connu : Albert Sans rend un texte 15 à 25 % plus maigre que Spotify. La piste de correction est de monter d'un cran de graisse (400→500 pour les titres de ligne et les puces, 700→800 pour les h1/h2).

### Mise en page mobile (mesures relevées sur l'appli Spotify Android)
- Marges latérales de **16 px**.
- Lignes de liste de **64 px**, pochette de **48 px** (64 px dans la bibliothèque, pas vertical de 80).
- Puces de filtre de 32 px de haut, la puce active en vert.
- Barre de recherche de 48 px de haut, placeholder `#535353`.
- Tuiles de genre en grille à 2 colonnes.
- Bandeaux pleine largeur avec le titre posé sur l'image pour les pages radio et artiste.
- **Barre de navigation du bas à 4 onglets** : Accueil, Rechercher, Bibliothèque, Créer (Spotify en a 5 avec Premium). Icônes de 20 px, libellés dessous.
- Mini-lecteur au-dessus de la barre, avec geste de balayage.
- Menus contextuels et tri en **feuilles du bas** (bottom sheets).
- Sur écran large (`min-width: 769px`) : disposition bureau avec panneau latéral, panneaux à rayon de 12 px.

### Règles tirées de Qobuz (19/09/2026)
- **Couleur ambiante tirée de la pochette** sur le lecteur et les pages playlist.
- **Cercle = une personne, carré arrondi = un objet** (album, playlist, piste, radio). Exception assumée par la classe `.is-artist`.
- **Chaque section a un sous-titre** qui dit la logique de sélection, pas un qui répète le titre.
- **Mosaïque 2×2** des pochettes pour une playlist sans image (une seule pochette en dessous de 4).

### Lecteur et accueil
- Lecteur plein écran avec fond ambiant, file d'attente avec pochettes de 44 px à angles arrondis.
- Accueil en rangées horizontales (carrousels), dont « Radios par décennie ».
- Badge « Offline » d'affichage sur les titres présents en IndexedDB.

### Méthode de comparaison
Les écarts ont été mesurés à la main, écran par écran, avec des captures de l'appli Spotify et de SEVENZ placées côte à côte : `docs/spotify-compare/` (`spotify/`, `sevenz/`, `side/`, et `ECARTS.md` qui liste chaque écart en px). Exemples d'écarts corrigeables : barre de défilement de 6 px qui décale tout le contenu dans la WebView, dégradé parasite en haut de la Bibliothèque, feuille « Trier par » trop haute de 6 px.

### Ce qu'on ne fait pas
Pas de badge Hi-Res, de débit ou de codec (le flux YouTube les rendrait mensongers ou révélerait sa faiblesse). Si l'app était un jour publiée, il faudrait lui redonner une identité propre (couleur, logo, police).

## 7. Fonctions utilisateur

Favoris (titres likés : le plus récent en haut, réordonnables par la poignée ≡ — voir pièges), playlists, historique (30 derniers), onboarding par artistes aimés, mode offline (IndexedDB, simple affichage, la lecture streame quand même), recherche vocale (marche dans le navigateur, KO dans l'APK sans plugin natif), boutons Bluetooth casque et voiture, playlists collaboratives (plan Firestore dans `PLAN-collab-playlist.md`).

Clés `localStorage` : `sevenz_favs`, `sevenz_playlists`, `sevenz_history`, `sevenz_liked_artists`, `sevenz_player_state` (dernière écoute, sans expiration depuis le 17/12 ; seule la relecture automatique sur le web est limitée à 10 min).

## 8. Build et déploiement

- **Android** : JDK 21 obligatoire (Capacitor 8).
  Depuis `android/` : `JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home ./gradlew :app:assembleDebug`.
  Cycle complet si `index.html` a changé : `npm run build` → `npx cap copy android` → gradle → installation de `app-debug.apk`.
  Sinon l'APK embarque un ancien HTML.
- **iOS** : compte Apple gratuit (Personal Team), pas de TestFlight, signature valable 7 jours, 3 appareils max. Build signé en terminal avec `xcodebuild`, puis `xcrun devicectl device install app`. Il faut avoir lancé une fois `security set-key-partition-list` sur le trousseau, sinon `errSecInternalComponent`. SideStore a été essayé puis abandonné.
- **Mise à jour auto du code web iOS, sans câble** : `npm run publier` = `build.js` + `firebase deploy --only hosting`. Le plugin Swift `LiveUpdatePlugin` télécharge le nouveau code et vérifie son hash (`stage`), l'active (`activate`, via `setServerBasePath`) et revient en arrière si besoin (`rollback`, avec garde dans le `<head>`). Il ne couvre que le code web : le Swift natif demande une réinstallation.
- **Serveur** : Render, déploiement manuel.

## 9. Pièges à connaître

- `index.html` est édité par **plusieurs sessions d'agents en parallèle** : relire avant d'écrire, ne jamais écraser.
- Ne pas toucher à l'app ni tuer le serveur local (port 3001) pendant que Nina teste à la main.
- `_XFADE_DEBUG` (toasts de diagnostic du fondu) doit être repassé à `false` avant livraison.
- Ne jamais installer depuis `Sevenz-debug.apk` à la racine (fichier partagé, réécrit par d'autres sessions).
- Ne pas proposer de revenir à la recherche YouTube pour les métadonnées, ni la mise à jour de NewPipe comme correctif.
- **Titres likés** : `S.favorites` / `sevenz_favs` / Firestore restent stockés du plus ancien au plus récent (un like = `push`, comme dans les versions déjà installées). Seul l'affichage est inversé (`likedDisplayList()`). Tout index venant de la vue likés est un index d'**affichage** : ne jamais faire `S.favorites[i]` avec.
- **Reprise en attente** : `S._resumePending` signifie « titre affiché mais rien de chargé dans le lecteur natif ». `togglePlay` et `seekPlayer` doivent le tester avant tout `resume()`/`seekTo`, et `playTrack` le remet à zéro.
- **Historique** : ne plus toucher `spaStack` sans passer par `goToTab` / `navigateTo` ; la pile d'un onglet quitté est copiée dans `_tabStacks`.
- Un appui long sur une ligne de titre ouvre son menu, un balayage à droite l'ajoute à la file, à gauche le supprime : ne pas réutiliser ces gestes pour autre chose.

## 10. Chronologie

Premier commit le 03/06/2026, environ 95 commits depuis. Étapes marquantes :
1. SPA web et proxy YouTube, puis Firebase Hosting, Render et PWA (juin) ;
2. pivot métadonnées Deezer et résolution à la demande ;
3. lecture native Android avec fondu à deux lecteurs (11/09) ;
4. design Qobuz (19/09), puis look Spotify identique (19/10) ;
5. lecture iOS avec YouTubeKit (20/10) et installation sur les iPhone ;
6. radios par genre, époque et décennie (novembre) ;
7. mise à jour auto du code web iOS (13/12) ;
8. retours de la copine de Nina sur iPhone (17/12) : enchaînement des titres likés, latence, croix de recherche, ordre et réorganisation des likés ;
9. reprise de la dernière écoute, historique par onglet, clavier, erreurs avec « Réessayer », repli serveur Android (17/12) — voir `docs/RAPPORT-17-12.md`.
