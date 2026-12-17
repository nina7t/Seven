# SEVENZ — Audit complémentaire : direction artistique et motion design

Date : 14/12/2026. Complète `docs/AUDIT-UX-SEVENZ.md` (audit technique). **Lecture seule : aucune ligne de code modifiée**, `index.html` n'a pas été touché (une autre session y écrit).

## 0. Ce que j'ai réellement vu, et ce que je n'ai pas pu voir

Trois niveaux de preuve, utilisés partout dans ce document :

| Marque | Sens |
|---|---|
| **[OBS]** | Observé sur une capture PNG de `docs/spotify-compare/` (j'ai ouvert les images : `side/_all.png`, `lib_list`, `lib_grid`, `lib_sort_sheet`, `lib_longpress`, `search_browse_scrolled`, `search_results`, `playlist_empty`). |
| **[CODE]** | Lu dans `index.html` (n° de ligne). Je n'ai **pas vu tourner** l'animation. |
| **[PROP]** | Proposition de ma part, ni observée ni mesurée. |

**Limite majeure.** Les 14 captures sont des images fixes. **Aucune animation n'a été observée**, ni chez Spotify ni chez SEVENZ. Toute la partie motion est donc [CODE] ou [PROP]. Pour Spotify, je n'ai aucune donnée de mouvement : toute valeur « cible » ci-dessous est une hypothèse à valider par vidéo (voir §6).
Absentes des captures : le lecteur plein écran, le mini-lecteur de SEVENZ (rien ne jouait), l'accueil, les pages artiste/album/playlist remplie. Je ne peux donc **rien affirmer [OBS]** sur ces écrans. Les captures sont sur Android 1260×2800 ; je n'ai rien sur iPhone.

---

## 1. Direction artistique — comparaisons observées

### 1.1 Constat d'ensemble [OBS]

La structure est déjà très proche : mêmes marges (16 px), mêmes pas de ligne (80/64/56 px), mêmes tailles de pochettes, même vert, mêmes puces. **Ce qui sépare encore SEVENZ de Spotify n'est pas la géométrie, c'est le poids visuel.** Sur `side/_all.png`, en plissant les yeux, SEVENZ lit « plus gris, plus fin, plus plat » : le texte est plus léger, les icônes plus maigres, les fonds sans modelé. Quatre causes, détaillées ci-dessous : graisse, icônes, en-tête, barre de navigation.

### 1.2 Typographie : Albert Sans vs la police de Spotify [OBS]

- **lib_list / lib_sort_sheet / search_results** : à corps égal, les titres de ligne SEVENZ sont nettement plus légers. Chez Spotify « CREAT_DEV », « Daft Punk Greatest Hits », les options de « Trier par » sont en medium/semi-gras ; chez SEVENZ ils tombent en regular. Le h1 « Bibliothèque » est lui aussi un cran sous le gras de Spotify.
- **Les titres de section (« Discographie », « Titres recommandés ») sont, eux, bien calés** : SEVENZ y est en gras et le rendu est comparable. L'écart est donc **sur les graisses intermédiaires** (400 vs 500), pas sur les titres forts.
- **Inversion de hiérarchie dans le menu contextuel (lib_longpress)** : l'en-tête « Découvertes de la semaine » est en **gras** chez SEVENZ, alors que Spotify met le titre de la feuille en medium et laisse les entrées en medium aussi. Résultat : chez SEVENZ le titre de la feuille domine les actions ; chez Spotify, tout est au même niveau et c'est le sous-titre gris qui descend.
- **Chiffres et capitales** : Albert Sans a une hauteur de capitale plus basse (12,7 → 11,3 px selon `ECARTS.md`) et une chasse un peu plus large. C'est inhérent à la police ; ne pas essayer de le compenser par la taille (on casserait les largeurs de ligne qui, elles, sont à ±1 px).
- **Césure** : `search_browse_scrolled` montre les tuiles de genre de Spotify avec des mots coupés (« Classe-ments », « spéciale-ment ») ; c'est leur choix de grille étroite, pas à copier.

**Proposition [PROP]** : s'appuyer sur la variabilité d'Albert Sans (100–900) au lieu des seuls paliers 400/700. Rôles typographiques proposés (graisses seulement ; les tailles actuelles restent) :

| Rôle | Aujourd'hui [CODE/OBS] | Proposé [PROP] |
|---|---|---|
| Titre de page (h1) | 700 | 800 |
| Titre de section | 700 | 700–800 |
| Titre de ligne / option de feuille / puce | 400 | 500 |
| Titre de feuille (menu contextuel) | 700 | 500–600 |
| Métadonnée grise | 400 | 400 (ne pas toucher) |
| Libellé de barre de navigation | 400 | 500 actif, 400 inactif |

Les `650` isolés et les `900` sont à examiner au cas par cas. Valider **à l'œil sur appareil** : une graisse variable rend différemment sur Android (Skia) et sur iPhone (CoreText).

### 1.3 Icônes (Tabler) [OBS]

- **Trait trop fin et glyphes plus petits que Spotify.** Dans `lib_longpress`, les icônes de la feuille (partager, ajouter, crayon, corbeille, épingle) ont un trait nettement plus mince et un cadre plus petit que celles de Spotify, qui sont plus grandes (~22 px) avec un trait plus appuyé. Le « + » et la loupe de l'en-tête sont, eux, très proches.
- **Barre de navigation (lib_list, search_results)** : c'est l'écart le plus visible de tout le jeu de captures.
  - Chez Spotify, l'onglet actif change de **forme** (icône pleine, plus grasse) *et* de couleur. Chez SEVENZ l'icône « Bibliothèque » active reste la même ligne fine, seule la couleur change (gris → blanc). L'état actif se lit mal.
  - Les libellés SEVENZ sont plus petits, plus gris et plus maigres ; le libellé inactif est presque illisible sur le fond. À vérifier au contraste (§5, C3).
  - Le fond de la barre SEVENZ s'arrête net (aplat plus foncé que le contenu) ; chez Spotify elle se fond avec le contenu.
- **Flèche retour (playlist_empty)** : chevron `stroke-width:2.2` [CODE], cohérent avec les autres chevrons, bon.
- **Icônes de l'en-tête de playlist vide** : le crayon et le « ⋮ » flottent à gauche de la marge de 16 px (le crayon dépasse la marge), sans taille tactile visible. **Alignement optique à corriger** : le glyphe doit commencer à la marge, pas la zone de toucher.

**Proposition [PROP]** : fixer **une** épaisseur de trait (par exemple 1,75–2 px pour 22 px) pour toute l'iconographie hors navigation, et créer une **paire outline/plein** pour les 4 onglets (via la variante `-filled` de Tabler, si les 4 glyphes existent ; sinon `fill: currentColor` sur un tracé dédié). Ne pas mélanger les épaisseurs dans une même feuille.

### 1.4 En-têtes, fonds et profondeur [OBS]

- **Bibliothèque (lib_list)** : fond d'en-tête en **dégradé** gris → noir chez SEVENZ, uni #121212 chez Spotify. Le dégradé est visible comme une « bande » entre les puces et la liste, avec un filet foncé. Spotify n'a qu'une ombre très légère sous les puces. Cela contredit aussi ta règle « pas de dégradé décoratif ». **À supprimer** (déjà listé dans `ECARTS.md`, jamais confirmé corrigé).
- **Logo de l'avatar** : disque **blanc pur** avec une croix bleue, la tache la plus lumineuse de l'écran. Chez Spotify l'avatar est un disque coloré sobre avec une initiale. L'œil est attiré par l'avatar avant le titre. Proposition : avatar à fond aplati (couleur de marque en aplat, ou initiale sur gris), même diamètre.
- **Page playlist vide (playlist_empty)** : la pochette-vide porte une **ombre portée diffuse** et un dégradé gris plein haut ; le haut de page est un gris uniforme qui ne ressemble pas à une teinte ambiante (rien à extraire d'une playlist vide, d'où le gris neutre). C'est l'un des rares endroits avec une ombre diffuse ; à retirer.
- **Feuilles (lib_sort_sheet, lib_longpress)** : fond #1f1f1f, rayon haut, poignée : conformes. La feuille SEVENZ est 6 px trop haute (mesuré). L'**assombrissement du fond** derrière la feuille est plus fort chez SEVENZ dans `lib_sort_sheet` (le texte sous la feuille est presque invisible) ; chez Spotify on devine encore la liste. Un voile plus léger garde la profondeur (la page reste « sous » la feuille).
- **Puce active (lib_longpress, fond assombri)** : puce « Playlists » verte avec texte vert sombre ; sur `lib_filter_playlists` la puce est vert vif et texte noir, ce qui est le bon contraste. À vérifier : l'état « assombri » n'est qu'un effet du voile.

### 1.5 Densité et rythme [OBS]

- **lib_list** : rythme vertical quasi identique à Spotify (pas de 80 px). Bon.
- **lib_grid** : chez SEVENZ, **le titre sur 2 lignes + le sous-titre sur 1 ligne créent des rangées de hauteur irrégulière** (la 2ᵉ rangée démarre plus bas que celle de Spotify, et les lignes de texte n'ont pas la même base d'une colonne à l'autre). Spotify coupe à 1-2 lignes avec un pas constant. Proposition : réserver la hauteur du bloc texte (2 lignes de titre + 1 de sous-titre) pour que la grille garde un pas fixe.
- **search_results** : les puces SEVENZ sont plus larges (padding) et leur rangée est plus courte (3 puces au lieu de 7). Sous le carrousel, une **barre de défilement horizontale** grise est visible (confirmée sur la capture, sous la première carte). Chez Spotify, aucune.
- **search_browse_scrolled — défaut visible** : chez SEVENZ le titre « Rechercher » et l'avatar **passent sous l'heure et les icônes système**. Spotify masque tout sous la barre d'état par un aplat opaque. C'est le défaut le plus choquant de toutes les captures.
- **Tuiles de genre (search_browse_scrolled)** : bien reproduites (couleur en aplat, pochette inclinée en bas à droite). Écart : chez Spotify la pochette est **rognée par le bord** de la tuile (elle sort du cadre), chez SEVENZ elle est plus petite et entièrement dedans, ce qui donne un rendu plus « timbre » que « sticker ».

### 1.6 Couleurs [OBS + CODE]

- Le **vert #1ED760** est identique sur les puces et les coches. Les gris de surface sont identiques à l'œil (#121212 fond, #1f1f1f feuilles).
- **Incohérences d'état** (cf. audit technique C3/C4) : piste en cours verte presque partout, violette dans la liste d'album [CODE l.2091] ; badge « Offline » en #4CAF50 [CODE l.4422]. Décision demandée par toi : tout l'actif passe au vert principal, le violet disparaît de l'état fonctionnel.
- **Blanc #FFFFFF** : conservé, comme demandé, pour le texte principal et la barre de recherche (confirmée blanche sur les deux apps). À consigner dans un `DESIGN.md` pour que la règle « jamais de blanc pur » ne soit plus opposée à ce choix.
- **Le gris des textes secondaires** (sous-titres, libellés inactifs) : SEVENZ semble un peu plus sombre que Spotify sur les libellés de navigation. À mesurer au pixel avant de toucher (ne pas deviner).

### 1.7 Ce qui est bon et à ne pas toucher [OBS]

Marges et pas verticaux, pochettes (carré = objet, cercle = personne), taille et positions de `create_name`, structure des feuilles, tuiles de genre, boutons « S'abonner », bouton blanc « Ajouter à cette playlist », puces vertes actives.

---

## 2. Motion design : ce que le code fait aujourd'hui (aucun n'a été observé)

Tout ce qui suit est **[CODE]**. Le comportement réel à l'écran est **à confirmer sur appareil**.

| Élément | Comportement dans le code | Réf. |
|---|---|---|
| Ouverture du lecteur | `translateY(100%) → 0`, 0,3 s, `cubic-bezier(.3,0,0,1)` ; rien d'autre ne bouge (pas de pochette partagée, pas de fond du mini-lecteur qui s'étend) | l.4960 |
| Fermeture du lecteur | 0,22 s, `cubic-bezier(.8,0,1,1)` (courbe d'accélération pure) | l.16647 |
| Glissé de fermeture | Suit le doigt à **0,55×** de la distance, avec un **fondu d'opacité** (jusqu'à −60 %). Seuil de lâcher à 100 px de distance, **sans tenir compte de la vitesse**. Retour/renvoi toujours en 0,22 s `ease-out`. Zone active : poignée et barre du haut seulement | l.16663–16720 |
| Interruption du glissé | Le début de geste ne lit pas la position courante : attraper le lecteur en plein retour provoque probablement un saut (à confirmer) | l.16664 |
| Couleur ambiante du lecteur | `@property` enregistrées + transition 0,55 s sur le bureau. **Sur mobile (≤ 768 px), une règle plus spécifique redéfinit le fond avec `--np-ambient-rgb` (non enregistrée) et remplace la liste de transitions par `transform` seul** : la couleur d'ambiance **saute probablement** à chaque changement de morceau sur téléphone. | l.4958–4960 vs l.5085 |
| Changement de morceau | Informations : `translateX` du titre 0,2 s au balayage du mini-lecteur ; pas de transition de pochette identifiée | l.16754 |
| Pages | `mainContent` entier : `translateX(±28 px)` + fondu, 250 ms ; onglet : `translateY(8 px)` + fondu, 200 ms. Le contenu **arrive** mais l'ancienne page **ne part pas** (pas de croisement, pas de parallaxe) | l.8796–8815 |
| Boutons de transport | `transform` avec `--press-settle` 0,26 s, `cubic-bezier(.2,.8,.25,1)` ; pop de l'icône lecture 0,18 s | l.1258–1276, 5241 |
| Feuilles du bas | `translateY(100%) → 0`, 0,28 s, trois variantes de courbes (`.3,0,0,1` / `.16,1,.3,1`) ; pas de suivi du doigt sur la feuille elle-même | l.4908, 5647 |
| File d'attente | Panneau latéral `translateX(100%)`, 0,3 s | l.15126 |
| Balayage de ligne | 0,18 s `(.3,0,0,1)` | l.16885 |
| Mouvement réduit | Respecté (9 blocs) | |

### Ce que ça veut dire visuellement (hypothèses issues du code, à vérifier)

1. **Le plein écran est un rideau.** La pochette du mini-lecteur et celle du plein écran n'ont aucun lien : c'est la plus grande rupture de continuité de l'app.
2. **Le suivi du doigt est « mou » et ne se prolonge pas.** Le facteur 0,55 donne une résistance voulue, mais l'opacité qui baisse change l'impression de matière (le lecteur devient translucide plutôt que de glisser). La fin du geste ne tient pas compte de l'inertie : un petit coup de pouce rapide ne ferme pas.
3. **La couleur d'ambiance change sans transition sur téléphone** (contradiction avec le commentaire du code qui promet une interpolation).
4. **Trop de courbes différentes** pour la même catégorie (feuille : trois courbes ; durée : une dizaine de valeurs). Chaque élément « sonne » un peu différemment.

---

## 3. Chorégraphie proposée [PROP]

Principe directeur : **un seul vocabulaire de mouvement**. Deux courbes, quatre durées, des gestes qui suivent le doigt 1:1, des transitions interruptibles. Aucune animation décorative ajoutée.

### 3.1 Vocabulaire commun

| Jeton | Valeur de départ | Usage |
|---|---|---|
| `--ease-standard` | `cubic-bezier(.3, 0, 0, 1)` (existe déjà : `--ease-out`) | entrée, déplacement, expansion |
| `--ease-exit` | `cubic-bezier(.4, 0, 1, 1)` | sortie rapide (éviter `.8,0,1,1`, trop sèche) |
| `--dur-press` | 120 ms | retour tactile |
| `--dur-fast` | 200 ms | puces, bascules, balayage de ligne |
| `--dur-sheet` | 280–300 ms | feuilles, pages, plein écran |
| `--dur-ambient` | 500 ms | couleur d'ambiance |

Les valeurs sont **des points de départ**. Elles se règlent sur vidéo Spotify, pas sur mon avis.

### 3.2 Mini-lecteur → plein écran (priorité 1)

Ce qui doit être continu, dans l'ordre :
1. **Pochette** : animation FLIP de la miniature du mini-lecteur vers la grande pochette (taille + position), pas de fondu croisé. Peu risquée : seule la pochette est animée, pas le lecteur audio.
2. **Fond** : la teinte du mini-lecteur (verte/ambiante) s'étend en fond du plein écran ; le haut du plein écran prend la couleur ambiante, pas un noir qui apparaît.
3. **Titre / artiste** : se déplacent vers leur place, fondu court (≤ 150 ms) retardé de ~60 ms, pour que la pochette parte la première.
4. **Commandes** : apparaissent en dernier (fondu, pas de glissement), car elles ne correspondent à rien dans le mini-lecteur.
5. **Pendant le glissé** : la progression de l'animation **est** la position du doigt (0 = mini, 1 = plein). Un seul paramètre pilote pochette, fond, textes : le geste est donc réversible à tout instant.
6. **À la fermeture par glissé** : **retirer le fondu d'opacité** ; le lecteur doit glisser comme une carte opaque. Lâcher : décision selon **vitesse et distance** (par ex. vitesse > ~0,5 px/ms *ou* > 35 % de la hauteur), puis spring ou ease-out qui part de la vitesse du doigt.
7. **Fermeture par le bouton** et **par le retour Android** : même animation que le geste, jouée à l'envers.

Implémentation à privilégier : Web Animations (`element.animate()`) avec contrôle de `currentTime` pendant le geste, plutôt que des `transition` CSS : c'est ce qui rend l'animation interruptible. Le commentaire l.8793 écarte `startViewTransition` (WebView Android) : le garder.

### 3.3 Couleurs ambiantes

- Rendre la **couleur d'ambiance interpolable sur mobile** : supprimer la double définition (l.4958) au profit des propriétés enregistrées, et conserver la liste de transitions. Durée ~500 ms, `ease-standard`.
- Appliquer la même teinte (atténuée) au mini-lecteur pour qu'il se « rattache » au lecteur.
- **Garde-fous** : le calcul des couleurs reste celui existant ; ne tirer la teinte que d'une pochette déjà chargée (pas de flash gris à l'arrivée) ; contraste texte/fond ≥ AA, vérifié sur 10 pochettes très claires et très sombres.
- Les couleurs d'ambiance sont **une vraie force** de l'app : ne pas les uniformiser vers le vert. Seuls les **états actifs** vont vers le vert.

