// Vocabulaire de « Demander à l'app » : tout est écrit sans accent, en minuscules, comme
// ask-parse.js découpe le texte (« R&B » → « r and b », « hip-hop » → « hip hop »).
const list = s => s.split(',').map(w => w.trim()).filter(Boolean);

const GENRE_WORDS = {
  'rap-fr': 'rap francais, rap fr, hip hop francais, rap de france, rap en francais, french rap',
  'rap-us': 'rap us, rap americain, hip hop americain, us rap, american rap, rap ricain, trap, trap us, cloud rap, gangsta rap, west coast, east coast',
  rap: 'rap, hip hop, hiphop, rappeur, rappeuse',
  pop: 'pop, musique pop, electropop, electro pop',
  rnb: 'rnb, r and b, r n b, rn b, r b, rhythm and blues, rythm and blues, contemporary rnb',
  chanson: 'chanson francaise, variete francaise, variete, varietes, variet, chansons francaises, chanson a texte, de la chanson, ajoute la chanson, pop francaise, pop fr, french pop',
  afro: 'afro, afrobeat, afrobeats, afro beat, afro pop, afropop, musique africaine, musiques africaines, afro trap, naija',
  rock: 'rock, rock n roll, rock and roll, rocknroll, rock alternatif, rock us',
  electro: 'electro, electronique, musique electronique, electronica, electronic, edm, elektro',
  'soul-funk': 'soul funk, soul and funk, motown, groove, groovy',
  jazz: 'jazz, jazzy, jaz, swing',
  indie: 'indie, inde, indie rock, indie pop, rock independant, pop independante, pop inde, rock inde, independant, alternatif, alternative',
  latino: 'latino, latin, musique latine, musiques latines, musique latino, latina, sud americain',
  reggae: 'reggae, regae, reagge, reggea, regge, ragga, roots reggae, ska',
  zouk: 'zouk, kompa, konpa, compas, zouk love, musique antillaise, antillais, antilles',
  house: 'house, house music, musique house',
  techno: 'techno, tekno, tek, tekno, minimale, techno minimale, minimal techno',
  disco: 'disco',
  metal: 'metal, heavy metal, metalleux, hardcore, nu metal, death metal, black metal, thrash',
  'k-pop': 'k pop, kpop, pop coreenne, musique coreenne',
  blues: 'blues',
  classique: 'classique, musique classique, musiques classiques, du classique, opera, baroque, symphonie, orchestre, piano classique, classical',
  'boom-bap': 'boom bap, boombap, boum bap',
  'rap-old-school': 'rap old school, old school, hip hop old school, oldschool, rap a l ancienne, old school hip hop, old school rap, vieux rap',
  drill: 'drill, drill fr, drill uk, rap drill',
  'jazz-rap': 'jazz rap, rap jazz, rap jazzy, jazz hip hop, jazzy hip hop, hip hop jazz, hip hop jazzy',
  'deep-house': 'deep house, deephouse, deep',
  'tech-house': 'tech house, techhouse',
  'afro-house': 'afro house, afrohouse',
  'french-touch': 'french touch, electro francaise, electro fr, house francaise',
  synthwave: 'synthwave, synth wave, retrowave, outrun',
  'synth-pop': 'synth pop, synthpop, synthe pop',
  'drum-and-bass': 'drum and bass, drum n bass, dnb, drum bass, d n b, drumnbass, drum and base, liquid',
  jungle: 'jungle',
  dubstep: 'dubstep, dub step',
  trance: 'trance, psytrance, psy trance, transe',
  eurodance: 'eurodance, euro dance, dance des annees',
  phonk: 'phonk',
  hyperpop: 'hyperpop, hyper pop',
  ambient: 'ambient, musique ambiante, musique d ambiance, nappes, drone',
  'trip-hop': 'trip hop, triphop',
  'lo-fi': 'lo fi, lofi, lo fi hip hop, lofi hip hop, low fi',
  'neo-soul': 'neo soul, neosoul, nu soul, nusoul',
  soul: 'soul, soul music',
  funk: 'funk, funky',
  gospel: 'gospel, gospels',
  'italo-disco': 'italo disco, italo, italodisco',
  'rock-fr': 'rock francais, rock fr, french rock, rock en francais',
  'new-wave': 'new wave, newwave, cold wave, coldwave',
  'post-punk': 'post punk, postpunk',
  punk: 'punk, punk rock, punk francais',
  'pop-punk': 'pop punk, poppunk',
  grunge: 'grunge',
  'hard-rock': 'hard rock, hardrock, hard',
  folk: 'folk, indie folk, folk rock, folk song',
  country: 'country, musique country',
  'dream-pop': 'dream pop, dreampop, shoegaze, shoegazing',
  'bossa-nova': 'bossa nova, bossa, bossanova, musique bresilienne, bresilien, bresilienne',
  samba: 'samba, pagode',
  salsa: 'salsa',
  reggaeton: 'reggaeton, reggeaton, regeton, regueton, reggaton, regaeton, perreo',
  bachata: 'bachata',
  cumbia: 'cumbia',
  flamenco: 'flamenco, flamenca',
  dancehall: 'dancehall, dance hall, shatta',
  dub: 'dub',
  amapiano: 'amapiano, amapiyano',
  'rumba-congolaise': 'rumba congolaise, rumba, ndombolo, musique congolaise, soukous',
  'coupe-decale': 'coupe decale, musique ivoirienne',
  'city-pop': 'city pop, citypop, pop japonaise',
  bebop: 'bebop, be bop, bop, hard bop',
  'cool-jazz': 'cool jazz',
  'acid-jazz': 'acid jazz, jazz funk',
  'jazz-manouche': 'jazz manouche, manouche, swing manouche, gypsy jazz',
  'musique-de-film': 'musique de film, musiques de films, musique de films, musiques de film, bande originale, bandes originales, soundtrack, bo de film, bo de films'
};

