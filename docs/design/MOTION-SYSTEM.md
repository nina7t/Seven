# SEVENZ Motion System (v0)

**Statut : hypothèses.** Aucune durée ni courbe ci-dessous n'a été mesurée sur Spotify. Elles se règlent dans le [Motion Lab](../../design/motion-lab/index.html) (ouvrir le fichier dans un navigateur), puis le bouton « Copier ces réglages » exporte le résultat.

## Principes
1. Une animation a une raison fonctionnelle (orienter, confirmer, relier deux états). Pas de décor.
2. Tout geste suit le doigt, est **interruptible** et **réversible** : l'état animé est une valeur continue `p ∈ [0,1]`, jamais une classe CSS.
3. Au relâchement, la **vitesse** décide avant la distance (flick), puis le mouvement se termine avec l'inertie du geste.
4. Aux limites, une résistance élastique (facteur < 1), pas un mur.
5. Transform + opacity uniquement quand c'est possible.

## Tokens
Durées (`--t-instant` 80 · fast 120 · micro 180 · standard 250 · navigation 300 · expand 380 · ambient 500 ms), courbes (`--ease-standard`, `-decelerate`, `-accelerate`), gestes (`--g-*`) : voir `design/sevenz-tokens.css`.

## Fiches d'animation (état du prototype)
| Animation | Déclencheur | Départ → arrivée | Durée / courbe | Interruptible | Tactile | À valider |
|---|---|---|---|---|---|---|
| Mini-lecteur → plein écran | tap, glisser vers le haut | pochette 40 px → 342 px, fond ambiant, textes en cascade | 380 ms standard **ou** ressort | oui | suit le doigt, flick | Lab, scène 1 |
| Fermeture du lecteur | chevron, glisser vers le bas | inverse | idem | oui | idem | Lab, scène 1 |
| Bottom sheet | bouton, tap scrim, glisser | translateY + scrim 0 → .5 | 380 ms | oui | poignée + en-tête | Lab, scène 2 |
| En-tête de playlist | scroll | parallaxe ×0,5, échelle −25 %, barre qui apparaît | piloté par scroll | n/a | inertie native | Lab, scène 3 |
| Enregistrer + → ✓ | tap | morphing du trait, cercle gris → vert | ≤ 220 ms | oui | appui 80 ms | Lab, scène 4 |
| Favori | tap | remplissage, impulsion d'échelle 12 % | ≤ 220 ms | oui | haptique | Lab, scène 4 |
| Play ⇄ Pause | tap | deux quadrilatères | ≤ 180 ms | oui | haptique medium | Lab, scène 4 |
| Skeleton → contenu | fin de chargement | fondu + 6 px, décalage par ligne | 250 ms, 40 ms/ligne | non | n/a | Lab, scène 5 |
| Swipe de morceau + ambiance | glisser horizontal | pochettes voisines, fond interpolé en continu | ressort / 380 ms | oui | flick | Lab, scène 6 |

## Critères de validation (par animation)
Pas de saut au premier frame ; interruptible à n'importe quel instant sans à-coup ; 60 fps sur l'appareil réel (à mesurer, pas encore fait) ; `prefers-reduced-motion` : le geste suit toujours le doigt, les transitions sont instantanées.

## Observation (pour trancher dans le Lab)
- Le **tween** perd la vitesse du doigt quand on attrape l'animation en vol ; le **ressort** la conserve. C'est la différence la plus perceptible : à essayer en premier.
- Amortissement ζ visé entre 0,85 et 1 (sans rebond marqué). Le Lab affiche ζ en direct.
