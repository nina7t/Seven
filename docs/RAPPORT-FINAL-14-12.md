# SEVENZ — rapport final (14/12)

Version web publiée : `3cc3c5e117a7`. Elle est sur iOS (Firebase) et sur Android, où l'APK est installé sur le téléphone.

APK de référence conservés dans `docs/apk-ref/` :
- `sevenz-1d749c032479.apk` : avant cette mission ;
- `sevenz-3cc3c5e117a7.apk` : après.

Le moteur audio natif n'a pas été modifié : aucun problème mesuré ne venait de lui.

## 1. Fluidité du lecteur

Les mesures ont été faites sur le téléphone, avec le profileur et en désactivant des éléments un par un.

| Cause trouvée | Correction |
|---|---|
| L'arrondi des coins de la pochette qui grandit était recalculé à chaque image. Cela forçait un nouveau rendu complet de la couche à chaque image (preuve : désactiver cet effet seul fait passer de 15 % à 6 % d'images saccadées). | L'arrondi ne change plus que par paliers de 8 px. |
| La couleur d'ambiance était calculée sur la pochette en 1000 px (3 × 27 ms à chaque changement de titre). | Calcul sur une version en 56 px. |
| Le mini-lecteur se mettait à jour toutes les 250 ms alors qu'il est caché quand le lecteur plein écran est ouvert. | Mise à jour suspendue quand le lecteur est ouvert. |
| Le compteur de temps du lecteur était réécrit même quand il n'avait pas changé. | Réécrit seulement quand la valeur change. |
| La taille de police du bouton lecture/pause était relue à chaque changement d'état. | Lue une seule fois. |
| La surveillance de la pochette forçait un recalcul de la mise en page (tâches de 46 ms). | La vérification se fait sur l'état du lecteur, plus sur la mise en page. |

Après corrections, aucune tâche ne dépasse 30 ms au changement de titre (maximum : 23 ms).

## 2. Mesures avant / après

Conditions :
- téléphone à 90 Hz ;
- musique en lecture, volume à 0 ;
- même script `dperf.js` à chaque fois ;
- quatre passes alternées : nouveau, référence, nouveau, référence.

Les chiffres sont le pourcentage d'images saccadées.

| Parcours | Avant (réf. 1) | Avant (réf. 2) | Après (1) | Après (2) |
|---|---|---|---|---|
| Défilement de l'accueil | 11,2 | 8,4 | 9,8 | 8,6 |
| Changement d'onglet | 12,7 | 8,9 | 11,3 | 9,3 |
| Ouverture de pages | 11,0 | 11,5 | 12,1 | 14,7 |
| Panneaux (sheets) | 7,8 | 5,7 | 5,8 | 6,1 |
| **Ouverture/fermeture du lecteur** | **22,7** | **17,1** | **9,4** | **9,8** |
| **Changement de titre** | **21,7** | **25,2** | **17,8** | **17,0** |

Le téléphone varie de ±3 à 5 points d'une passe à l'autre. Les quatre premières lignes sont donc stables, sans gain ni perte. Les deux parcours visés par la mission s'améliorent nettement, de façon reproductible.

Sans musique (mesures précédentes, même téléphone) :

| Parcours | % d'images saccadées |
|---|---|
| Défilement | 3,6 à 4,9 % |
| Onglets | 4,9 à 7,7 % |
| Pages | 4,3 à 5,8 % |
| Panneaux | 4,2 à 4,6 % |

## 3. Recherches récentes avec pochettes

Ce qui est en place :
- pochette (ronde pour un artiste), titre, sous-titre avec le type et l'artiste ;
- retirer une entrée (elle se replie en 200 ms), tout effacer (fondu en cascade) ;
- toucher une entrée ouvre l'artiste, l'album ou la playlist, ou lance le titre ;
- état vide ;
- animation d'apparition, désactivée si l'animation est réduite dans le système ;
- aucun identifiant audio n'est résolu pour afficher la liste.

Les anciennes recherches texte sont conservées. Le nouveau format est stocké sous une autre clé (`sevenz_recent_v2`). L'ancienne clé ne contient que du texte.

