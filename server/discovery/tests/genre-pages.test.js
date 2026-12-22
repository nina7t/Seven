const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { GENRES } = require('../genres');
const { PAGES, topArtists, pickNewAlbums, addPhotos } = require('../genre-pages');

describe('pages de genre', () => {
  test('chaque genre a sa page, complète et sans playlist en double', () => {
    assert.deepEqual(Object.keys(PAGES).sort(), GENRES.map(g => g.id).sort());
    for (const g of GENRES) {
      const p = PAGES[g.id];
      assert.ok(p.of && p.fresh && p.moments.length >= 3 && p.icons.length >= 5, g.id);
      const ids = [...(p.lists || g.sources), ...p.moments, ...p.icons.map(i => i[0])];
      assert.equal(new Set(ids).size, ids.length, `doublon dans ${g.id}`);
      assert.ok(p.icons.every(i => i[1] && /^[0-9a-f]{32}$/.test(i[2])), g.id);
    }
  });

  test('artistes d’une playlist : les plus présents d’abord', () => {
    const t = (id, name) => ({ artist: { id, name } });
    assert.deepEqual(topArtists([t(1, 'A'), t(2, 'B '), t(2, 'B '), {}, t(3, '')]).map(a => a.name), ['B', 'A']);
  });

  test('nouveautés : moins d’un an, les plus récentes d’abord, singles en complément', () => {
    const now = Date.parse('2026-12-22');
    const al = (id, release_date, record_type = 'album', name = 'X') => ({ id, title: `T${id}`, release_date, record_type, artist: { name } });
    const albums = [al(1, '2026-01-10'), al(2, '2026-12-01'), al(3, '2020-01-01'), al(4, '2026-12-20', 'single'), al(5, '2026-11-01', 'album', 'Various Artists'), null];
    assert.deepEqual(pickNewAlbums(albums, now).map(a => a.id), ['2', '1', '4']);
    const enough = [6, 7, 8, 9].map(i => al(i, `2026-0${i}-01`));
    assert.ok(!pickNewAlbums([...enough, al(4, '2026-12-20', 'single')], now).some(a => a.id === '4'));
  });

  test('photos : jamais deux fois le même artiste, null si aucun n’en a', async ctx => {
    const hash = { a1: 'a'.repeat(32), a2: 'b'.repeat(32), sans: '' };
    ctx.mock.method(globalThis, 'fetch', async url => ({
      headers: new Map([['location', `https://cdn.test/images/artist/${hash[url.match(/artist\/(\w+)\//)[1]]}/400x400-0.jpg`]])
    }));
    const list = (id, ...artists) => ({ id, title: id, artists: artists.map(a => ({ id: a, name: a })) });
    const out = await addPhotos([list('a', 'a1', 'a2'), list('b', 'a1', 'sans', 'a2'), list('c', 'a1')]);
    assert.deepEqual(out.map(c => c.photo), [`https://cdn.test/images/artist/${hash.a1}/500x500-0.jpg`, `https://cdn.test/images/artist/${hash.a2}/500x500-0.jpg`, null]);
  });
});
