const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { isBadVariant, isChristmas, filterCandidates } = require('../filters');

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
    'Santa Tell Me', 'Dear Santa', 'Petit Papa Noël', 'Vive le vent', 'Let It Snow! Let It Snow! Let It Snow!', 'O Holy Night', 'Feliz Navidad', 'Last Xmas'];
  const no = ['Santa Monica', 'Santa Fe', 'Maria Maria (feat. Santana)', 'Sometimes It Snows in April', 'Noëlle', 'Smooth Operator', 'Silent Lucidity',
    'Merry Christmas Mr. Lawrence', 'Ballad (feat. Noel Gallagher)', 'Winter', 'Holy Diver', 'Bells of War', 'Night Fever'];
  test('reconnaît les titres de Noël, pas leurs voisins', () => {
    for (const title of yes) assert.equal(isChristmas({ title }), true, title);
    for (const title of no) assert.equal(isChristmas({ title }), false, title);
  });
  test('reconnaît un album de Noël', () => {
    assert.equal(isChristmas({ title: 'Someday at the Table', album: 'A Motown Christmas' }), true);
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
