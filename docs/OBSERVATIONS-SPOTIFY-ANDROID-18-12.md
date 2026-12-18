# Spotify Android : observations du 18/12/2026

Relevé fait sur un téléphone Android de test (1260 × 2800, densité 480, soit 1 px CSS = 3 px), Spotify 9.2.8, **compte gratuit**. Méthode : captures d'écran et arbre d'interface (uiautomator) par adb, listes de titres relevées en faisant défiler la page. Les captures restent hors du dépôt, qui est public.

Le relevé du 20/10 (`docs/spotify-compare/ECARTS.md`) couvrait déjà Bibliothèque, Recherche et Créer. Ce document ajoute la radio, la page artiste, le lecteur, la file d'attente, l'Accueil et le hub « Conçu spécialement pour vous ».

Légende : **[O]** observé · **[H]** hypothèse · **[S]** choix propre à SEVENZ.

---

## 1. La radio chez Spotify

### 1.1 Où on la lance [O]

| Endroit | Libellé exact | Ce qui s'ouvre |
|---|---|---|
| Menu ⋮ d'un titre (liste, playlist, album) | « Accéder à la radio liée au titre » | « Radio {titre} » |
| Menu ⋮ du lecteur plein écran | « Accéder à la radio liée au titre » | « Radio {titre} » |
| Menu ⋮ d'un artiste (en haut à droite de sa page) | « Accéder à la radio liée à l'artiste » | « Radio {artiste} » |
| Menu ⋮ d'un album | « Accéder à la radio liée à l'album » | « Radio {artiste de l'album} » ⚠️ pas une radio d'album |
| Notification média Android | action personnalisée « Lancer la radio » (à côté de « Ajouter à la collection » et de la répétition) | (non testé) |
| Recherche validée « Daft Punk » | carte « Radio Daft Punk » dans le carrousel « Avec Daft Punk », juste sous la ligne Artiste | page de la radio |
| Accueil | rangées « Radios recommandées », « Radio tendance », blocs consacrés à un artiste qui associent « Radio X » à « This Is X » | page de la radio |

- La page artiste **n'a pas de bouton radio** : seulement « S'abonner », la lecture aléatoire et la lecture. La radio est dans le menu ⋮.
- Le menu ⋮ d'une **playlist** ne propose pas de radio.
- Le verbe est toujours « Accéder à… » : on **ouvre une page**, la lecture ne démarre pas toute seule.

### 1.2 Une radio est une playlist de 50 titres [O]

Quatre radios relevées en entier :

| Radio | Titres | Durée | Artistes distincts | Graine en artiste principal | Graine en featuring |
|---|---|---|---|---|---|
| Radio barquito - bonus track (titre, rusowsky) | 50 | 2 h 33 | 31 | places 1, 6, 11, 16, 21, 26, 31, 36, 41, 46 | 7 de plus |
| Radio rusowsky (artiste) | 50 | 2 h 29 | 40 | places 1, 6, 11, 16, 21, 26, 31, 36, 41, 46 | 5 de plus |
| Radio Daft Punk (artiste, depuis la recherche) | 50 | 3 h 55 | 43 | places 1, 6, 11, 16, 21, 26, 31, 36, 41, 46 | 0 |
| Radio Bruce Springsteen (depuis le menu d'un album) | 50 | 3 h 34 | – | places 1, 6, 11, 16, 21, 26, 31, 36 | – |

Ce qui ressort :

1. **La graine ouvre la liste.** Pour une radio de titre, c'est le titre lui-même (« barquito » en 1). Pour une radio d'artiste, c'est un de ses titres. Depuis un album, c'est un titre de cet album (« I'm On Fire »).
2. **L'artiste de départ revient à place fixe, toutes les 5 positions** : 1, 6, 11… 46, soit 10 titres sur 50 (20 %). C'est vrai pour les trois premières radios. La quatrième s'arrête à 8 apparitions [H : plafond quand l'artiste n'a plus assez de titres adaptés].
3. **S'y ajoutent les featurings** de l'artiste de départ, placés n'importe où. Il est ainsi crédité sur environ 30 % des titres de la radio rusowsky.
4. **Jamais deux fois de suite le même artiste principal** (0 cas sur 200 titres). Deux titres consécutifs peuvent en revanche partager un artiste en featuring (5 cas).
5. **Un noyau d'artistes proches revient 3 à 7 fois** (Ralphie Choo ×7, Judeline ×5–7, LATIN MAFIA ×5…), le reste n'apparaît qu'une fois.
6. Les radios du titre et de l'artiste, pour le même artiste, ont **18 titres sur 50 en commun**.
7. **Personnalisation** : un titre présent dans un mix personnalisé du compte apparaît en 2e place de « Radio Daft Punk » [H : Spotify glisse des titres déjà appréciés].
8. Spotify donne ses facteurs dans « Recommandations et impact de la promotion » (lien sur chaque radio) : ce qu'on écoute et quand, **zapper ou sauvegarder**, recherches, âge et lieu, les habitudes des personnes aux goûts proches, genre et date de sortie, l'expertise éditoriale. Et : « des titres prioritaires […] apparaissent davantage dans certaines playlists algorithmiques, telles que les radios, la lecture automatique ou les mix » (promotion payante).

### 1.3 La page radio [O]

C'est la page playlist standard, avec ces particularités :

- **Pochette** : aplat pastel uni, un grand cercle central (pochette du titre pour une radio de titre, photo de l'artiste pour une radio d'artiste) et deux cercles plus petits d'autres artistes, coupés par les bords. Le cercle central a un fin liseré de la couleur du fond.
- **Titre** : « Radio {titre} » ou « Radio {artiste} » en très grand, sur deux lignes si besoin.
- « Avec {3 artistes} et bien d'autres artistes » (ces 3 artistes ne sont pas la graine).
- Logo Spotify + « Conçu spécialement pour vous ».
- Lien « **Recommandations** et impact de la promotion ».
- Durée seule, sans nombre de titres : « 2 h 33 min ».
- Rangée d'actions : vignette de la pochette, ⊕ « Ajouter playlist à Bibliothèque », ↓ Télécharger (Premium), Partager | lecture aléatoire (verte), lecture.
- **Pas de 👍/👎 ni de réglage d'aventure.**
- Compte gratuit : une annonce (Live Nation) entre l'en-tête et le premier titre.
- Lignes de titre : pochette, titre, artistes, ⋮. Le titre déjà liké porte une coche verte.
- Après le 50e titre : section « **Vous devriez aussi aimer** », une grille de playlists.
- Menu ⋮ de la radio : Partager, **Ajouter à Bibliothèque**, Télécharger (Premium), Activer le mix (Premium), Ajouter à une autre playlist, Lancer un Jam (Premium), Exclure la playlist du profil d'écoute, Afficher le code Spotify. En-tête du menu : « Radio … / par Spotify ».

### 1.4 La radio dans la Bibliothèque [O]

- Une radio enregistrée devient une **playlist** de la Bibliothèque, au même rang que les autres. Le compte de test en avait plusieurs.
- Sous-titre : « Playlist • Conçue spécialement pour {pseudo} ». Avec le filtre Playlists actif, il devient « Conçue pour {pseudo} ».
- Elle apparaît sous le sous-filtre « Par Spotify » (sous-filtres : « Par vous », « Par Spotify »).
- Aucune date de mise à jour affichée [H : la liste reste figée une fois enregistrée].

### 1.5 Pendant la lecture d'une radio [O]

- Compte gratuit : une annonce audio passe avant le premier titre, et la lecture aléatoire est imposée (le premier titre joué était le 40e de la liste).
- Lecteur plein écran : en-tête « Lecture à partir de Playlist » / « **Radio rusowsky** ». La radio est donc présentée comme une playlist.
- À droite du titre : **✕** (« Masquer dans cette playlist ») et ⊕. Contrôles : aléatoire, précédent (grisé), pause, suivant, minuteur. En dessous : appareils, partager, file d'attente. Plus bas : « Aperçu des paroles ».
- Menu ⋮ du lecteur : Partager, Paroles • Langue d'origine, Ajouter aux Titres likés, Ajouter à la playlist, Masquer dans cette playlist, Activer le mix, Ajouter à la file d'attente, Accéder à la file d'attente, Accéder à l'album, Accéder aux artistes, Lancer un Jam, Exclure le titre du profil d'écoute, Minuteur de veille, Accéder à la radio liée au titre, Afficher les crédits du titre, Afficher le code Spotify.
- File d'attente (feuille) : « File d'attente », « Lecture en cours : **Radio rusowsky** », titre en cours en vert avec égaliseur et bouton pause, puis « ⤮ Lecture aléatoire à partir de : » et la suite avec poignées de réorganisation. En bas : boutons « Lecture aléatoire » et « Minuteur ».
- La suite au-delà des 50 titres (lecture automatique) n'a pas été testée : il aurait fallu 2 h 30 d'écoute.

### 1.6 La carte radio à l'Accueil [O]

Carré de 168 px CSS, coins très légèrement arrondis (≈ 4 px), aplat pastel différent pour chaque radio (rose pour Moby, bleu ciel pour Daft Punk, vert d'eau pour Morricone). Logo Spotify noir en haut à gauche, « RADIO » en capitales noires grasses espacées en haut à droite. Trois cercles au centre : le central fait ≈ 88 px, les latéraux ≈ 63 px et passent derrière. Nom de l'artiste en noir très gras, ≈ 30 px, en bas à gauche. Sous la carte : 5 artistes en gris sur deux lignes. Ce n'est **pas toujours** la graine qui vient en premier (« The Weeknd, Daft Punk, M83… » ; « Alicia Keys, Amy Winehouse… »).

---

## 2. Écrans relevés au passage [O]

### Page artiste
Photo plein cadre, nom en très grand, « Profil vérifié par Spotify », « 39,7 M auditeurs et auditrices par mois », vignette, bouton contour « S'abonner », lecture aléatoire, lecture. Onglets **Musique / Événements**. Sections dans l'ordre : Populaires (5 titres numérotés avec nombre d'écoutes, « Tout afficher », « Afficher plus ») ; Sorties populaires (puces Tout / Albums / Singles / EP, « Dernière sortie » en premier, « Voir la discographie ») ; « Avec {artiste} » (playlists) ; « À propos » (rang « Nº 130 dans la catégorie Top Artists », S'abonner, bio) ; « Les fans aiment aussi » (cercles d'artistes).
Menu ⋮ : Partager, S'abonner, **Ne pas diffuser cet artiste**, Lancer un Jam, Accéder à la radio liée à l'artiste, Signaler, Afficher le code Spotify.

### Menus
- **Titre dans une playlist** : Partager, Ajouter aux Titres likés, Ajouter à la playlist, **Masquer dans cette playlist**, Ajouter à la file d'attente, Accéder à la file d'attente, Accéder à l'album, Accéder à l'artiste, Lancer un Jam, Exclure le titre du profil d'écoute, Accéder à la radio liée au titre, Afficher les crédits du titre, Afficher le code Spotify.
- **Playlist de Spotify enregistrée** (un Mix) : Partager, Supprimer de la Bibliothèque, Télécharger, Activer le mix, Ajouter à une autre playlist, Lancer un Jam, Déplacer vers le dossier, Ajouter à votre profil, Exclure la playlist du profil d'écoute, Afficher le code Spotify.
- **Album** : Partager, Ajouter à Bibliothèque, Télécharger, Accéder à l'artiste, Ajouter à la file d'attente, Accéder à la radio liée à l'album, Ajouter à la playlist, Afficher le code Spotify, Informations juridiques.
- En-tête d'album : titre, artiste cliquable, « Album • 4 juin 1984 » (date complète), puis ⊕, ↓, Partager, aléatoire, lecture.

### Recherche
- En cours de saisie : suggestions de requêtes (chacune avec une flèche ↖ « Ajouter une suggestion » qui complète le champ), puis l'artiste, puis des albums et des titres (⊕ ou ⋮). Spotify cherche donc pendant la frappe. **[S] SEVENZ ne le fait pas, par choix** (validation explicite).
- Après validation : puces Toutes / Titres / Vidéos / Playlists / Albums / Artistes. Ligne Artiste avec bouton « S'abonner », carrousel « Avec Daft Punk » (dont la radio), puis une liste mêlée (playlist, albums, profil, titres).

### Accueil (ordre relevé)
Puces Tout / Musique / Podcasts / Livres audio ; grille de raccourcis ; « Vous pourriez aimer » (sponsorisé) ; « Vendredi = nouveautés » ; « Récents » ; « Réécoutez vos anciens favoris » ; **Radios recommandées** ; « Plus du genre de {artiste} » ; « Les meilleures playlists » ; « Vos émissions » ; « Vos mix préférés » ; bloc artiste (Radio + playlists) ; « Sur la base de vos écoutes récentes » ; « Place au contenu que vous aimez » ; **Radio tendance** ; bloc artiste (Radio + playlist) ; album ; « Conçu pour {pseudo} » (Daily Mix) ; « Vos playlists » ; « Albums avec des titres que vous aimez » ; « Bande-son de votre vendredi après-midi » (daylist, mix de niche) ; Détente ; Flashback ; « Pour les fans de {artiste} » ; Soirée ; Happy ; « Conçu pour toi » (grande carte avec « Écouter un extrait de la playlist ») ; « Best-of des artistes » (This Is) ; « Recommandations du jour » ; bloc artiste (This Is + Radio) ; Sad Songs ; « À chanter en chœur ».

### Hub « Conçu spécialement pour vous » (tuile de la Recherche)
C'est ainsi que Spotify range ce qui est fabriqué pour l'utilisateur :
- **Rien qu'à vous** : daylist, En boucle, En boucle : flashback
- **Conçu spécialement pour nous** : Créer un Mix à plusieurs
- **Vos mix par genre** (« Mix {genre} »)
- **Vos mix par artiste** (« Mix {artiste} », sous-titre : 3 artistes voisins)
- **Vos mix par décennie** (« Mix Années {décennie} »)
- **Vos Mood Mixes** (« Mix {humeur} »)
- **Your Niche Mixes** (« 90s Hip Hop music for you. Also try … »)
- **Découvrir les nouveautés** : Radar des sorties (vendredi), Découvertes de la semaine (lundi)
- **Vos Daily Mix** (1 à 6)

Couverture des Mix : photo, bande de couleur en bas, nom « Mix Jazz » sur la bande.

---

## 3. Radio : écarts entre Spotify et SEVENZ

État de SEVENZ relu dans le code le 18/12 (`server/discovery/*`, `index.html` vers les lignes 14540 et 14881).

| # | Spotify [O] | SEVENZ aujourd'hui | Écart |
|---|---|---|---|
| R1 | Liste de 50 titres, graine en 1, artiste de départ **toutes les 5 places**, featurings en plus | Lots de 20, 2 titres par artiste au plus par lot, aucune place réservée à la graine | **Majeur.** Chez nous, l'artiste de départ se dilue : c'est sans doute le « il manque quelque chose » |
| R2 | « Radio {titre} » pour une radio de titre | « Radio {artiste} » même pour une radio de titre | Titre faux |
| R3 | La radio s'enregistre dans la Bibliothèque comme playlist « Conçue pour… », filtre « Par Spotify » | Impossible de l'enregistrer | Manque |
| R4 | Radio depuis le menu d'un album (en réalité une radio d'artiste ouverte sur un titre de l'album) | Absente | Manque |
| R5 | Zapper et sauvegarder influencent les recommandations (texte officiel) ; ✕ « Masquer dans cette playlist » dans le lecteur | Skip et like ne remontent pas au moteur radio ; seul « Ne plus recommander » le fait | **Majeur** côté moteur |
| R6 | Pas de 👍/👎 ni de curseur sur la page radio | 👍/👎 + curseur Rassurant ↔ Aventureux | [S] choix SEVENZ, à garder ou retirer selon toi |
| R7 | Durée seule (« 2 h 33 min ») | « N titres · durée » | Détail |
| R8 | Section « Vous devriez aussi aimer » après la liste | Rien | Manque |
| R9 | Le lecteur affiche « Lecture à partir de Playlist / Radio X », la file « Lecture en cours : Radio X » | « Radio {artiste} » | Proche, à aligner |
| R10 | Pochette : 3 cercles sur aplat, « RADIO » + logo + nom sur la carte de l'Accueil | Pochette générée : aplat, photo ronde et deux voisins, étiquette « Radio », nom | Déjà proche ; vérifier les proportions (≈ 88 / 63 px sur un carré de 168) |
| R11 | Radios à l'Accueil : « Radios recommandées », « Radio tendance », blocs artiste Radio + This Is | « Radios recommandées » (top 5 artistes, à partir de 5 écoutes), « Radios par décennie » | Partiel |
| R12 | Radio dans la recherche (« Avec {artiste} ») | Absente | Manque |
| R13 | Action « Lancer la radio » dans la notification média | Absente | Manque (natif) |

### Ce que je propose de changer dans le moteur, par ordre d'impact

1. **Squelette fixe de 50** : graine en 1 ; un titre de l'artiste de départ aux places 6, 11… 46, choisi parmi ses titres populaires, plafonné s'il en manque ; les 40 autres places pour les artistes proches, chacun 1 à 7 fois selon sa proximité ; jamais deux fois de suite le même artiste principal. On garde la réalimentation par lots, mais chaque lot suit ce rythme 1 sur 5.
2. **Brancher le skip, le like et l'écoute à 80 %** sur `/api/radio/feedback`. Le serveur sait déjà les traiter (`feedback.js`) ; c'est le client qui ne les envoie pas.
3. **Renouveler les candidats** quand le vivier s'épuise (aujourd'hui `fetchMoreCandidates` rappelle la même graine avec le cache) : repartir des artistes proches les mieux notés.
4. **Titre « Radio {titre} »** pour une radio de titre.
5. **Enregistrer la radio en Bibliothèque** (playlist figée de 50, sous-titre « Conçue pour toi », visible avec le filtre Playlists).
6. Radio depuis le menu d'un album ; carte radio dans les résultats de recherche ; « Vous devriez aussi aimer ».

---

## 4. Mis en place le 18/12 (non commité, non déployé)

- **Rythme Spotify** (R1) : premier lot de 49 titres (50 avec la graine), artiste de départ aux positions 5, 10, 15… et nulle part ailleurs en artiste principal, jamais deux fois de suite le même artiste. Source dédiée aux titres de l'artiste de départ (Deezer, 25 puis 50 titres). `sequencer.js`, `candidates.js`, `routes/radio.js`.
- **Graine en tête** : l'app place le titre de départ en 1. Si c'est le titre en cours, il continue sans reprendre à zéro.
- **Retours d'écoute** (R5) : skip (avant 80 %), like (cœur ou menu) et écoute à 80 % partent vers `/api/radio/feedback`. Un signal perdu repart avec `/radio/next`. Deux skips ne bannissent plus l'artiste de départ ; un « Ne plus recommander » si.
- **Renouvellement** : la réalimentation part de pivots, des artistes proches déjà servis (les mieux reçus d'abord), via leurs artistes proches sur Deezer et les titres similaires Last.fm. Jamais à partir d'un titre lui-même issu d'un pivot, pour éviter la dérive. Mesuré : 249 titres sans fin de radio contre 91 avant ; l'artiste de départ tient ses places sur ~155 titres.
- **Titre** (R2) : « Radio {titre} » sur la page et dans le lecteur ; le menu du lecteur dit « Lancer la radio du titre ».
- ⚠️ **Last.fm** : la clé reçoit « Pro Required » (erreur 33) sur tous les appels (titres similaires, artistes proches, tags, époques). La radio ne tourne que sur Deezer (et TIDAL si configuré) tant que ce n'est pas réglé.
