# SEVENZ Design System (v0)

Fichier de valeurs : [`design/sevenz-tokens.css`](../../design/sevenz-tokens.css). Chaque token y porte son étiquette **[observé] / [estimé] / [proposé]**.

## Principes
- Fidélité Spotify mobile (composition, densité, mouvement), identité SEVENZ conservée : **Albert Sans**, interface sombre, **vert #1ED760**, texte **#FFFFFF** (décision projet, le blanc pur est conservé pour le texte).
- Le vert signale un état (en cours, actif, validé) ou l'action de lecture. Jamais décoratif.
- Pochette = objet (rayon 4), personne = cercle, contrôle = rayon 8. Pas d'ombre diffuse, pas de verre : surfaces pleines (`#121212` → `#1f1f1f` → `#2a2a2a`).
- Appui : on fonce (`brightness(.8)`) ; la réduction d'échelle (`.96`) est réservée aux gros boutons ronds.

## Familles de tokens
Couleur, typographie (échelle 10,5 → 28 px, graisses 400-800), espacement (base 4), rayons (4 / 8 / 12 / pilule / rond), tailles de composants, icônes, opacités, couches (z-index), mouvement, gestes. Détail et valeurs dans le fichier CSS.

## Valeurs héritées à traiter (sans remplacement aveugle)
| Valeur | Où | Décision |
|---|---|---|
| `--purple`, `--pink`, `--orange` = vert | l.161-163 | alias morts, à supprimer après recherche d'usages |
| Couleurs d'onboarding / catégories (`#1a237e`, `#1b5e20`, `#b71c1c`…) | cartes de genres | **exception légitime** : couleurs de contenu, pas de thème |
| `#f4f4f4` (recherche) | l.3543 | héritage de l'ancienne recherche, à vérifier |
| z-index 9999 / 10029 / 10030 / 10031 / 10050 | lecteur, feuilles, toasts | à migrer vers l'échelle `--z-*` bloc par bloc |
| `font-size` hors échelle (12,5 / 15 / 20 / 22 / 26 / 34) | divers | à comparer visuellement avant d'aligner |

## Intégration (non faite)
`index.html` n'est pas modifié. Plan : charger les tokens, puis migrer par composants (mini-lecteur, feuilles, en-têtes), en relisant le fichier avant chaque édition car d'autres sessions y écrivent.
