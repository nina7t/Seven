# Animations de Spotify : ce que SEVENZ a déjà, ce qui manque

17/12/2026. Lecture seule : aucune ligne de code modifiée.

## Méthode et limites

- **Côté Spotify** : la liste vient de ma connaissance de l'appli mobile, **pas d'une vidéo filmée** dans cette session. Les comportements sont sûrs, les durées ne le sont pas (aucune n'a jamais été mesurée sur Spotify, cf. `docs/design/MOTION-SYSTEM.md`).
- **Côté SEVENZ** : état lu dans `index.html` (numéros de ligne donnés). Je n'ai pas vu tourner ces animations sur le téléphone aujourd'hui.
- Complète `docs/AUDIT-DA-MOTION-SEVENZ.md` (14/12), dont une bonne partie a été réalisée depuis.

## 1. Déjà fait : ne pas refaire

| Animation Spotify | Dans SEVENZ |
|---|---|
| Mini-lecteur → plein écran avec pochette partagée, geste réversible au doigt | oui, bloc `#sevenz-motion` (ressort, vitesse du doigt conservée) |
| Fermer le lecteur en le tirant vers le bas | oui |
| Glisser la pochette pour changer de titre | oui (`bindCover`) |
| Fondu de pochette et de couleur ambiante au changement de titre | oui (`watchArtwork`) |
| Morphing lecture ⇄ pause | oui (`watchPlayPause`) |
| Feuilles du bas qu'on tire vers le bas | oui |
| Nouvelle page qui pousse l'ancienne, retour par le bord qui suit le doigt | oui (`pushSlide`, `SZ_EDGE`) |
| En-tête de playlist : pochette qui rétrécit, titre dans une barre en haut, boutons qui se collent | oui, **playlist seulement** (l. 18073) |
| Glisser une ligne vers la droite = ajouter à la file ; appui long = menu | oui (l. 17304) |
| Réordonner la file au doigt | oui (`queueGripDown`) |
| Toucher l'onglet actif = remonter en haut | oui (l. 13702) |
| Pochettes qui apparaissent en fondu, retour haptique | oui |
| Point sous Aléatoire / Répéter quand actifs | oui (l. 5208) |

L'essentiel du « squelette » du mouvement Spotify est donc en place. Ce qui reste, ce sont des **signaux d'état** et des **transitions d'écrans secondaires**.

## 2. Ce qui manque, par ordre de priorité

Effort : **S** = moins d'une demi-journée, **M** = une journée, **L** = plusieurs.

### Priorité 1 : grand effet, peu de risque

**1. Barres d'égaliseur animées sur le titre en cours, dans toutes les listes** — S
- Spotify : dans une playlist, un album, les likés, la recherche, le titre en cours est vert et porte trois petites barres qui bougent ; elles se figent quand on met en pause.
- Pourquoi : on retrouve d'un coup d'œil ce qui joue en parcourant une liste. C'est le signal d'état le plus utilisé de l'appli.
- SEVENZ : les barres existent déjà, mais **seulement dans le panneau radio** (`.rp-eq`, l. 5086). Les autres listes ont une pastille verte fixe (l. 2979).
- À faire : réutiliser `.rp-eq` dans `.pl-track-row.playing`, `.track.playing`, etc. ; `animation-play-state: paused` quand la lecture est en pause. Le mouvement réduit est déjà géré.

**2. Barre de titre collante sur les pages album et artiste** — S/M
- Spotify : même comportement sur toutes les pages à grand en-tête. Le nom apparaît dans une barre teintée en haut quand le gros titre sort de l'écran, et le bouton lecture vert reste visible.
- SEVENZ : fait pour la playlist ; l'album et l'artiste n'ont que la réduction de pochette ou la parallaxe (l. 18096–18103), sans barre ni bouton collé.
- À faire : étendre `heroFrame` aux vues `album` et `artist` avec la même barre `.sz-hbar`.

**3. Paroles : enlever le halo, garder Spotify** — S
- Spotify : la ligne en cours passe en blanc, les lignes passées restent claires, les suivantes sont plus sombres, sur un fond de couleur unie tirée de la pochette ; la liste défile pour garder la ligne active vers le haut.
- SEVENZ : la ligne active grossit (`scale(1.02)`) et porte un **halo lumineux** (`text-shadow … rgba(255,255,255,.25)`, l. 5859). Le halo est hors de l'esprit Spotify et fait partie de tes interdits.
- À faire : couleur seule (sans halo ni agrandissement), défilement doux vers la ligne active.

**4. Titre trop long qui défile dans le lecteur** — S
- Spotify : dans le plein écran, un titre trop long défile lentement une fois, marque une pause, puis recommence. Rien n'est coupé.
- SEVENZ : rien de tel (aucun défilement de texte dans le code). Les titres YouTube sont souvent longs (« … (Official Video) »), le besoin est réel.
- À faire : défilement seulement si le texte dépasse ; aucun mouvement si mouvement réduit (le titre est alors coupé par des points de suspension).

### Priorité 2 : confort, effort moyen

**5. Carte Paroles avec aperçu en direct** — M
- Spotify : sous la pochette, une carte de la couleur ambiante montre déjà les 3–4 lignes en cours, qui défilent avec la chanson ; un toucher l'agrandit en plein écran (la carte grandit, pas une nouvelle page).
- SEVENZ : la carte existe mais n'affiche que le mot « Paroles » (l. 6161) et ouvre un panneau séparé.
- À faire : afficher les lignes synchronisées dans la carte (le parseur `parseSyncedLyrics` existe déjà), puis ouvrir le panneau en agrandissant la carte, avec la même technique que la pochette partagée.

**6. Recherche : le champ monte en haut à l'ouverture** — M
- Spotify : sur l'écran Rechercher, toucher le champ le fait glisser en haut, « Annuler » arrive à droite, les catégories s'effacent ; « Annuler » fait l'inverse.
- SEVENZ : l'état final est reproduit (l. 3657) mais le passage est une coupe franche.
- À faire : transition du champ (position et largeur) et fondu des tuiles. Ne change rien à la règle « recherche lancée seulement à la validation ».

**7. Puces de filtre qui se réorganisent** — S/M
- Spotify : en Bibliothèque et sur l'Accueil, la puce choisie passe en vert et glisse en tête, une croix apparaît pour annuler, les autres puces se décalent ; les sous-filtres arrivent à côté.
- SEVENZ : `transition: none` sur les puces (l. 5949), le changement est instantané.
- À faire : animer seulement le déplacement des puces (technique FLIP : on mesure avant et après, on anime l'écart) et l'arrivée de la croix.

**8. Toast avec « Annuler »** — S
- Spotify : après un ajout ou une suppression, un bandeau monte juste au-dessus du mini-lecteur avec une action (« Modifier », « Annuler »).
- SEVENZ : le toast monte bien (l. 3516) mais n'a pas d'action. Une suppression par glisser vers la gauche ne peut pas être annulée.
- À faire : bouton « Annuler » sur les toasts de suppression et de retrait des likés. C'est un gain d'UX avant d'être une animation.

### Priorité 3 : finition

**9. Téléchargement avec anneau de progression** — M
- Spotify : la flèche de téléchargement devient un cercle qui se remplit, puis une flèche verte.
- SEVENZ : le bouton change de texte pendant le téléchargement (l. 11270).

**10. Étirement de l'en-tête artiste en tirant vers le bas** — M
- Spotify : tirer la page vers le bas agrandit la photo de l'artiste, qui revient en place au lâcher.
- SEVENZ : codé (l. 18102), mais il ne marche que sur **iPhone** : sur Android la WebView ne descend jamais sous 0, l'effet ne se déclenche pas. Il faudrait suivre le doigt à la main en haut de page.

**11. Un seul type de chargement** — S
- Spotify : des formes grises à l'emplacement du contenu, qui pulsent doucement.
- SEVENZ : deux styles coexistent, une pulsation (`skeleton-pulse`, l. 2071) et un reflet qui balaie (`shimmer`, l. 3250). Garder la pulsation partout.

**12. Appui long sur les tuiles (accueil, bibliothèque)** — S
- Spotify : la tuile se tasse légèrement tant qu'on appuie, puis le menu s'ouvre avec une vibration.
- SEVENZ : fait sur les lignes de titres ; à vérifier sur les tuiles de l'accueil.

## 3. À ne pas reprendre

- **Canvas** (vidéos en boucle derrière le lecteur) : pas de contenu disponible, et une imitation (zoom lent sur la pochette) serait purement décorative.
- **Dégradé coloré en haut de l'accueil** : décor, contraire à tes règles, et l'audit du 14/12 a déjà retiré ceux de la Bibliothèque.
- **Apparition en cascade des listes** : Spotify ne le fait pas, et c'est un cliché.
- **Effets DJ, Wrapped, Jam** : hors du périmètre de l'appli.

## 4. Ordre proposé

1. Barres d'égaliseur partout (1), paroles sans halo (3), un seul chargement (11) : une demi-journée en tout, visible tout de suite.
2. Barre collante album et artiste (2), défilement des titres longs (4), toast « Annuler » (8).
3. Carte Paroles en direct (5), transition de la recherche (6), puces (7).
4. Le reste selon l'envie.

Chaque point est indépendant et réversible. Avant chaque modification : relire `index.html` (d'autres sessions y écrivent) et ne rien toucher pendant que tu testes sur le téléphone.

## 5. Pour passer des hypothèses aux mesures

Il manque toujours une vidéo de Spotify. Le plus simple : téléphone branché, `adb shell screenrecord --time-limit 15 /sdcard/x.mp4` pendant que **tu** fais le geste dans Spotify (je ne navigue pas dans ton compte). Trois scènes suffisent pour régler les points ci-dessus : une playlist qui défile avec un titre en cours, la carte Paroles qu'on ouvre, le champ de recherche qu'on touche.