### 3.4 Changement de morceau

- La pochette change par **fondu croisé** (150–200 ms), jamais par un saut ; l'ancienne reste jusqu'à ce que la nouvelle soit décodée.
- Le titre et l'artiste : fondu seul, sans glissement vertical.
- La couleur d'ambiance suit en 500 ms (§3.3).
- Balayage gauche/droite sur le mini-lecteur : le titre suit le doigt 1:1, l'ancien sort et le nouveau entre du côté opposé. Il existe déjà dans le code (l.16722) ; ne régler que durée/courbe.

### 3.5 Boutons et micro-interactions

- Retour tactile unique : `scale(.96)` + léger assombrissement, `--dur-press`, relâchement `--dur-fast`. Sans rebond.
- Lecture/pause : l'état change par **morphing de l'icône** ou fondu croisé court ; le pop actuel (0,18 s) est acceptable, à vérifier visuellement.
- Cœur (like) : un seul retour discret (changement de couleur + court `scale(1.15)→1`), haptique déjà présent.
- Puces actives : transition de fond/texte 120–150 ms ; pas de glissement.
- Pas de ripple Material en plus du retour existant.

### 3.6 En-têtes dynamiques au scroll

- Pages album/artiste/playlist : le titre apparaît dans la barre collante quand le gros titre sort de l'écran (fondu piloté par le scroll, pas par un seuil brusque) ; le fond de la barre passe de transparent à la couleur ambiante.
- La pochette se réduit légèrement et s'estompe en remontant (parallaxe très faible).
- **Bibliothèque / Recherche** : en-tête opaque, **aplat #121212 jusqu'au bas de la barre d'état** pour corriger le défaut observé (§1.5).
- Tout est piloté par `scrollTop` avec `requestAnimationFrame` (pas de `scroll` brut non throttlé).

