import test from 'node:test';
import assert from 'node:assert/strict';
import { findAlternative, otherSources } from '../js/source-picker.js';
import { sources } from '../js/api.js';
import { playbackUrl, historyRequest, playerState } from '../js/store.js';
import { rememberEpisode } from '../js/media.js';

const signal = new AbortController().signal;
const source = { id: 'test', name: '备用', url: 'https://test.example/api' };
const previous = ['https://old.example/1.mp4', 'https://old.example/2.mp4'];
const episodes = ['https://new.example/1.m3u8', 'https://new.example/2.m3u8?u=a%26b'];
const state = { title: '星际穿越', year: '2014', source: '旧源', sourceId: 'dyttzy', episodes: previous, index: 1 };
const good = { vod_id: '24', vod_name: state.title, vod_year: '2014' };

test('alternative sources exclude the current provider, its aliases and its display name', () => {
    const selected = [...sources(['dyttzy1']), source, { ...source, name: '旧源', id: 'alt' }];
    assert.deepEqual(otherSources(state, selected), [source]);
    assert.deepEqual(otherSources({ ...state, sourceId: 'test' }, [source]), []);
});

test('only exact title and compatible year are eligible, and a known year outranks a missing one', async t => {
    const seen = [];
    const mock = t.mock.method(globalThis, 'fetch', async url => {
        const dest = new URL(decodeURIComponent(url.slice('/proxy/'.length)));
        const id = dest.searchParams.get('ids');
        seen.push(id || dest.searchParams.get('wd'));
        return Response.json({ list: id ? [{ ...good, vod_play_url: episodes.join('#') }] : [
            { ...good, vod_id: '1', vod_year: '2026' },
            { ...good, vod_id: '2', vod_name: state.title + '解说' },
            { ...good, vod_id: '3', vod_year: '' },
            good,
        ] });
    });
    const replacement = await findAlternative(state, source, signal);
    assert.deepEqual(seen, [state.title, '24']);
    assert.deepEqual(replacement.episodes, episodes);
    assert.equal(replacement.id, '24');
    mock.mock.mockImplementation(async () => Response.json({ list: [{ ...good, vod_year: '2015' }] }));
    assert.equal(await findAlternative(state, source, signal), null);
    assert.equal(mock.mock.callCount(), 3);
});

test('missing episodes, a recycled URL or a mismatched detail ID cannot become an alternate', async t => {
    let detail;
    t.mock.method(globalThis, 'fetch', async url => Response.json({
        list: [decodeURIComponent(url).includes('ids=') ? detail : good],
    }));
    for (const links of [[episodes[0]], previous, [episodes[0], previous[1]]]) {
        detail = { ...good, vod_play_url: links.join('#') };
        assert.equal(await findAlternative(state, source, signal), null);
    }
    detail = { ...good, vod_id: '100', vod_play_url: episodes.join('#') };
    await assert.rejects(findAlternative(state, source, signal), /未获取/);
});

test('changing provider preserves year, selected episode, seek time and same-site return in history', () => {
    const origin = 'https://cinema.example';
    const location = globalThis.location;
    const storage = globalThis.sessionStorage;
    try {
        globalThis.location = { origin, href: origin + '/player.html' };
        const tab = new Map();
        globalThis.sessionStorage = { setItem: (k, v) => tab.set(k, v) };
        const args = { ...state, source, id: '24', episodes, position: 57.3, returnUrl: '/?view=tv' };
        const query = new URL(playbackUrl(args), origin).searchParams;
        assert.equal(query.get('returnUrl'), '/?view=tv');
        assert.equal(query.get('url'), episodes[1]);
        assert.equal(query.get('source_code'), source.id);
        assert.equal(query.get('position'), '57');
        const player = playerState(query, JSON.parse(tab.get('playback')));
        assert.equal(player.year, '2014');
        const [record] = rememberEpisode(player, 60, 120, false);
        const resume = historyRequest(record, origin);
        assert.equal(resume.year, '2014');
        assert.equal(resume.index, 1);
        assert.equal(resume.position, 60);
        assert.equal(resume.source.id, source.id);
        const external = new URL(playbackUrl({ ...args, returnUrl: 'https://other.example' }), origin);
        assert.equal(external.searchParams.get('returnUrl'), '/');
    } finally {
        if (location === undefined) delete globalThis.location;
        else globalThis.location = location;
        if (storage === undefined) delete globalThis.sessionStorage;
        else globalThis.sessionStorage = storage;
    }
});
