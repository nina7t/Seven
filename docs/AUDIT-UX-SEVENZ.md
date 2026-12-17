# SEVENZ — Audit UX/UI et qualité mobile (lecture seule)

Date : 14/12/2026. Aucune modification de code, aucun build, aucun déploiement. Seul ce fichier a été créé.

## 0. Méthode et limites

- **Vérifié (V)** : lu dans `index.html` (17 206 lignes) ou dans `docs/spotify-compare/ECARTS.md`, avec numéro de ligne.
- **Non vérifié (NV)** : demande un appareil réel, une capture ou une mesure au runtime. Je n'ai pas ouvert l'app, ni lancé de profilage, ni regardé les PNG de `docs/spotify-compare/`. Je me suis appuyé sur le tableau écrit de `ECARTS.md` (mesures du 20/10, Android 1260×2800).
- Les valeurs cibles (durées, échelle typographique) du texte ChatGPT sont **des hypothèses de travail**, pas des mesures Spotify. Je les traite comme telles.
- Une partie de `ECARTS.md` est déjà périmée : voir §1.

## 1. Correctifs de `ECARTS.md` déjà faits ou à rouvrir

| Écart | État dans le code | Preuve |
|---|---|---|
| Barre de défilement de 6 px (transversal 1) | **Corrigé** : `scrollbar-width:none` + `::-webkit-scrollbar{display:none}` sous `max-width:768px` ou pointeur tactile | l.331–339 |
| Barre de défilement horizontale des carrousels (search_results) | Couverte par la même règle | l.337–338 |
| Barre de nav affichée au-dessus du clavier | **Toujours ouvert** : aucun `visualViewport`, `focusin` ni plugin Keyboard dans le fichier | grep, 0 résultat |
| Focus automatique de la recherche à l'appui sur l'onglet | NV (des `.focus()` existent l.6761, 9181, 9226) | |
| Puces de recherche trop larges, dégradé de la Bibliothèque, feuille « Trier » 6 px trop haute, graisses | NV : pas de trace de correction relue ici | |

## 2. Synthèse

L'app est plus avancée que ne le suggère le texte ChatGPT. **Déjà présents (V)** : balayage droite = ajout à la file (l.16890–16935), appui long = menu contextuel, balayage du mini-lecteur (l.16722), fermeture du lecteur par glissé (l.16663), geste de retour depuis le bord (l.16780–16830), bouton retour Android avec nouvelles tentatives (l.17110), haptique natif avec repli (l.7250), paroles synchronisées via LRCLIB (l.14840), minuterie d'arrêt (l.14894), restauration du scroll dans `spaStack` (l.8819–8890), `prefers-reduced-motion` (9 blocs).

Les vrais écarts sont ailleurs :
1. **Le lecteur n'a pas de continuité visuelle** avec le mini-lecteur (pas de pochette partagée).
2. **La file d'attente est un panneau latéral de bureau**, en styles inline, avec un glisser-déposer HTML5 douteux au doigt.
3. **Pas de pile de navigation par onglet** (un seul `spaStack`).
4. **Accessibilité faible** : 0 `aria-current`, 0 `aria-pressed`, 1 `aria-live`, 13 `outline:none` pour 4 `focus-visible`, 0 `rem` (donc aucune taille de texte système).
5. **Design system partiel** : tokens de couleur bons, mais ni échelle typographique ni échelle de durées, et beaucoup de style inline.

## 3. Écarts détaillés

Priorités : P0 = casse l'usage, P1 = visible et fréquent, P2 = qualité, P3 = finition.

### A. Lecteur et file

**A1 — File d'attente = panneau de bureau sur mobile** · P1 · V
- Écran / composant : file d'attente, `openQueueManager` (l.15114).
- Actuel : panneau fixe de 320 px à droite (`max-width:100vw`), fond `#111`, texte `#fff`, `#666`, pas de tokens, hauteur de ligne ~54 px, survol par `onmouseover`. Aucune feuille du bas.
- Cible : feuille du bas ou page plein écran, lignes de 64 px, pochette 48 px, comme les autres feuilles de l'app.
- Preuve : l.15119–15170.
- Correction : refaire le conteneur en feuille (réutiliser `_openSheet`/`.np-sheet`), passer aux variables CSS.
- Régression : moyenne (`closeTopLayer` référence `queueManagerPanel`, l.14175 ; l.14561 le rouvre).
- Validation : même rendu que les autres feuilles ; retour Android la ferme.

