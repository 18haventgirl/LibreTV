import test from 'node:test';
import assert from 'node:assert/strict';
import {
    displayTime, historyRequest, playerState, safeBack, webUrl, list, put, get, favorites, toggleFavorite, forgetPlayback,
} from '../js/store.js';
import { canResume, rememberEpisode, filterBreaks, hlsOptions } from '../js/media.js';

const origin = 'https://cinema.example.com';
const first = 'https://media.example.com/1.m3u8?key=a%26b%2Bc&locale=zh';
const second = 'https://media.example.com/2.mp4';
const episodes = [first, second];

test('existing links and quoted titles survive a round trip without double decoding', () => {
    const params = new URLSearchParams({
        title: "Y & 'Z'", url: first, index: 1, episodes: JSON.stringify(episodes), position: 33,
    });
    const actual = playerState(new URLSearchParams(params.toString()));
    assert.equal(actual.index, 0);
    assert.equal(actual.position, 33);
    assert.equal(actual.title, "Y & 'Z'");
    assert.deepEqual(actual.episodes, episodes);
    params.set('episodes', encodeURIComponent(JSON.stringify(episodes)));
    assert.deepEqual(playerState(params).episodes, episodes);
});

test('only matching episodes are reused, with tab-local state taking precedence', () => {
    const params = new URLSearchParams({ url: second, index: '-1' });
    const state = playerState(params, { episodes, tile: 2 }, [second]);
    assert.equal(state.tile, 2);
    assert.equal(state.index, 1);
    assert.deepEqual(state.episodes, episodes);
    assert.deepEqual(playerState(params, null, [first]).episodes, [second]);
    params.set('episodes', 'malformed');
    assert.deepEqual(playerState(params, {}, episodes).episodes, episodes);
    params.set('url', 'not a URL');
    assert.deepEqual(playerState(params, { episodes }, episodes).episodes, []);
    params.set('episodes', JSON.stringify([null, first, false]));
    assert.deepEqual(playerState(params).episodes, [first]);
});

test('history replaces the current show, retains other sources and clears finished positions', () => {
    const state = { source: '片源', sourceId: 'demo', title: '片名', id: '111', episodes, index: 0 };
    const prev = rememberEpisode(state, 17, 100, false);
    const next = rememberEpisode({ ...state, index: 1 }, 27, 101, false, prev);
    assert.equal(next.length, 1);
    const req = historyRequest(next[0], origin);
    assert.deepEqual(req.episodes, episodes);
    assert.equal(req.position, 27);
    assert.equal(req.index, 1);
    assert.equal(req.source.id, 'demo');
    const done = rememberEpisode({ ...state, index: 1 }, 101, 101, true, next);
    assert.equal(done[0].playbackPosition, 0);
    assert.equal(done[0].finished, true);
    const other = rememberEpisode({ ...state, sourceId: 'other', episodes: [first] }, 12, 400, false, done);
    assert.equal(other.length, 2);
    assert.equal(rememberEpisode(state, 5, 30, false, Array.from({ length: 60 }, () => ({}))).length, 50);
});

test('legacy history without a separate media URL still opens the selected episode', () => {
    const url = 'player.html?' + new URLSearchParams({ url: second, source: 'A', source_code: 'a', position: 45 });
    const req = historyRequest({ title: 'Legacy', url, episodes, episodeIndex: 0 }, origin);
    assert.equal(req.index, 1);
    assert.equal(req.position, 45);
    assert.equal(req.source.id, 'a');
    assert.deepEqual(historyRequest({ title: 'Legacy', url: first }, origin).episodes, [first]);
});

test('return navigation stays within the site and media links use web URLs', () => {
    for (const value of ['/?s=A%20%26%20B', '/s=Chinese', '/?view=tv', '/index.html?s=x']) {
        assert.equal(safeBack(origin + value, origin), value);
        assert.equal(safeBack(encodeURIComponent(value), origin), value);
    }
    for (const value of ['https://other.example/', '//other.example', '/player?url=bad', '/watch.html', '%2F%']) {
        assert.equal(safeBack(value, origin), '/');
    }
    assert.equal(webUrl('file:///demo.mp4'), '');
    assert.equal(webUrl('https://u:p@example.com/clip'), '');
    assert.equal(webUrl(first), first);
});

test('resume excludes the opening seconds and end credits boundary', () => {
    for (const value of [0, 1, 5, 98, 101, NaN]) assert.equal(canResume(value, 100), false);
    assert.equal(canResume(31.4, 100), true);
    assert.equal(canResume(31.4, Infinity), false);
    assert.equal(displayTime(3762.88), '1:02:42');
    assert.equal(displayTime(NaN), '00:00');
});

test('playlist filtering retains discontinuities and incomplete breaks', () => {
    const start = '#EXTM3U\n#EXT-X-DISCONTINUITY\n';
    const marked = '#EXT-X-CUE-OUT:10\r\n#EXTINF:10,\r\nad.ts\r\n#EXT-X-CUE-IN\r\n';
    const end = '#EXTINF:5,\nfilm.ts\n#EXT-X-ENDLIST';
    assert.equal(filterBreaks(start + marked + end), start + end);
    assert.equal(filterBreaks(start + end), start + end);
    assert.equal(filterBreaks(start + '#EXT-X-CUE-OUT\n' + end), start + '#EXT-X-CUE-OUT\n' + end);
    class Loader {
        load(context, config, callbacks) { callbacks.onSuccess({ data: start + marked + end }, context); }
    }
    const Hls = { DefaultConfig: { loader: Loader } };
    assert.equal(hlsOptions(Hls, false).pLoader, undefined);
    const LoaderWithFilter = hlsOptions(Hls, true).pLoader;
    let result;
    new LoaderWithFilter().load('ctx', {}, { onSuccess: (response, ctx) => { result = [response.data, ctx]; } });
    assert.deepEqual(result, [start + end, 'ctx']);
});

test('deleting one show keeps other progress, clearing all also forgets legacy and orphaned entries', () => {
    const pos1 = 'videoProgress_' + encodeURIComponent(first);
    const pos2 = 'videoProgress_' + encodeURIComponent(second);
    put(pos1, '45');
    put(pos2, '75');
    put('videoProgress_old', '12');
    put('currentEpisodes', JSON.stringify([second]));
    put('currentVideoTitle', 'B');
    put('theme', 'porcelain');
    forgetPlayback({ title: 'A', directVideoUrl: first, episodes: [first] }, origin);
    assert.equal(get(pos1), null);
    assert.equal(get(pos2), '75');
    assert.equal(get('currentVideoTitle'), 'B');
    forgetPlayback();
    for (const key of [pos2, 'videoProgress_old', 'currentEpisodes', 'currentVideoTitle']) {
        assert.equal(get(key), null);
    }
    assert.equal(get('theme'), 'porcelain');
});

test('unavailable browser storage falls back to memory and malformed entries do not crash views', () => {
    assert.equal(put('broken', '{'), false);
    assert.deepEqual(list('broken'), []);
    put('temp', 'x');
    assert.equal(get('temp'), 'x');
    put('temp', null);
    assert.equal(get('temp'), null);
    put('movieList', JSON.stringify([null, 3]));
    assert.equal(toggleFavorite({ title: '同名', year: '2024' }), true);
    assert.equal(toggleFavorite({ title: '同名', year: '2014' }), true);
    assert.equal(favorites().length, 2);
    assert.equal(toggleFavorite({ title: '同名', year: '2024' }), false);
    assert.equal(favorites()[0].year, '2014');
});