// Style demandé sans sélection à lui : on prend le genre le plus proche, et on le dit.
const LOOSE = {
  trap: 'trap', 'trap us': 'trap', 'cloud rap': 'cloud rap', 'gangsta rap': 'gangsta rap', 'west coast': 'west coast', 'east coast': 'east coast',
  swing: 'swing', ska: 'ska', minimale: 'minimale', 'techno minimale': 'minimale', 'minimal techno': 'minimale',
  opera: 'opéra', baroque: 'baroque', symphonie: 'symphonie', orchestre: 'orchestre', 'black metal': 'black metal', 'death metal': 'death metal', thrash: 'thrash', hardcore: 'hardcore',
  soukous: 'soukous', ndombolo: 'ndombolo', kompa: 'kompa', konpa: 'konpa', shatta: 'shatta', groove: 'groove', groovy: 'groovy', 'afro trap': 'afro trap'
};

const CONTEXT_WORDS = {
  studieux: 'studieux, reviser, revision, revisions, etudier, etudes, etude, bosser, travailler, travail, taf, concentration, concentrer, me concentrer, focus, lecture, lire, bouquiner, bureau, coder, bouleau, teletravail, study, studying, work, exams, examens, partiels',
  'anti-stress': 'anti stress, antistress, relax, relaxant, relaxante, relaxation, relaxer, detente, detendre, detendu, zen, apaisant, apaisante, apaiser, destresser, stress, stresse, stressee, decompresser, souffler',
  'coin-du-feu': 'coin du feu, au coin du feu, cheminee, cocooning, cocon, cosy, plaid, sous un plaid, soiree cosy, soiree d hiver, hiver',
  'dimanche-matin': 'dimanche matin, dimanche, matin, matinee, le matin, reveil, reveiller, me reveiller, petit dejeuner, petit dej, brunch, cafe, grasse matinee, morning',
  'jour-de-pluie': 'jour de pluie, pluie, il pleut, pluvieux, automne, rainy day',
  dormir: 'dormir, sommeil, m endormir, endormir, s endormir, sieste, dodo, coucher, berceuse, berceuses, sleep, sleeping',
  'bonne-humeur': 'bonne humeur, de bonne humeur, joyeux, joyeuse, joie, heureux, heureuse, gai, gaie, feel good, feelgood, happy, positif, positive, ensoleille, good vibes, good vibe, good mood, upbeat, qui donne le sourire, sourire, solaire',
  'sur-la-route': 'sur la route, route, voiture, en voiture, conduire, conduite, trajet, road trip, roadtrip, driving, rouler, train',
  calme: 'calme, calmes, tranquille, tranquilles, tranquillou, tranquilou, chill, chiller, chillax, pose, posee, posey, doux, douce, douces, doucement, smooth, soiree tranquille, soiree calme, soiree posee, soiree chill, calm, soft, reposant, reposante, paisible, planant, planante',
  triste: 'triste, tristes, tristesse, melancolique, melancoliques, melancolie, pleurer, sad, deprime, deprimant, cafard, spleen, nostalgique, nostalgie, chagrin, rupture, coeur brise',
  ballades: 'slow, slows, ballade, ballades, romantique, romantiques, amour, d amour, saint valentin, st valentin, diner romantique, soiree romantique, love songs, love',
  yoga: 'yoga, meditation, mediter, stretching, etirements',
  ete: 'ete, l ete, estival, estivale, plage, vacances, summer, piscine',
  apero: 'apero, aperitif, aperos, happy hour, terrasse',
  cuisiner: 'cuisiner, cuisine, cuisinant, la cuisine, preparer a manger, diner entre amis, diner, cooking, repas',
  menage: 'menage, le menage, faire le menage, ranger, bricoler, bricolage, repassage, nettoyer',
  soiree: 'soiree, soirees, fete, fetes, faire la fete, danser, danse, dansant, dansante, dansants, dansantes, teuf, party, dance, clubbing, boite, club, anniversaire, ambiancer, dancefloor, piste',
  energie: 'energique, energiques, energie, plein d energie, qui bouge, bouge, qui pete, peche, la peche, punchy, entrainant, entrainante, entrainants, motivant, motivante, motivation, motiver, dynamique, dynamiques, rythme, rythmes, rythmee, booster, energetic, qui envoie, patate',
  sport: 'sport, sportif, muscu, musculation, entrainement, salle de sport, fitness, workout, gym, velo, crossfit, training',
  courir: 'courir, course, course a pied, footing, jogging, running, run, marathon, footin'
};