**A2 — Réorganisation de la file au doigt** · P1 · NV
- Actuel : `draggable="true"` + `ondragstart/over/drop` (HTML5). Ce mécanisme est conçu pour la souris ; son comportement dans la WebView Android et dans WKWebView iPhone n'est pas fiable.
- Cible : poignée `ti-grip-vertical` qui capte le toucher, déplacement suivi au doigt (pointer events).
- Preuve : l.15131–15134 ; le seul `touchmove` de file est absent.
- Correction : remplacer par des pointer events sur la poignée.
- Validation : réordonner 3 titres sur Android et iPhone, l'ordre natif suit (recaler par identifiant, pas par index).
- Risque : élevé côté audio (double avance). **À faire hors audit audio, sans toucher au natif.**

**A3 — Pas de transition partagée mini-lecteur → plein écran** · P2 · V
- Actuel : `openNowPlaying` ajoute juste la classe `.open` (l.16634). Fermeture : `translateY(100%)` en 0,22 s (l.16641). Le commentaire l.8793 écarte `startViewTransition`.
- Cible : la pochette du mini-lecteur grandit vers celle du lecteur.
- Correction : animation FLIP en Web Animations sur la pochette seule (sans `startViewTransition`).
- Risque : faible si limité à la pochette. Validation : 60 images/s sur un appareil moyen (NV).

**A4 — Fermeture du lecteur par glissé limitée à la poignée et au haut** · P3 · V
- Actuel : `[handle, topActions]` seulement (l.16663–16720). Spotify permet de glisser depuis la pochette.
- À mesurer sur appareil avant de décider.

**A5 — Pochette du lecteur ambiante** : `np-ambient` existe avec `@property` (l.5057), transition de couleur à confirmer sur appareil (NV).

### B. Navigation

**B1 — Pas de pile indépendante par onglet** · P1 · V
- Actuel : un seul `spaStack` global ; changer d'onglet puis revenir réinitialise (l.8839–8842 remplace la vue d'accueil au lieu d'empiler).
- Cible : chaque onglet garde sa pile et son scroll.
- Correction : `spaStack` devient un objet par onglet ; `spaBack` lit celui de l'onglet actif.
- Risque : moyen (le retour Android et le geste de bord passent par `spaBack`, l.17140 et l.16825).
- Validation : ouvrir Artiste dans Accueil → onglet Bibliothèque → revenir à Accueil : on retrouve l'artiste au même scroll.

**B2 — Barre de nav visible avec le clavier** · P1 · V (cf. §1). Correctif : masquer la barre quand `visualViewport.height` chute de plus de 150 px.

**B3 — Recherche : ouverture directe en mode focalisé** · P2 · NV (cf. `ECARTS.md`, search_focused).

### C. Design system

**C1 — Pas d'échelle typographique** · P2 · V
- Tailles utilisées (déclarations) : 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 26, 28 px. `13px` est la plus fréquente (≈ 93), avant `14px` (≈ 87). 40 déclarations sous 12 px. 0 déclaration en `rem`.
- Graisses : 400, 500, 600, 650, 700, 800, 900. Le `650` est un cas isolé.
- Correction : définir `--fs-*` et `--fw-*` et les appliquer d'abord aux composants de l'`ECARTS` (titres de ligne, puces, feuilles). Passer aux graisses 500/800 proposées par `ECARTS.md` reste à valider visuellement.
- Cible : l'échelle ChatGPT (32/24/22/16/14/12/10) est une base, pas un acquis. Mon avis : garder 13 px pour les lignes denses tant que la capture Spotify mesure la même chose.

**C2 — Pas d'échelle de durées** · P2 · V
- Durées déclarées : 0,2 s (≈ 96), 0,15 s (35), 0,3 s (≈ 24), 0,18 s (18), 0,16 s (13), 0,25 s (≈ 12), 0,28 s (≈ 11), 0,22 s, 0,26 s (`--press-settle`), 0,1 s, 0,12 s.
- Constat : une dizaine de valeurs proches, pas de token sauf `--press-settle`, `--icon-pop` (0,18 s), `--ease-out`.
- Correction : 4 tokens (`--dur-press` 0,12 s ; `--dur-fast` 0,2 s ; `--dur-sheet` 0,3 s ; `--dur-ambient` 0,5 s) puis remplacer sans changer le rendu visible.
- Remarque : « mesurer les animations de Spotify » demande une capture vidéo image par image de l'app Spotify, que je ne peux pas faire d'ici (NV).

