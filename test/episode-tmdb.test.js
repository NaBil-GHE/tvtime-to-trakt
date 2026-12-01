import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import cache from '../src/cache.js';
import Importer from '../src/importer.js';
import search from '../src/search.js';
import trakt from '../src/trakt.js';

const episodeRow = {
    type: 'watch',
    media_type: 'episode',
    tmdb_id: '1984483',
    title: 'Slow Horses',
    season: '1',
    episode: '1',
    watched_at: '2022-07-31T22:19:00.000000Z',
    rating: ''
};

const originalGet = trakt.get;
const originalAddToHistory = trakt.addToHistory;
const originalRateItem = trakt.rateItem;
const originalFind = search.find;

beforeEach(() => {
    cache.data = {};
    cache.loaded = true;
});

afterEach(() => {
    trakt.get = originalGet;
    trakt.addToHistory = originalAddToHistory;
    trakt.rateItem = originalRateItem;
    search.find = originalFind;
});

test('finds an episode by TMDB ID and distinguishes it in the cache', async () => {
    const episode = { ids: { trakt: 42, tmdb: 1984483 }, season: 1, number: 1 };
    const requests = [];
    trakt.get = async (_endpoint, config) => {
        requests.push(config.params);
        return { data: [{ episode }] };
    };

    const match = await search.find(episodeRow, 'shows');
    const cachedMatch = await search.find(episodeRow, 'shows');

    assert.deepEqual(requests, [{
        query: '1984483',
        id_type: 'tmdb',
        type: 'episode'
    }]);
    assert.deepEqual(match, { item: episode, type: 'episode' });
    assert.deepEqual(cachedMatch, match);
    assert.ok(cache.has('episode_tmdb_1984483'));
});

test('falls back to the existing show lookup when the episode ID does not match', async () => {
    const show = { ids: { trakt: 24 }, title: 'Slow Horses' };
    const requests = [];
    trakt.get = async (_endpoint, config) => {
        requests.push(config.params.type);
        return config.params.type === 'episode'
            ? { data: [] }
            : { data: [{ show }] };
    };

    const match = await search.find(episodeRow, 'shows');

    assert.deepEqual(requests, ['episode', 'show']);
    assert.deepEqual(match, { item: show, type: 'show' });
});

test('reads existing cached show results', async () => {
    const show = { ids: { trakt: 24 }, title: 'Slow Horses' };
    cache.set('tmdb_123', { result: show });
    trakt.get = async () => {
        throw new Error('Expected the cached result to be used');
    };

    const match = await search.find({ media_type: 'show', tmdb_id: '123' }, 'shows');

    assert.deepEqual(match, { item: show, type: 'show' });
});

test('imports direct episode matches using Trakt episode IDs', async () => {
    const episode = { ids: { trakt: 42 }, season: 1, number: 1 };
    const payloads = [];
    const ratings = [];
    search.find = async () => ({ item: episode, type: 'episode' });
    trakt.addToHistory = async payload => payloads.push(payload);
    trakt.rateItem = async (...args) => ratings.push(args);

    const importer = new Importer();
    await importer.processRow({ ...episodeRow, rating: '8' }, 1);

    assert.deepEqual(payloads, [{
        episodes: [{
            ids: { trakt: 42 },
            watched_at: episodeRow.watched_at
        }]
    }]);
    assert.deepEqual(ratings, [[42, 8, 'episode']]);
    assert.ok(importer.existingEpisodeIds.has(42));
});

test('skips an already imported direct episode', async () => {
    const episode = { ids: { trakt: 42 }, season: 1, number: 1 };
    let addCalls = 0;
    search.find = async () => ({ item: episode, type: 'episode' });
    trakt.addToHistory = async () => { addCalls++; };

    const importer = new Importer();
    importer.existingEpisodeIds.add(42);
    await importer.processRow(episodeRow, 1);

    assert.equal(addCalls, 0);
    assert.equal(importer.stats.skipped, 1);
});