const DECADE_WORDS = {
  1950: 'annees cinquante, fifties, 50s', 1960: 'annees soixante, sixties, 60s, yeye, yeyes', 1970: 'annees soixante dix, seventies, 70s',
  1980: 'annees quatre vingt, annees quatre vingts, eighties, 80s', 1990: 'annees quatre vingt dix, nineties, 90s',
  2000: 'annees deux mille, 2000s, 00s', 2010: 'annees deux mille dix, 2010s, 10s', 2020: 'annees deux mille vingt, 2020s, 20s'
};

const POPULAR = {
  '-1': 'peu connu, peu connus, peu connue, peu connues, pas connu, pas connus, pas connue, pas connues, meconnu, meconnus, meconnue, meconnues, inconnu du grand public, underground, confidentiel, confidentiels, pepite, pepites, obscur, obscurs, rare, rares, hidden gems, de niche, niche, sous cote, sous cotes, sous estime',
  1: 'connu, connus, connue, connues, celebre, celebres, populaire, populaires, mainstream, commercial, commerciale, grand public, tube, tubes, hit, hits, gros sons, incontournable, incontournables, classiques, les classiques, grands classiques, best of, popular, que tout le monde connait'
};

const FAMILIAR = {
  new: 'que je ne connais pas, que je connais pas, que j connais pas, je ne connais pas, je connais pas, connais pas, connait pas, jamais entendu, jamais ecoute, jamais ecoutes, jamais ecoutee, que je n ai jamais entendu, que je n ai jamais ecoute, que j ai jamais ecoute, que j ai jamais entendu, pas encore entendu, pas encore ecoute, inconnu, inconnus, inconnue, inconnues, decouvrir, decouverte, decouvertes, me faire decouvrir, fais moi decouvrir, nouveaux artistes, nouvel artiste, artistes que je ne connais pas, i ve never heard, i haven t heard, haven t heard before, i don t know, new to me',
  known: 'que je connais, que j aime, que j adore, mes artistes, mes artistes preferes, artistes que j aime, mes favoris, mes titres likes, mes likes, mes gouts, que j ecoute, que j ecoute souvent, mes preferes, my favorites, artists i like'
};