> Bug trouvé pendant les tests avant/après : l'ancienne version de l'app plantait si elle lisait le nouveau format. C'est corrigé, et une réparation automatique s'exécute au démarrage. Vérifié avec l'ancien code.

## 4. Écrans secondaires (38 écrans capturés)

Écrans corrigés :
- **File d'attente** : c'était un panneau de bureau de 320 px ; elle est maintenant en plein écran, avec des lignes de 64 px.
- **Minuterie de veille** : c'était une fenêtre de bureau ; c'est maintenant un panneau du bas standard. Les choix sont 5, 10, 15, 30 et 45 minutes, 1 heure, et « À la fin de ce titre ».
- **Modale d'édition de playlist** : les champs sont maintenant en pleine largeur.
- **Mes playlists** : les actions sont sur une ligne de boutons neutres, avec « Créer » en blanc.

Les autres écrans ont été jugés conformes :
- paroles, connexion, menu latéral, imports, menus contextuels, tri ;
- titres likés et son état vide, page playlist, radio, statistiques, égaliseur, toasts.

## 5. Micro-interactions

Chaque élément interactif a été testé à l'état « pressé ».
- Un seul ne réagissait pas, le lien artiste ; c'est corrigé.
- Un retour haptique est ajouté sur les filtres, les puces, la barre d'onglets, les panneaux, le bouton j'aime et les boutons de suppression.
- Il n'y a jamais de double vibration : un délai de 120 ms les sépare.

## 6. Accessibilité

- **Libellés** : 0 contrôle sans libellé.
  - Les boutons « J'aime » annoncent leur état.
  - La barre de progression annonce « 1:23 sur 3:45 ».
  - Les toasts sont lus par le lecteur d'écran.
  - Les modales sont déclarées comme dialogues.
- **Contrastes** : un seul échec (le texte d'aide des tags, à 3,95). Il est corrigé.
- **Animations réduites** : 0 animation et 0 élément fantôme quand l'animation est réduite dans le système.
- **Clavier** : Entrée et Espace activent les éléments cliquables.
- **Zoom** : il n'est pas bloqué.

## 7. Tests

| Test | Résultat |
|---|---|
| Tests unitaires Android | 25 / 25 |
| Comparaison visuelle avec la référence (accueil, recherche, résultats, artiste, album, bibliothèque, titres likés) | 0 pixel différent |
| Stress sur le téléphone : 60 cycles d'ouverture, fermeture et navigation rapides | 0 nœud ajouté, mémoire stable, 0 fantôme ou voile résiduel, 0 erreur |
| Stress dans Chromium | 0 fantôme ou voile, états finaux corrects, 0 erreur |

## 8. Preuves visuelles (`docs/evidence-final/`)

- `recents-avec-pochettes.png`
- `avant-file-attente-minuterie.png`
- `apres-file-attente-minuterie-modale-playlists.png`
- `android-film-parcours.png` (planche tirée d'une vidéo du téléphone)

## 9. Limites réelles

- **Moins de 5 % de saccades avec musique : pas atteint.**
  - Les parcours sont à 6–15 %, contre 4–8 % sans musique.
  - L'écart vient de la charge du lecteur pendant la lecture, et le moteur audio ne devait pas être modifié.
  - L'APK de référence montre le même écart : ce n'est pas une régression.
- **Changement de titre : pics restants (~90 ms au 99e centile).**
  - Ils viennent du décodage de la nouvelle pochette en 1000 px par le processeur graphique.
  - Réduire la taille de la pochette les supprimerait, mais dégraderait l'image : ce n'est pas fait.
- **VoiceOver (iPhone) et grande taille de texte sur le téléphone** : pas testés sur appareil. TalkBack a été vérifié par l'arbre d'accessibilité, pas à la voix.
- **Mémoire** : Android ne donne la mémoire que par paliers (40,1 Mo). Une petite fuite sous ce seuil ne serait pas visible ; le nombre d'éléments à l'écran, lui, est stable.
