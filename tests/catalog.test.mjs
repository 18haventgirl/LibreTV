import test from 'node:test';
import assert from 'node:assert/strict';
import {
    sources, vodUrl, searchPage, normalizeResults, details, runPool, parseEpisodes, linksInText,
} from '../js/api.js';
import { API_SITES, DEFAULT_SOURCES } from '../js/config.js';

const source = { id: 'test', name: 'Test', url: 'https://api.example.com/vod?k=original' };
const signal = new AbortController().signal;
const first = 'https://media.example.com/show/1.m3u8?t=a%2Bb%26c&lang=zh';
const second = 'https://media.example.com/show/2.m3u8';

test('default sources exist, aliases are deduplicated, invalid settings are ignored', () => {
    assert.equal(sources(DEFAULT_SOURCES).length, DEFAULT_SOURCES.length);
    assert.equal(API_SITES.dyttzy.api, API_SITES.dyttzy1.api);
    const custom = [{ name: 'Example', url: source.url }, null, { ...source, isAdult: true, url: 'https://other.example.com' }];
    const selected = sources(['unknown', 'dyttzy', 'dyttzy1', 'custom_0', 'custom_1', 'custom_2', null], custom);
    assert.deepEqual(selected.map(item => item.id), ['dyttzy', 'custom_0']);
    assert.deepEqual(sources([]), []);
});

test('catalog queries preserve API parameters and quote search text once', () => {
    const query = "电影 & '剧集' + 100%";
    const url = new URL(vodUrl(source.url, { wd: query, pg: 2 }));
    assert.equal(url.searchParams.get('k'), 'original');
    assert.equal(url.searchParams.get('wd'), query);
    assert.equal(url.searchParams.get('pg'), '2');
    assert.equal(url.searchParams.get('ac'), 'videolist');
});

test('invalid rows do not hide valid titles or disable filters', () => {
    const valid = { vod_name: '  A & B  ', vod_id: 111, vod_year: 2014, vod_pic: 'not a URL' };
    const blocked = { ...valid, vod_id: 'bad', type_name: '伦理片' };
    const rows = [null, 42, { ...valid, vod_id: '' }, { ...valid, vod_name: ' ' }, valid, blocked];
    const items = normalizeResults(rows, source);
    assert.equal(items.length, 1);
    assert.deepEqual(items[0], { id: '111', title: 'A & B', year: '2014', cover: '', source, type: '', remarks: '' });
    assert.equal(normalizeResults(rows, source, false).length, 2);
});

test('search reads a single requested page and reports upstream errors', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async url => {
        const dest = new URL(decodeURIComponent(url.slice('/proxy/'.length)));
        assert.equal(dest.searchParams.get('pg'), '2');
        return Response.json({ pagecount: '5', list: [{ vod_id: 1, vod_name: '示例' }] });
    });
    const result = await searchPage(source, '示例', 2, signal);
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(result.hasMore, true);
    assert.equal(result.items[0].title, '示例');
    fetch.mock.mockImplementation(async () => Response.json({}));
    await assert.rejects(searchPage(source, '示例', 1, signal), /格式异常/);
    fetch.mock.mockImplementation(async () => new Response(null, { status: 502 }));
    await assert.rejects(searchPage(source, '示例', 1, signal), /502/);
});

test('worker pool bounds concurrency and stops queued work after cancellation', async () => {
    const stop = new AbortController();
    const tasks = Array.from({ length: 20 }, (_, i) => i);
    const work = [];
    let peak = 0;
    let active = 0;
    await runPool(tasks, async item => {
        work.push(item);
        peak = Math.max(peak, ++active);
        await new Promise(resolve => setImmediate(resolve));
        if (item === 4) stop.abort();
        active--;
    }, stop.signal, 3);
    assert.equal(peak, 3);
    assert.ok(work.length >= 5 && work.length < tasks.length);
    assert.equal(new Set(work).size, work.length);
});

test('episode parsing selects a playable track, keeps signed parameters and ignores bad entries', () => {
    assert.deepEqual(parseEpisodes('链接$无效$$$上$' + first + '#错误$abc#下$' + second), [first, second]);
    assert.deepEqual(parseEpisodes(first + '#' + second), [first, second]);
    assert.deepEqual(parseEpisodes('正片$https://media.example.com/a.mp4'), ['https://media.example.com/a.mp4']);
    assert.deepEqual(parseEpisodes(null), []);
    const encoded = first.replace('&', '&amp;');
    assert.deepEqual(linksInText('"' + encoded + '" "' + encoded + '"'), [first]);
});

test('detail retrieval matches IDs, reads alternate HTML and presents plain text', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ list: [
        { vod_id: 2, vod_play_url: second },
        { vod_id: 1, vod_content: '<p>简介&nbsp;文本</p>', vod_play_url: '正片$' + first },
    ] }));
    const item = { source, id: '1' };
    const actual = await details(item, signal);
    assert.deepEqual(actual.episodes, [first]);
    assert.equal(actual.desc, '简介 文本');
    fetch.mock.mockImplementation(async address => decodeURIComponent(address).includes('/index.php/vod/') ?
        new Response('"' + second + '"') : Response.json({ list: [] }));
    const other = await details({ ...item, source: { ...source, detail: 'https://example.com/' } }, signal);
    assert.deepEqual(other.episodes, [second]);
});