const RECENT = 'recent, recents, recente, recentes, recemment, nouveaute, nouveautes, nouvelles sorties, dernieres sorties, sorties recentes, sortie recente, qui viennent de sortir, vient de sortir, viennent de sortir, sorti recemment, actuel, actuels, actuelle, actuelles, du moment, en ce moment, de cette annee, cette annee, nouveaux sons, nouveaux titres, nouvelle musique, nouvelles musiques, nouveaux morceaux, derniers titres, derniers sons, tout neuf, new music, new releases, recent stuff, latest';

const TEMPO = {
  vfast: 'tres rapide, tres rapides, super rapide, a fond, tres vite, ultra rapide',
  fast: 'rapide, rapides, vite, speed, tempo rapide, tempo eleve, fast, faster, accelere, accelerer, uptempo, up tempo',
  slow: 'lent, lents, lente, lentes, lentement, tempo lent, slower, ralenti, ralentir, downtempo, down tempo',
  vslow: 'tres lent, tres lents, tres lente, tres lentes, super lent, ultra lent'
};

// Compris, mais que l'app ne sait pas vérifier : elle le dit et n'en tient pas compte.
const UNSUPPORTED = [
  ['en francais, francophone, francophones, chante en francais, paroles francaises, en anglais, anglophone, anglophones, en espagnol, en italien, en arabe, en portugais, en japonais, en allemand, francais, francaise, francaises, anglais', 'Je ne sais pas dans quelle langue un titre est chanté'],
  ['instrumental, instrumentale, instrumentaux, sans paroles, sans voix, sans chant, instrumentals, paroles', 'Je ne sais pas si un titre a des paroles'],
  ['voix de femme, voix feminine, voix feminines, voix de femmes, chanteuse, chanteuses, voix d homme, voix masculine, voix grave, chanteurs, chanteur', 'Je ne sais pas reconnaître une voix'],
  ['ancien, anciens, ancienne, anciennes, vieux, vieille, vieilles, vieilleries, vintage, retro, old', 'Je ne connais pas la date exacte des titres : précise plutôt une décennie'],
  ['noel, de noel, chants de noel, chanson de noel, chansons de noel, musique de noel, christmas', 'Les chants de Noël ne sont pas dans mes sélections'],
  ['explicite, explicites, gros mots, vulgaire, pour enfants, pour les enfants, enfants', 'Je ne sais pas vérifier les paroles d’un titre'],
  ['piano, guitare, violon, saxophone, saxo, trompette, batterie, basse, acoustique, basses', 'Je ne sais pas reconnaître les instruments'],
  ['en live, live, concert, concerts, remix, remixes, reprise, reprises, covers', 'Je ne trie pas les versions (live, remix, reprise)'],
  ['tonalite, en mineur, en majeur, mineur, majeur, meme tonalite', 'Je ne connais pas la tonalité des titres']
];

const SURPRISE = 'surprends moi, surprend moi, surprenez moi, au hasard, n importe quoi, ce que tu veux, comme tu veux, n importe, peu importe, surprise, surprise me, quelque chose de nouveau pour moi';
const REROLL = 'autre chose, d autres titres, d autres chansons, d autres morceaux, d autres sons, autres titres, autres chansons, d autres, recommence, change, refais, encore une fois, melange, autre selection, change tout';
const HIS = 'ses titres, ses chansons, ses morceaux, ses sons, ses musiques, ses propres titres, que lui, que elle, qu elle, juste lui, juste elle, his songs, her songs, just his, just her, ses';

const NEGATIVE = 'sans, sauf, hors, excepte, a part, evite, eviter, evites, enleve, enlever, enleves, retire, retirer, retires, vire, virer, supprime, supprimer, pas de, pas d, pas du, pas des, pas la, pas le, pas les, pas, ni, aucun, aucune, zero, stop, moins de, moins d, without, no, not, remove, plus aucun, j en ai marre, marre de, marre du, trop de, trop d';
const LIKE = 'comme, comme du, comme de la, dans le style, dans le style de, dans le style du, dans le style des, dans le style d, du style de, du style, style de, style, dans l esprit de, dans l esprit d, dans la veine de, dans la veine d, dans le genre de, dans le genre, dans le genre d, du genre, genre, a la maniere de, facon, a la facon de, similaire a, similaires a, proche de, proches de, proche d, qui ressemble a, qui ressemblent a, ressemble a, ressemblant a, inspire de, inspire par, type, du type, like, similar to, artistes proches de, dans l ambiance de, a la sauce, fans de, fan de';
const ADD = 'ajoute, ajouter, ajoutes, rajoute, rajouter, rajoutes, rajoute moi, encore, aussi, avec, plus de, plus d, un peu de, un peu d, add, more, mets aussi, et aussi';
const REPLACE = 'plutot, a la place, remplace, remplacer, finalement, en fait, uniquement, seulement, que du, que de la, que des, rien que, exclusivement, only, just, juste, instead, change pour, passe a, passe au';
const NOT_NEGATIVE = 'je ne sais pas, je sais pas, sais pas, pourquoi pas, pas mal, pas mal de, pas grave, c est pas mal, s il te plait, s il vous plait, si tu peux, tout le monde, tout court';

