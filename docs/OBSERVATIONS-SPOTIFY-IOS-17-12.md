# Spotify iOS : sélection d'un titre, relevé image par image

17/12/2026. Source : un enregistrement d'écran de Spotify sur iPhone (118 s, 384×832, jusqu'à 60 images/s, cadence variable). La vidéo n'est pas versionnée : le dépôt est public et elle montre un compte personnel.

Étiquettes : **[observé]** = mesuré sur la vidéo · **[hypothèse]** = déduit, à confirmer · **[SEVENZ]** = choix propre à l'app.

## Limites

- Un seul toucher sur une ligne de titre (playlist personnelle, compte gratuit). La lecture a été remplacée par une publicité au bout de 230 ms. On ne voit donc ni la durée de chargement réelle, ni la pause d'un titre actif dans une liste, ni un second toucher sur le même titre.
- iPhone seulement : **aucune donnée Android**.
- La vidéo ne montre pas le doigt : le délai entre le contact et la première réaction n'est pas mesurable.
- En vidéo, 1 px ≈ 1 point iOS (largeur 384 pour un écran d'environ 393 pt).

## Chronologie du toucher (t = 0 à l'appui visible)

| t | Événement | Statut |
|---|---|---|
| 0 ms | Le fond de la ligne fonce d'un coup : #131313 → #010101 | [observé] |
| +33 → +83 ms | Le fond revient : 1 → 7 → 15 → 19, soit environ 80 ms, en ralentissant | [observé] |
| +83 ms | En une seule image : titre vert, égaliseur à gauche du titre, titre décalé d'environ 17 px | [observé] |
| +83 ms | Les barres bougent déjà alors que le son n'est pas parti | [observé] (un seul changement de hauteur visible en 180 ms : rythme non mesurable) |
| +150 ms | Mini-lecteur : titre, artiste et pochette changent dans la même image. La pochette n'est pas chargée, la case est vide | [observé] |
| +150 → +235 ms | Un carré gris foncé (#181818) s'installe à la place de la pochette | [observé] |
| +185 → +435 ms | La couleur de fond du mini-lecteur glisse vers la nouvelle teinte, environ 250 ms, douce aux deux bouts | [observé] |
| ensuite | La publicité prend la place : ligne de nouveau blanche et sans égaliseur en une image, puis titre qui revient à sa place en glissant (16 px, environ 250 ms, après environ 33 ms d'attente, courbe douce aux deux bouts) | [observé] |

## Égaliseur [observé]

- 3 barres d'environ 2 px, une tous les 3,5–4 px, environ 10 px de large au total.
- Pied commun posé sur la ligne de base du titre. Hauteur maximale d'environ 11 px, la hauteur des capitales du titre. Hauteurs relevées : 7/11/5 puis 5/9/6 px.
- Environ 7 px entre l'égaliseur et le titre.
- Il apparaît et disparaît sans transition.

## Lecture ⇄ pause [observé]

Dans le mini-lecteur, l'icône change d'une image à la suivante. Il n'y a ni morphing ni fondu, et pas de changement de taille visible.

## Appliqué dans SEVENZ le 17/12

- Appui sur une ligne de titre : le fond fonce (noir à 95 %) et revient en 80 ms.
- Égaliseur : 10 × 11 px, barres de 2 px, 7 px avant le titre, posé sur la ligne de base. Il bouge dès la sélection, pendant le chargement. Le rythme reste **[SEVENZ]** : non mesurable sur cette vidéo.
- Retour du titre en glissant quand la ligne perd la lecture : 17 px, 250 ms, ease-in-out.
- Lecture ⇄ pause instantané : morphing retiré.
- Teinte du mini-lecteur : 250 ms ease-in-out, au lieu de 400 ms. Elle suit aussi chaque changement de titre, même lecteur plein écran fermé.

## Non vérifié, laissé tel quel

- Fondu de la pochette du plein écran au changement de titre (`watchArtwork`) et glisser de pochette : aucun changement de titre en plein écran dans la vidéo.
- Vibrations : invisibles en vidéo.
- Le mini-lecteur de SEVENZ change en même temps que la ligne. Chez Spotify, il change environ 67 ms plus tard ; c'est sans doute un délai interne, que je n'ai pas reproduit **[hypothèse]**.
- Trait de chargement sous la ligne touchée (`is-loading-row`) : Spotify n'en montre aucun pendant les 230 ms observées **[SEVENZ]**, à trancher sur une vidéo avec un vrai chargement.
- Tout le comportement Android.

## Ajout d'un titre à une playlist (feuille « Ajouter à la playlist »)

t = 0 quand le contour du ⊕ verdit. Rond d'environ 22 px chez Spotify.

| t | Événement | Statut |
|---|---|---|
| 0 → 50 ms | Le ⊕ se remplit de vert, même taille, sans rebond | [observé] |
| 50 → 116 ms | Le + se réduit en un point, puis disparaît (rond vert vide) | [observé] |
| ≈ 150 ms | Le ✓, au trait épais, apparaît en environ 33 ms | [observé] |
| 166 → 516 ms | Anneau vert sombre qui passe d'environ 26 à environ 43 px (×1,2 → ×1,95) et s'efface | [observé] |
| 183 → 430 ms | Étincelles blanches et vertes projetées, surtout vers le haut | [observé] |
| — | Aucun message (toast) | [observé] |
| — | Vibration légère | ressentie lors des tests sur iPhone ; type et instant exacts : [hypothèse] impact léger au toucher |
| après | Des titres proches s'insèrent sous le titre ajouté | [observé], non fait dans SEVENZ |

Dans SEVENZ (`cplCheckAnim`), les distances sont multipliées par 1,45 pour un bouton de 32 px. Le message est retiré dans la feuille d'ajout et gardé pour les recommandations de la page playlist, faute de référence pour ce cas.

---

# Écrans de playlist filmés dans la même vidéo

Relevés à une image par seconde, puis en pleine résolution sur les images clés. Mêmes étiquettes que plus haut. Tout est dans le bloc `pl-spotify-screens` de `index.html`.

## Page de la playlist

- **[observé]** Sous le titre : mini-pochette, télécharger, partager, ⋯ à gauche ; aléatoire et lecture à droite. Puis une rangée de puces qui défile : « + Ajouter », « ≡ Modifier », « ✎ Nom et informations », « ⇅ Trier », « Sélectionner ». Puces pleines gris foncé, angles en pilule.
- **[observé]** Toucher la grande pochette ouvre la pochette en plein écran (voir plus bas).
- **[observé]** Sous la description : « + » rond devant l'avatar du propriétaire, puis une ligne cadenas + durée totale (« 40 min », « 1 h 1 m » au-delà d'une heure).
- **[observé]** Rangée d'actions : mini-pochette verticale (environ 30 × 40 px, liseré clair à droite), télécharger dans un cercle, partager, ⋯ horizontal ; à droite, aléatoire (vert avec un point dessous quand il est actif) et lecture.
- **[SEVENZ]** Le « + » ouvre le partage (SEVENZ n'a pas d'invitation de collaborateurs). La mini-pochette ouvre la pochette en plein écran ; chez Spotify, elle lance un aperçu. Le cadenas n'apparaît que pour une playlist non affichée sur le profil. Sans durée connue, le nombre de titres reste affiché.
- **SEVENZ** : le crayon de la barre d'actions est remplacé par « Partager » ; les puces ne s'affichent que pour une playlist à soi qui contient des titres. La rangée de puces ne reste pas collée en haut au défilement, contrairement à Spotify : la barre d'actions collante de SEVENZ est gardée telle quelle.

## Rechercher sur cette page

- **[observé]** En tirant la page vers le bas tout en haut, un champ « Rechercher sur cette page » apparaît au-dessus de la pochette.
- **[SEVENZ]** Seuil de 70 px. Le filtre s'applique à la validation (Entrée), comme toutes les recherches de l'app, et non à la frappe ; vider le champ réaffiche tout.

## Modifier la playlist

- **[observé]** Plein écran, fond #1d1d1d. En haut : pastille « Annuler », titre « Modifier la playlist », pastille « Sauvegarder » (texte vert pâle tant que rien n'a changé).
- **[observé]** Chaque ligne : ⊖ gris, pochette avec ▶, titre et artiste, poignée ≡. Ligne déplacée : fond plus clair, sans ombre ni agrandissement visibles.
- **[observé]** Dès la première modification, le titre est remplacé par une pastille annuler / rétablir.
- **[observé]** En bas : pastille « Sélectionner » sur toute la largeur.
- **[hypothèse]** Entrée de l'écran par le bas (on ne la voit pas image par image).
- **[SEVENZ]** Mode Sélectionner : cercles à cocher, puis « Retirer (n) » et « Annuler la sélection ». L'écran de sélection de Spotify n'est pas filmé. Défilement automatique près des bords pendant un déplacement.

## Nom et informations

- **[observé]** Feuille du bas : « Annuler », « Nom et informations », « Sauvegarder » en vert. Pochette d'environ 104 px avec un rond sombre et un crayon en bas à droite ; à côté, le nom et la description dans des champs gris. Dessous : « Rendre publique », « Supprimer la playlist ».
- **[observé]** Aucun champ n'a le focus à l'ouverture : le clavier ne s'ouvre qu'au toucher.
- **[SEVENZ]** « Rendre publique » veut dire « afficher sur mon profil » (même réglage que « Gérer » dans le profil). Le libellé devient « Rendre privée » pour une playlist déjà affichée. Le changement ne s'applique qu'avec Sauvegarder. Le crayon ouvre l'écran de pochette.

## Pochette

- **[observé]** Plein écran sur la teinte de la pochette : croix en haut à gauche, pochette au centre, pilule blanche « Créer une pochette », lien « Modifier la pochette ».
- **[SEVENZ]** « Modifier la pochette » ouvre le choix d'une photo, recadrée en carré de 600 px. L'écran « Créer une pochette » de Spotify n'est pas filmé : SEVENZ propose un aplat de couleur, ou la mosaïque des pochettes des titres, avec le texte saisi en gros.

## Ajouter à la playlist

- **[observé]** Feuille presque plein écran, fond #1a1a1a : « Ajouter à la playlist », puces « Titres » (verte, active), « Dans vos Titres likés », « Écoutés récemment ». Lignes avec ▶ sur la pochette et ⊕ à droite ; ✓ vert une fois ajouté. Champ « Que souhaitez-vous ajouter ? » en bas.
- **[observé]** Toucher le champ ouvre « Rechercher » : chevron retour, « Écoutez la musique que vous aimez / Recherchez du contenu. », champ « Rechercher » au-dessus du clavier.
- **[SEVENZ]** « Titres » : suggestions tirées d'un artiste de la playlist, sinon des écoutes. Recherche lancée à la validation.

## Menu ⋯

- **[observé]** En-tête : pochette, nom, « Playlist privée ». Lignes : Partager, Télécharger (badge Premium), Ajouter à cette playlist, Modifier la playlist, Nom et informations, Créer une pochette, Exclure cette playlist de votre profil d'écoute.
- **[SEVENZ]** Pas de badge Premium. « Exclure » : les écoutes lancées depuis cette playlist restent dans Récents mais ne comptent plus dans les stats, les recommandations ni la rétrospective. Le même menu propose ensuite « Inclure dans votre profil d'écoute ».

## Bibliothèque

- **[observé]** Avec « Playlists » actif, deux sous-filtres apparaissent : « Par vous » et « Par Spotify ».
- **[SEVENZ]** « Par SEVENZ » regroupe les playlists générées par l'app. « Trier » de la page (titre, artiste, ajoutés récemment) n'est pas filmé : l'ordre choisi s'applique aussi à la lecture.

## Captures iPhone du 17/12 (1170 px = 390 pt), mesurées au pixel

- **Feuilles** [observé] : elles flottent à 9 pt des bords et du bas, avec de grands rayons, sur un fond #252525.
- **Menu ⋯ d'un titre de playlist** [observé] : pochette de 40 pt, titre 17, sous-titre 14 (« artiste • Ajouté par … »). Lignes de 54 pt, icônes de 22, texte 17. Ordre : Partager, Ajouter à la playlist, Exclure le titre du profil d'écoute, Supprimer de cette playlist, Ajouter une note, Ajouter à la file d'attente, Accéder à la file d'attente. **[SEVENZ]** : « Ajouter une note » n'existe pas ; « J'aime », la radio, l'album et l'artiste suivent.
- **Trier par** [observé] : titre 14 en gras, aligné à gauche. Lignes de 37 pt en 17 : Tri personnalisé, Ajoutés récemment, Titre, Artiste, Album. Choix actif en vert avec une coche verte à droite ; « Annuler » en gras gris, centré en bas.
- **Modifier la playlist** [observé] : carte qui commence sous la barre d'état (rayon d'environ 20 pt), fond #1f1f1f. Pastilles de 43 pt (#3c3c3c), titre 19 en gras, lignes de 64 pt (titre 17, artiste 14), ⊖ de 16 pt, poignée à 18 pt du bord, « Sélectionner » de 31 pt (#3e3e3e) à 16 pt des côtés. **[SEVENZ]** : titre en 17 px, car notre police est plus large.
- **Nom et informations** [observé] : en-tête 16 / 18, pochette de 107 pt, champs #444 de 31 et 61 pt en 17, lignes de 53 pt. Les réglages propres aux playlists collaboratives (« Activer les réactions », « Message ») ne sont pas repris.
- **Ligne d'infos** [observé] : globe pour une playlist publique, cadenas pour une privée ; durée « 1 h 47 m ».
- **Barre du bas** [observé] : #121212, la même couleur que la page, sans dégradé. Le relevé Android précédent donnait #030303 ; SEVENZ suit désormais l'iPhone sur les deux plateformes.