**C3 — Violet secondaire `#A57BFF`** · P3 · V
- 17 usages : anneau de focus (l.179), badge TIDAL (l.2039), titre d'album en lecture (l.2091), coche « vérifié » (l.864), et un dégradé `--purple`→`--accent` sur l'avatar (l.763, 3484). Or `--purple` vaut le vert (l.161), donc ce dégradé est vert→violet.
- Risque d'incohérence : « piste en lecture » est **verte** presque partout et **violette** dans la liste d'album (l.2091). À unifier en vert.
- Le dégradé de l'avatar est un marqueur « dégradé coloré » de ta liste d'interdits ; à confirmer (DESIGN.md absent).

**C4 — Couleurs hors palette** · P2 · V
- Badge « Offline » : `#4CAF50` et `#fff` en dur (l.4422), vert différent de `#1ED760`.
- Alertes : `#ff6b6b` (12 usages), `#ff4444`, `#ff9800`, `#ff8600`, `#ff6f00`. Pas de token d'erreur/avertissement.
- `#fff` : 102 occurrences. Texte principal = `#FFFFFF` est ton choix explicite (« look Spotify à l'identique »), mais ça contredit ta règle générale « jamais de blanc pur ». À trancher et à noter dans un `DESIGN.md` (inexistant aujourd'hui).
- Correction : ajouter `--danger`, `--warning`, `--success` et remplacer.

**C5 — Styles inline** · P2 · V
- 227 attributs `style="`, 260 `onclick=`. La file d'attente et les badges en sont l'essentiel. Ça rend l'audit visuel et les corrections de graisse difficiles (un sélecteur CSS ne suffit pas).

### D. Accessibilité

**D1 — Sémantique d'état** · P1 · V
- 0 `aria-current` (onglets, piste en cours), 0 `aria-pressed` (aléatoire, répéter, cœur), 1 `aria-live`. 79 `aria-label`, 22 `role=` : bonne base à compléter.
- Correction : `aria-pressed` sur aléatoire/répéter/like, `aria-current="page"` sur l'onglet actif, `aria-live="polite"` sur le toast et le titre du lecteur.
- Risque : très faible. Validation : TalkBack/VoiceOver annoncent l'état.

**D2 — Focus** · P2 · V : 13 `outline:none` pour 4 `focus-visible`. À vérifier élément par élément au clavier (utile PWA/desktop).

**D3 — Taille de texte système** · P2 · V : aucune unité relative. Sur Android, `font-size` en px ignore le réglage de taille de police. Décision de produit à prendre (usage perso).

**D4 — Zones tactiles** · NV : aucune mesure faite. Candidats : boutons à icône de 20 px, croix de 16 px (`ECARTS.md`).

### E. Performance et robustesse (NV sauf mention)

| Sujet | Constat V | À mesurer |
|---|---|---|
| Images | 57 balises `<img>`, 0 avec `width/height`, 9 `loading="lazy"`, 0 `decoding="async"` | décalage de mise en page au chargement |
| Listes longues | pas de virtualisation ni `content-visibility` | Bibliothèque > 500 titres |
| Observateurs | 0 `IntersectionObserver` | |
| Écouteurs | 100 `addEventListener` pour 7 `removeEventListener`, mais plusieurs gardes `_xxxBound` (ex. l.13681, 16719) | fuite à la réouverture de vues |
| Minuteurs | 3 `setInterval`, 3 `clearInterval` | OK en apparence |
| Safe areas | variables `--safe-*` présentes (l.111–114) ; 2 usages de `dvh/svh` | encoche, Dynamic Island |
| Clavier | aucune gestion (cf. B2) | |
| Retour Android | solide (l.17110) | |
| iOS | geste de bord JS en place ; pas de retour matériel | cohérence avec le geste natif WKWebView |

### F. Textes déjà signalés (reprise d'ECARTS.md)

- Suffixe « - Topic » affiché dans les recommandations de playlist : le code a des fonctions de nettoyage (`cleanArtistName`, l.14496), mais le cas de la page de recommandations est à rechecker. NV.
- Après suppression d'une playlist, retour à l'ancienne page « Mes Playlists ». NV.

## 4. Matrice de couverture des fonctionnalités

