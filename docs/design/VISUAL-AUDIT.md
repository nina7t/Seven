# Audit visuel SEVENZ ↔ Spotify — état vérifié

Dernière vérification : 14/12/2026, par lecture de `index.html` (17 206 lignes).
Étiquettes : **[observé]** vu dans le code ou sur capture · **[estimé]** déduit · **[proposé]** décision à valider.

## Statut des écarts de `docs/spotify-compare/ECARTS.md` (captures du 20/10)

Les captures ont 8 semaines. Le code a bougé depuis : ne rien corriger sans re-capture.

| Écart d'ECARTS.md | État dans le code | Verdict |
|---|---|---|
| Barre de défilement de 6 px | `index.html` l.334-339 : masquée en mobile / tactile (`display:none`) | **Corrigé**, ne pas retraiter |
| Fond d'en-tête Bibliothèque en dégradé | l.4524 : `.main[data-view="library"] { background: var(--bg-primary) }` | **Corrigé** |
| Barre du bas (libellés, icônes) | l.4508-4520 : retouches de 1,5 px et 2,5 px déjà appliquées | **Retouché, à re-mesurer** |
| Puces de recherche trop larges | l.3597 `padding:0 14px` puis l.3661 `0 8.75px` (mobile) | **Retouché, à re-mesurer** |
| Texte trop maigre (−15 à −25 % d'encre) | non vérifiable dans le code seul | **À re-capturer** |
| Barre d'état non masquée au scroll | non vérifié | **À re-capturer** |
| Feuille « Trier par » 6 px trop haute | non vérifié | **À re-capturer** |
| Barre du bas visible au-dessus du clavier | non vérifié | **À re-capturer** |

## Faits vérifiés sur le code

- **Police.** Le CSS utilise `'StyreneA'` partout, mais `@font-face` l'associe au fichier `fonts/AlbertSans-latin.woff2` (l.74-80). C'est donc bien Albert Sans. Le nom `StyreneA` est trompeur ; les fichiers `StyreneA-*-Trial*.otf` présents dans `fonts/` ne sont pas utilisés par ce `@font-face` (à confirmer avant toute publication, ce sont des polices d'essai).
- **Couches superposées.** `#now-playing-overlay` est défini deux fois (l.4954 et l.5064) avec des transitions différentes. Un bloc minifié (l.3543) contient encore une recherche `#f4f4f4`.
- **Dispersion.** 164 `transition:` pour 15 durées, 9 courbes, 20+ tailles de texte, 11 rayons, z-index de 0 à 10050.
- **Réduction d'animation.** 9 blocs ponctuels, aucune règle globale.

## Nuances à ne pas perdre

- Le gradient du lecteur plein écran (`--np-ambient`, 0,55 s) est déjà proche de la cible : à conserver.
- `--press-dim: brightness(.8)` : l'appui qui fonce plutôt que rétrécit est déjà le bon principe.
- `will-change` absent : à n'ajouter qu'aux éléments animés en continu (pochette du lecteur, feuille), jamais globalement.

## Reste à faire pour fermer cet audit

1. Re-capturer les 12 écrans Spotify/SEVENZ sur l'appareil (Android 1260×2800) pour confirmer les écarts « à re-capturer ». Je ne lance pas de capture ADB sans ton accord, pour ne pas gêner tes tests.
2. Capturer des vidéos des interactions Spotify (60 fps) : mini-lecteur, feuille, en-tête de playlist, cœur. Sans cela, durées et courbes restent **[proposées]**.