// Mots de liaison et de politesse : ni critère ni incompréhension.
const STOP = new Set(list(`
a, ai, make, it, artist, artists, stuff, this, pr, pcq, q, mix, radio, set, voudrai, aie, aimerai, aimerais, aime, ait, allez, alors, ambiance, ambiances, and, app, apres, midi, artiste, artistes, as, assez, au, aujourd, hui, aux, avec, avoir, balance, bah, ben, besoin, bien, bon, bonne, bonnes, bons, bonjour, but, c, ca, can, ce, cela, celle, celui, ces, cet, cette, chanson, chansons, chanter, chante, cherche, chercher, chez, choisis, chose, choses, coucou, cree, creer, d, dans, de, demain, des, dire, dis, donc, donne, donner, dont, du, e, ecoute, ecouter, elle, elles, en, encore, entendre, envie, es, est, et, etait, ete la, etre, euh, eux, fais, fait, faire, fasse, faut, faudrait, find, for, genial, geniale, genre, genres, give, gros, grosse, hello, hey, hits du, i, idee, idees, il, ils, in, j, je, joli, jolie, jolies, jouer, joue, jour, journee, juste, l, la, le, les, leur, lance, liste, lister, m, ma, mais, maintenant, me, mes, met, mets, mettre, merci, mien, mieux, moi, moment, mon, morceau, morceaux, music, musical, musicale, musique, musiques, my, n, ne, need, nice, non, nos, notre, nous, nuit, of, ok, on, ou, oui, par, partir, passe, passer, pendant, petit, petite, petits, peu, peut, peux, please, plait, play, playlist, playlists, plus, plusieurs, possible, pour, pourrais, prend, prends, preparer, propose, proposer, puis, put, qu, quand, quel, quelle, quelque, quelques, qui, que, quoi, recherche, s, sa, salut, se, selection, sera, ses, set, si, simple, soir, soiree la, soit, some, something, son, song, songs, sons, sont, sorte, sorti, sois, stp, style, styles, suis, sur, svp, super, sympa, sympas, t, ta, te, tempo, tes, the, titre, titres, to, toi, ton, top, toujours, tous, tout, toute, toutes, track, tracks, tres, trop, trouve, trouver, truc, trucs, tu, un, une, va, vais, vas, veu, veut, veux, viens, voila, voudrai, voudrais, vraiment, want, with, would, y, year, you, zik, zic, bpm, wesh, frere, meuf, grave, ouais, bref, voir, belle, belles, beau, beaux, cool, idealement, environ, entre, vers, autour, max, maximum, minimum, moins, bcp, beaucoup, deja, la, seul, seule, amis, potes, copains, maison, chez moi, rentrer, voix, version, versions, sortir, before, by, from, i m, that, annees, annee, rythme de, truc du, mood, vibe, vibes, univers, esprit, sonorites, sonorite, touche, note, melodie, melodies, cote, tendance, plutot, special, speciale, specialement, parfait, parfaite, ideal, ideale, pres, histoire, partie, exemple, heure, heures, minute, minutes, min, mn, h
`));

module.exports = { list, GENRE_WORDS, LOOSE, CONTEXT_WORDS, DECADE_WORDS, POPULAR, FAMILIAR, RECENT, TEMPO, UNSUPPORTED, SURPRISE, REROLL, HIS, NEGATIVE, LIKE, ADD, REPLACE, NOT_NEGATIVE, STOP };