| Fonction | Statut | Preuve / remarque |
|---|---|---|
| Lecture, pause, précédent, suivant | Présent | `togglePlay`, MediaSession (l.6140) |
| Aléatoire, répétition | Présent | `S.shuffle`, `S.repeat` (l.7325–7830) ; état visuel à vérifier (`aria-pressed` absent) |
| File d'attente | Partiel | panneau bureau, réorganisation douteuse au toucher (A1, A2) |
| Ajout à la file par balayage | Présent | l.16890 |
| Appui long = menu | Présent | l.16900 |
| Suppression par balayage gauche (playlist, likés) | Présent | l.13672 |
| Pull-to-refresh | Présent | l.13603 |
| Paroles synchronisées | Présent | LRCLIB, l.14840 ; la couverture dépend de la base LRCLIB |
| Minuterie d'arrêt | Présent | l.14894 |
| Haptique | Présent | 12 appels `haptic/tapFeedback` |
| Retour Android + geste de bord | Présent | l.17110, l.16780 |
| Recherche validée explicitement | Présent (décision produit) | |
| Sync Firebase | Présent | `onSnapshot` l.16076 |
| Recherche vocale | Partiel | KO dans l'APK sans plugin natif |
| Lecture hors ligne réelle | Absent | seul un badge d'affichage (l.4422) ; ne pas le présenter comme de l'écoute hors ligne |
| Égaliseur | Absent | 0 occurrence |
| Mix quotidiens | Absent | 0 occurrence (existent : radios titre, décennie) |
| Statistiques d'écoute | Très partiel | `sevenz_stats` ×2 |
| Widgets iOS/Android | Non vérifié | hors `index.html` (natif) |
| CarPlay / Android Auto | Absent côté web | 0 occurrence ; natif non audité |
| Synchro de lecture entre appareils | Absent | Firestore synchronise les données, pas l'état de lecture |
| Normalisation du volume | Non vérifié | natif |
| Lecture sans interruption | Présent sur Android (fondu), NV sur iOS | |
| Playlists collaboratives | Planifié | `PLAN-collab-playlist.md` |

## 5. Inventaire des composants

| Composant | Où | Cohérence |
|---|---|---|
| Tokens couleur / surface | `:root` l.123–168, `--r-object`, `--r-control` l.5705 | bon |
| Puces de filtre | `.lib-chip`, `.search-chip` | à aligner (`ECARTS.md`) |
| Ligne de piste | `.track`, `.pl-track-row`, `.search-results-list` | 3 variantes |
| Carte album/artiste | `.albums-row` | cercle/carré respecté |
| Feuille du bas | `_openSheet`, `.np-sheet`, `.cpl-sheet` | 3 mécanismes |
| File d'attente | panneau inline | hors système |
| Mini-lecteur | `.player` | ok, gestes présents |
| Toast | `showToast` | à unifier avec `aria-live` |
| Squelette | 49 occurrences de `skeleton` | présent |
| Dialogues (nom de playlist) | `.cpl-*` | quasi parfait selon `ECARTS.md` |

## 6. Plan de correction proposé (rien n'est lancé)

1. **Accessibilité d'état (D1)** : `aria-pressed`, `aria-current`, `aria-live`. Risque minimal, gain immédiat.
2. **Clavier et barre de nav (B2)**.
3. **Tokens** : typographie, durées, alertes (C1, C2, C4), sans changer le rendu.
4. **Reprise des écarts d'`ECARTS.md`** encore ouverts (puces de recherche, dégradé Bibliothèque, graisses, feuille « Trier »), après re-capture pour confirmer lesquels restent.
5. **File d'attente en feuille du bas + glisser au doigt (A1, A2)**, avec test sur appareil.
6. **Pile par onglet (B1)**.
7. **Transition pochette mini-lecteur → lecteur (A3)**.
8. **Mesures appareil (E)** : 60 images/s, listes longues, fuites d'écouteurs, safe areas.
9. **Fonctionnalités absentes (§4)** : à prioriser avec Nina, une par une.

## 7. Décisions à prendre avant toute modification

- Garde-t-on le texte `#FFFFFF` (look Spotify) malgré la règle « pas de blanc pur » ? Si oui, l'écrire dans un `DESIGN.md`.
- Le violet `#A57BFF` reste-t-il (focus, TIDAL, vérifié) ou disparaît-il au profit du vert ?
- Veut-on des tailles de texte qui suivent le réglage système (passage en `rem`) ?
- Quelles fonctionnalités de §4 comptent vraiment (égaliseur, mix quotidiens, CarPlay) ?

## 8. Contraintes respectées

Architecture, Deezer, recherche validée, Albert Sans, aucun logo ni police Spotify, aucun badge Hi-Res, pas de moteur audio touché, serveur local intact, aucun build ni déploiement.