### 3.7 Feuilles du bas

- Une seule implémentation (`_openSheet` ou `.np-sheet`), une seule courbe.
- **Suivi du doigt** : on peut tirer la feuille vers le bas ; lâcher selon vitesse/distance ; voile qui s'éclaircit proportionnellement.
- Voile plus léger qu'aujourd'hui (§1.4) ; la page reste lisible derrière.
- Retour Android ferme la feuille avec l'animation inverse.

### 3.8 File d'attente mobile

- Feuille du bas plein écran, pas panneau latéral. Lignes de 64 px, pochette 48 px, poignée `ti-grip-vertical` à droite.
- Le réordonnancement : élément saisi **soulevé** (échelle 1,02, fond un cran plus clair, pas d'ombre diffuse), les voisines s'écartent en 150 ms.
- Piste en cours en haut, séparée de « À suivre », titre en vert (actif).
- Ne **pas** toucher à la logique de file ni à l'audio : uniquement la présentation et la capture du geste.

### 3.9 Transitions entre pages

- Aller : la nouvelle page entre par la droite (~100 % → 0) **et** l'ancienne recule de 20–30 % avec un léger voile ; durée `--dur-sheet`.
- Retour : l'inverse, et **le geste de bord suit le doigt** (position = progression), annulable.
- Onglets : pas de glissement horizontal, fondu court (≤ 150 ms) ; **chaque onglet garde son état et son scroll** (cf. audit technique B1).
- Animer la zone de contenu, pas la barre de navigation ni le mini-lecteur.

---

## 4. Plan de travail proposé (rien n'est lancé)

Ordre fondé sur ce qui se voit le plus et coûte le moins :

1. **Défauts visibles sans débat** : masque opaque sous la barre d'état (search_browse_scrolled), fond d'en-tête de Bibliothèque en aplat, barre de défilement horizontale sous les carrousels, feuille « Trier » 6 px trop haute.
2. **Graisses et icônes** : paliers de graisse §1.2, épaisseur de trait unique, icônes pleines pour l'onglet actif. Grand effet visuel, aucun risque fonctionnel.
3. **Jetons de mouvement** (§3.1) : 2 courbes, 4 durées, remplacement sans changer le rendu.
4. **Couleur ambiante interpolable sur mobile** (§3.3) : petite correction CSS, gain visible immédiat.
5. **Mini-lecteur → plein écran** (§3.2), avec geste réversible.
6. **Feuilles + file d'attente mobile** (§3.7, §3.8).
7. **En-têtes dynamiques** (§3.6) et **transitions de pages** (§3.9).
8. **Navigation par onglet** (audit technique B1), en dernier : c'est de l'architecture, pas du visuel.

Chaque étape est testable seule et réversible par `git`.

---

## 5. Critères de validation

Chaque critère est mesurable ; « à l'œil » seul n'est pas un critère.

**A. Statique (comparaison côte à côte, mêmes données)**
- A1. Sur `lib_list`, `lib_sort_sheet`, `lib_longpress`, `search_results`, l'encre par surface des titres est à ±5 % de Spotify (méthode de `ECARTS.md`, PIL).
- A2. Aucune icône d'une même feuille n'a une épaisseur de trait différente des autres (±0,25 px).
- A3. L'onglet actif de la barre est identifiable **sans la couleur** (forme pleine vs ligne) : test en niveaux de gris.
- A4. Zéro dégradé de fond sur les en-têtes de Bibliothèque et de Recherche ; zéro `box-shadow` diffus hors lecteur.
- A5. Aucun contenu visible sous la barre d'état après défilement, sur Android et sur iPhone à encoche.
- A6. Grilles : pas vertical constant à ±1 px entre rangées quelle que soit la longueur des titres.

**B. Couleur**
- B1. Texte sur fond ambiant ≥ 4,5:1 (3:1 pour le texte ≥ 18 px gras) sur un jeu de 10 pochettes (très claires, très sombres, saturées).
- B2. Tous les états « actif/en cours » utilisent `--accent` (#1ED760) ; zéro `#A57BFF` ou `#4CAF50` dans un état fonctionnel.
- B3. La couleur d'ambiance **interpole** au changement de morceau sur téléphone (capture vidéo, 3 images intermédiaires distinctes).

**C. Mouvement (sur appareil réel, enregistrement d'écran à 60 i/s)**
- C1. Aucune image dupliquée > 2 d'affilée pendant l'ouverture/fermeture du lecteur, du glissé de feuille et d'un changement de page (appareil milieu de gamme).
- C2. Pendant le glissé, la position à l'écran suit le doigt à ≤ 1 image de retard (≤ 16 ms).
- C3. Un geste lâché à mi-course repart à **la vitesse du doigt** (pas d'accélération à zéro).
- C4. Un geste ou un appui pendant une animation la prend en charge **sans saut** (inversion : l'animation repart de sa valeur courante).
- C5. La pochette du plein écran est, sur l'image 50 %, entre sa taille et sa position de départ et d'arrivée (pas de fondu croisé de deux pochettes distinctes).
- C6. `prefers-reduced-motion` : toutes les transitions de mouvement deviennent des fondus ≤ 100 ms ou des coupes ; aucune translation.
- C7. Aucune durée ni courbe en dur hors des jetons (recherche `grep` de `cubic-bezier(` et `transition:`).

**D. Non-régression**
- D1. Moteur audio, API, recherche validée explicitement, retour Android, gestes existants : comportement identique (même suite de tests, `npm test` et tests Android existants).
- D2. Aucune nouvelle dépendance ni bibliothèque d'animation.

---

## 6. Ce qu'il manque pour auditer le motion pour de vrai

Sans vidéo, toute chorégraphie « Spotify » reste une supposition. Capture à faire (lecture seule, sans toucher à ton compte) :

- **Android** : `adb shell screenrecord --time-limit 15 --bit-rate 16000000 /sdcard/x.mp4` (60 i/s si l'appareil le permet), ou `scrcpy --record`. Une scène par fichier.
- **Scènes Spotify à filmer (SEVENZ idem)** : ouverture/fermeture du lecteur par bouton et par glissé ; glissé interrompu à mi-course ; changement de morceau (suivant, balayage du mini-lecteur) ; ouverture d'une feuille « ⋮ » et fermeture par glissé ; ouverture d'un album puis retour (bouton et geste de bord) ; changement d'onglet ; défilement d'une page album (en-tête collant) ; file d'attente (ouverture, réordonnancement) ; appui sur un bouton de transport.
- **Analyse** : `ffmpeg -i x.mp4 -vf fps=60 frames/%04d.png`, lecture image par image ; durée = nombre d'images / 60 ; courbe estimée en traçant la position d'un repère (pochette, bord de feuille) image par image.
- **Côté SEVENZ**, je peux produire les mêmes captures moi-même si l'appareil est branché en ADB. **Je ne le ferai pas pendant que tu testes à la main** (consigne mémorisée).

## 7. Décisions à prendre avant de coder

1. Valider (ou corriger) les paliers de graisse du §1.2 sur un écran réel, pas sur ma lecture de captures.
2. Valider le principe « icône pleine pour l'onglet actif » (§1.3) : cela change la barre de navigation.
3. Confirmer le retrait de l'**ombre** et du **dégradé** résiduels (playlist vide, en-tête de Bibliothèque).
4. Confirmer que le **fondu d'opacité du glissé du lecteur** disparaît (§3.2).
5. Attendre ou non les vidéos Spotify avant d'arrêter les durées (§3.1) : mon avis, **oui pour les durées, non pour les corrections de §4 étape 1 à 4**, qui ne dépendent pas de la vidéo.
6. Autre session en cours sur `index.html` : se coordonner (ou travailler sur une branche) avant toute modification.
