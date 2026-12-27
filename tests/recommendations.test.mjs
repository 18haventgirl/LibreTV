import test from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { features, picks } from '../js/cards.js';
import { defaults, recommendations, fullRows } from '../js/recommendations.js';

const signal = new AbortController().signal;
const dest = path => new URL(decodeURIComponent(path.slice('/proxy/'.length)));
const row = { id: 123, title: '  示例  ', rate: '8.6', cover: 'https://img.example.com/poster.jpg' };

test('all default tags use the correct index names without changing the visible labels', async t => {
    const requests = [];
    t.mock.method(globalThis, 'fetch', async path => {
        requests.push(dest(path));
        return Response.json({ subjects: [row] });
    });
    for (const [type, tags] of Object.entries(defaults)) {
        for (const tag of tags) {
            const result = await recommendations(type, tag, 0, signal);
            const params = requests.at(-1).searchParams;
            const suffix = ['动作', '喜剧', '爱情', '科幻', '悬疑', '恐怖'].includes(tag);
            assert.equal(params.get('type'), type);
            assert.equal(params.get('tag'), suffix ? tag + '片' : tag);
            assert.equal(params.get('page_start'), '0');
            assert.equal(result.rows[0].title, '示例');
            assert.equal(result.provider, 0);
        }
    }
    assert.equal(requests.length, 26);
});

test('an empty or failed index retries the same genre and subsequent pages keep its ordering', async t => {
    const requests = [];
    t.mock.method(globalThis, 'fetch', async path => {
        const url = dest(path);
        requests.push(url);
        if (url.pathname === '/j/search_subjects') return Response.json({ subjects: [null, { title: ' ' }] });
        return Response.json({ data: [row] });
    });
    const first = await recommendations('movie', '动作', 0, signal);
    assert.equal(first.provider, 1);
    assert.equal(first.rows[0].cover, row.cover);
    assert.equal(requests[1].searchParams.get('tags'), '电影,动作');
    await recommendations('movie', '动作', 20, signal, first.provider);
    assert.equal(requests.length, 3);
    assert.equal(requests[2].searchParams.get('start'), '20');
});

test('custom tags are encoded once, network errors are retriable, and abort cancels fallback', async t => {
    const requests = [];
    const mock = t.mock.method(globalThis, 'fetch', async path => {
        requests.push(dest(path));
        return new Response('', { status: 503 });
    });
    await assert.rejects(recommendations('movie', 'A & B', 0, signal), /503/);
    assert.equal(requests[0].searchParams.get('tag'), 'A & B');
    assert.equal(requests[1].searchParams.get('tags'), '电影,A & B');
    const controller = new AbortController();
    mock.mock.mockImplementation(async () => {
        controller.abort();
        return Response.json({ subjects: [] });
    });
    await assert.rejects(recommendations('tv', '热门', 0, controller.signal), { name: 'AbortError' });
    assert.equal(mock.mock.callCount(), 3);
});

test('all responsive widths show complete rows and carry the unseen items across refreshes', async t => {
    for (const cols of [2, 3, 4, 5, 6, 7]) {
        for (let length = 0; length <= 24; length++) {
            const count = fullRows(length, cols);
            assert.ok(count <= length && length - count < cols);
            if (length >= cols) assert.equal(count % cols, 0);
            else assert.equal(count, length);
        }
    }
    assert.equal(fullRows(24, 5), 20);
    assert.equal(fullRows(24, 7), 21);
    const items = Array.from({ length: 24 }, (_, i) => ({ id: i + 1, title: 'Movie ' + i }));
    items.splice(2, 2, items[1], null);
    t.mock.method(globalThis, 'fetch', async () => Response.json({ subjects: items }));
    const result = await recommendations('tv', '热门', 20, signal, 0);
    assert.equal(result.rows.length, 22);
    assert.equal(result.rows[19].next, 42);
    assert.equal(result.rows[20].title, 'Movie 22');
});

test('each of the eight features has a unique local backdrop and the poster sheet stays in order', async () => {
    assert.equal(new Set(features.map(f => f.title)).size, 8);
    assert.equal(new Set(features.map(f => f.hero)).size, 8);
    for (const item of features) {
        assert.ok(item.year && item.duration && item.original && item.desc);
        await access(new URL('../image/cinema/' + item.hero + '.webp', import.meta.url));
    }
    assert.deepEqual(picks.map(item => item.tile), [0, 1, 2, 3, 4, 5, 6, 7]);
});
