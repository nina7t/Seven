# Rapport du 17/12/2026

Journée en deux volets : retours de la copine de Nina sur iPhone, puis finitions « comme Spotify » sur téléphone. Détails techniques dans `CONSTRUCTION-SEVENZ.md` (§ 4 et « Comportements de l'app »).

## iPhone (retours de test)
- Enchaînement des titres likés écran verrouillé : 15 titres d'avance au natif (5 sur Android), préparation du suivant côté Swift, tâche d'arrière-plan pendant l'extraction.
- Latence : résolution titre → vidéo directement sur l'iPhone via YouTube Music (`YTMusicSearch.swift`), l'ancien titre joue jusqu'au démarrage du nouveau.
- Écran de verrouillage : titre, artiste nettoyé, pochette 600 px (`nativeMetaOf`).
- Croix de recherche, ordre des titres likés (récent en haut, réordonnables par ≡).

## Téléphone (Android et iOS)
- Reprise de la dernière écoute au lancement, en pause ; position sauvegardée toutes les 15 s.
- Un historique et un défilement par onglet ; onglet actif conservé sur les sous-pages ; retour Android → Accueil.
- Barre d'onglets et mini-lecteur masqués quand le clavier est ouvert.
- Erreurs d'artiste/album : message clair + « Réessayer » ; message « le serveur se réveille » après 5 s.
- Trait animé sur la ligne du titre touché pendant le chargement.
- Repli serveur Android quand l'extraction du téléphone échoue (`playViaServer`).
- Likes : écriture protégée contre le stockage plein (`saveFavorites`).
- Bouton micro masqué là où la recherche vocale ne marche pas.

## Reste à faire / à valider
- Repli serveur Android : pas encore vu sur un vrai échec.
- Reprise de la dernière écoute : à tester sur téléphone après l'installation (Android : service natif survivant ou non).
- Non commité au moment de l'écriture : `saveFavorites`, bouton micro masqué, `www/index.html` et `www/version.json` régénérés. `npm run publier` pour pousser le code web sur iOS.
