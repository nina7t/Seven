const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { isBadVariant, isChristmas, trackKey, filterCandidates } = require('../filters');

describe('isBadVariant', () => {
  test('détecte live et remaster', () => {
    assert.equal(isBadVariant('Bohemian Rhapsody (Remastered 2011)'), true);
    assert.equal(isBadVariant('Imagine (Live at Madison Square Garden)'), true);
    assert.equal(isBadVariant('Karaoke Version of Bad Romance'), true);
  });

  test('accepte les titres standards', () => {
    assert.equal(isBadVariant('Billie Jean'), false);
    assert.equal(isBadVariant('Smells Like Teen Spirit'), false);
  });
});

describe('chansons de Noël', () => {
  const yes = ['Silent Night (Christmas Is Coming)', 'Santa Claus Is Coming To Town', 'What Christmas Means To Me', 'Christmas Song (Chestnuts Roasting)',
    'Santa Tell Me', 'Dear Santa', 'Petit Papa Noël', 'Vive le vent', 'Let It Snow! Let It Snow! Let It Snow!', 'O Holy Night', 'Oh Holy Night', 'Feliz Navidad', 'Last Xmas',
    'Oh Santa!', "Santa's Coming for Us", "santa doesn't know you like i do", 'Soul Cake', 'A Warm Little Home On A Hill', "Mary's Boy Child / Oh My Lord",
    "(Everybody's Waitin' For) The Man With The Bag", 'Fairytale of New York (feat. Kirsty MacColl)', 'Underneath the Tree - Live'];
  const no = ['Santa Monica', 'Santa Fe', 'Maria Maria (feat. Santana)', 'Sometimes It Snows in April', 'Noëlle', 'Smooth Operator', 'Silent Lucidity',
    'Merry Christmas Mr. Lawrence', 'Ballad (feat. Noel Gallagher)', 'Winter', 'Holy Diver', 'Bells of War', 'Night Fever',
    'Santa', 'Semana Santa', 'Hallelujah', 'What A Wonderful World', 'Ave Maria', 'Happy New Year', 'Snowman', 'Winter Song', 'Joy to the World', 'Believe', 'Holiday', 'River', ''];
  test('reconnaît les titres de Noël, pas leurs voisins', () => {
    for (const title of yes) assert.equal(isChristmas({ title }), true, title);
    for (const title of no) assert.equal(isChristmas({ title }), false, title);
  });
  test('reconnaît un album de Noël', () => {
    assert.equal(isChristmas({ title: 'Someday at the Table', album: 'A Motown Christmas' }), true);
    assert.equal(isChristmas({ title: 'The Snow It Melts The Soonest', artist: 'Sting', album: "If On A Winter's Night" }), true);
    assert.equal(isChristmas({ title: "It Won't Cool Off", artist: 'Dean Martin', album: 'Let It Snow' }), true);
    assert.equal(isChristmas({ title: 'Holiday', artist: 'Madonna', album: 'Holiday' }), false);
  });
  test('un titre partagé ne compte que chez l’artiste de la chanson de Noël', () => {
    assert.equal(isChristmas({ title: 'Snowman', artist: 'Sia' }), true);
    assert.equal(isChristmas({ title: 'Joy to the World', artist: 'Mariah Carey' }), true);
    assert.equal(isChristmas({ title: 'Joy to the World', artist: 'Three Dog Night' }), false);
  });
  test('écartées d’une radio, gardées si elle part d’une chanson de Noël', () => {
    const list = [{ title: 'Silent Night', artist: 'Sting', normalizedKey: 'sting|silentnight' }, { title: 'Roxanne', artist: 'The Police', normalizedKey: 'police|roxanne' }];
    const titles = seed => filterCandidates(list, { seed }).map(t => t.title);
    assert.deepEqual(titles({ title: 'Smooth Operator', album: 'Diamond Life' }), ['Roxanne']);
    assert.deepEqual(titles({ title: 'Last Christmas' }), ['Silent Night', 'Roxanne']);
  });
});

describe('filterCandidates', () => {
  test('écarte la graine, les rejetés et ce qui a déjà été joué dans cette radio', () => {
    const candidates = [
      { title: 'Seed', artist: 'A', normalizedKey: 'a|seed', tags: [] },
      { title: 'Played', artist: 'B', normalizedKey: 'b|played', tags: [] },
      { title: 'Disliked', artist: 'C', normalizedKey: 'c|disliked', tags: [] },
      { title: 'Keep', artist: 'D', normalizedKey: 'd|keep', tags: [] }
    ];
    const result = filterCandidates(candidates, {
      seedKey: 'a|seed',
      excludeKeys: new Set(['b|played']),
      dislikedKeys: new Set(['c|disliked'])
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].title, 'Keep');
  });

  test("garde les titres déjà écoutés par l'auditeur : ce sont ses classiques", () => {
    const candidates = [
      { title: 'Un classique', artist: 'A', normalizedKey: 'a|classique', tags: [] },
      { title: 'Une découverte', artist: 'B', normalizedKey: 'b|decouverte', tags: [] }
    ];
    // L'historique d'écoute n'est plus un motif d'exclusion.
    const result = filterCandidates(candidates, { excludeKeys: new Set() });
    assert.equal(result.length, 2);
  });

  test('garde une seule version de chaque chanson, l’originale', () => {
    const c = (title, artist = 'Seal') => ({ title, artist, normalizedKey: trackKey(title, artist) });
    const titles = (list, opts) => filterCandidates(list, opts).map(t => t.title);
    const list = [c('Kiss from a Rose (Acoustic)'), c('Crazy'), c('Kiss from a Rose'), c('Crazy', 'Aerosmith')];
    assert.deepEqual(titles(list, {}), ['Kiss from a Rose', 'Crazy', 'Crazy']);
    // Ni la chanson de départ ni une chanson déjà jouée ne reviennent dans une autre version.
    assert.deepEqual(titles([list[0], list[1]], { seed: { title: 'Kiss from a Rose', artist: 'Seal' } }), ['Crazy']);
    assert.deepEqual(titles([list[0], list[1]], { excludeKeys: new Set(['seal|kissfromarose']) }), ['Crazy']);
  });

  test('écarte les variantes indésirables', () => {
    const candidates = [
      { title: 'Bad Romance (Official Video)', artist: 'Lady Gaga', normalizedKey: 'x', tags: [] },
      { title: 'Bad Romance', artist: 'Lady Gaga', normalizedKey: 'y', tags: [] }
    ];
    const result = filterCandidates(candidates, {});
    assert.equal(result.length, 1);
    assert.equal(result[0].title, 'Bad Romance');
  });
});
