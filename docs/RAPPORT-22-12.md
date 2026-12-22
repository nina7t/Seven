# Rapport du 22/12/2026

Tout ce qui a été fait sur SEVENZ dans la journée, toutes sessions réunies. État relevé à 17 h 05 ; deux chantiers étaient encore en cours (voir plus bas).

**En bref :** 33 commits sur `main` (dont 5 fusions), tous sur GitHub. Le serveur Render, le site et le téléphone Android sont à jour. L'iPhone n'a pas encore confirmé la mise à jour.

## Nouveautés

### Playlists et radios
- **13 playlists d'ambiance** (Studieux, Anti-stress, Au coin du feu, Jour de pluie, Jazz × hip-hop…) : 50 titres, renouvelées chaque jour, dosées selon les goûts. Rangée à l'accueil et tuiles dans Recherche. On peut les enregistrer ou les télécharger.
- **21 radios par genre** (rap français, jazz, rock, zouk, K-pop…) : 50 titres au départ, puis une suite sans fin.
- **21 pages de genre** : toucher une tuile de Recherche ouvre une vraie page (radio, playlists, nouveautés, ambiances, artistes phares) au lieu d'une recherche de texte.
- **Mix personnels** : mix par artiste, Daily Mix et « This Is ».

### Accueil
- Grille de 8 raccourcis, Récents, anciens favoris, nouveautés des artistes suivis, « Pour les fans de… ».

### Lecteur et file d'attente
- Cartes sous le lecteur : À propos de l'artiste, Découvrez…, Crédits.
- Barre collante, source de lecture affichée, ⊕/✓ à la place du cœur.
- File d'attente en feuille du bas.

### Pages artiste et album
- Sorties en liste, page discographie, biographie (Wikipédia), albums d'artistes proches, radio de l'artiste.
- « Afficher plus » sous les titres populaires : de 5 à 20 titres.
- Album : menu propre, partage, téléchargement.

### Bibliothèque
- Un bouton ⊕ enregistre un album dans la bibliothèque et dans le compte ; un appui long le retire.

### Menus ⋮
- Mêmes libellés et même ordre que Spotify pour un titre, un artiste, un album et une playlist.
- « Masquer dans cette playlist » et « Ne pas diffuser cet artiste » : la lecture saute ces titres.

## Bugs corrigés

| Problème | Correction |
|---|---|
| « Suivant » n'avançait pas à chaque appui | Un appui = un titre, même si le suivant est introuvable, en répétition ou avec la minuterie |
| Le vert du titre en cours restait sur la mauvaise ligne, ou sur plusieurs | Une seule ligne verte par liste, celle qui joue |
| Toucher un album de la bibliothèque lançait une recherche | La page de l'album s'ouvre |
| Albums manquants sur la page artiste (8 affichés sur 22 pour Coldplay) | « Tout afficher » montre tout ; les grosses discographies ne sont plus coupées à 40 sorties |
| EP rangés dans « Albums » | Ils sont dans « Singles et EP » |
| Les radios par décennie s'arrêtaient | Elles continuent |
| À la reprise, le lecteur plein écran affichait 0:00 | Il garde la position |
| « Créer une pochette » : boutons sous l'heure du téléphone | Ils passent en dessous |
| Silhouettes grises sur certaines pochettes d'ambiance | Un artiste avec photo est choisi |
| Nombre d'« écoutes récentes » inventé sur la page artiste | Retiré |

## Site, publication et confidentialité
- **Mises à jour iPhone bloquées depuis le 17/12 :** réparées, sans câble.
- **Chaque envoi sur GitHub publiait un site sans configuration :** un envoi ne publie plus rien, et la construction s'arrête si `config.js` manque.
- **Site dans un navigateur sans icônes ni lecture depuis le 20/10 :** la règle de sécurité (CSP) autorise de nouveau ces services.
- **Dossiers cachés, dont `.git`, mis en ligne avec le site :** exclus. Aucune clé trouvée qui ne soit pas déjà dans l'historique public.
- **Adresse e-mail utilisée comme nom dans les playlists partagées :** elle n'est plus enregistrée ni affichée en entier.

## Où en est chaque support

| Support | État à 17 h 05 |
|---|---|
| GitHub | À jour (`8032951`) |
| Serveur Render | À jour ; ambiances, mix, 21 radios et 21 pages de genre répondent |
| Site et mise à jour iPhone | Version `78ed56bfd22e`, publiée à 16 h 48, identique au code de `main` |
| Android | Installé à 16 h 37 avec toutes les nouveautés |
| iPhone | Réception **non confirmée** |

## Encore en cours
- **Suite des écarts avec Spotify :** Radar des sorties, mix par genre et par moment, artistes bloqués partagés entre appareils, page Titres likés, flèche retour Android, badge « Profil vérifié ».
- **Échecs de lecture sur iPhone :** 6 échecs en 24 h, tous sur iPhone, dont 5 sur le même titre. Cause en cours de recherche.

## À faire et à tester
- [ ] **Avant le 26/12 à 12 h 38 : brancher l'iPhone au Mac.** L'installation expire à ce moment-là et l'app ne s'ouvrira plus.
- [ ] Installer en même temps la correction des titres qui ne démarrent pas (`AudioEngine.swift`). Elle est compilée, mais ne passe que par câble.
- [ ] iPhone : ouvrir l'app sans musique, attendre une minute, la fermer puis la rouvrir. La grille de 8 raccourcis doit apparaître.
- [ ] Écouter des ambiances et des radios par genre sur téléphone et noter les titres qui détonnent.
- [ ] Appuyer trois fois sur « suivant » et vérifier que le vert suit.
- [ ] Lecture aléatoire écran verrouillé, déplacement d'un titre dans la file, téléchargement d'un album.
- [ ] Android : vérifier la connexion Google (`google-services.json` manque dans le projet, déjà avant aujourd'hui).

Les tests automatiques passent (200 sur 200 pour le serveur). Celui des décennies échoue parfois au hasard, c'était déjà le cas avant. L'essentiel de l'interface a été vérifié dans un navigateur, avec un lecteur simulé.

## Détail par session

| Session | Horaires | Sujet | Commits principaux |
|---|---|---|---|
| Bibliothèque d'albums iPhone vs Android | 11 h 52 – 15 h 42 | Albums, mises à jour iPhone, discographies, installations Android | `5976167` `0d94964` `262942a` `548d8bf` |
| Playlists mood façon Spotify | 11 h 53 – 15 h 42 | Ambiances, site web, EP, écran pochette | `262942a` `72141cb` `e163b5e` `6ba4ecc` `cc1f316` |
| Playlist radio par genre | 15 h 40 – 17 h 02 | Radios et pages de genre | `86e5d7a` `df17d23` |
| Bouton piste suivante instable | 15 h 43 – 17 h 00 | Bouton « suivant » | `df5652c` |
| État actif vert dans la playlist | 15 h 45 – en cours | Ligne verte, puis échecs de lecture iPhone | `5d300cf` |
| Fonctionnalités Spotify manquantes | 15 h 57 – en cours | Lecteur, file, accueil, menus, artiste, album, mix | `0934971` à `8032951` |
