import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../functions/_middleware.js';
import { verified, issueSession } from '../server/access.js';
import { proxyResponse, publicTarget, rewriteManifest } from '../server/proxy.js';

const origin = 'https://cinema.example.com';
const password = 'local test 🔑';
const endpoint = 'https://api.example.com/items?q=a%26b&k=c%3Dd';
const route = url => '/proxy/' + encodeURIComponent(url);
const proxy = (url = endpoint, options, env) => proxyResponse(new Request(origin + route(url), options), env);
const login = (data, headers) => onRequest({
    request: new Request(origin + '/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...headers },
        body: JSON.stringify(data),
    }),
    env: { PASSWORD: password },
});

test('optional password renders a per-visitor view without exposing the password', async () => {
    const next = () => new Response('mode="{{PASSWORD}}"', { headers: {
        'Content-Type': 'text/html', ETag: 'original', 'Cache-Control': 'public',
    } });
    const request = new Request(origin);
    const open = await onRequest({ request, next, env: {} });
    assert.equal(await open.text(), 'mode=""');
    const env = { PASSWORD: password };
    const locked = await onRequest({ request, next, env });
    assert.equal(await locked.text(), 'mode="required"');
    assert.match(locked.headers.get('cache-control'), /no-store/);
    assert.equal(locked.headers.get('etag'), null);
    const cookie = await issueSession(password, password, true);
    const accepted = await onRequest({ request: new Request(origin, { headers: { Cookie: cookie } }), next, env });
    assert.equal(await accepted.text(), 'mode="verified"');
});

test('Pages accepts same-origin JSON login, supports logout and rejects incorrect input', async () => {
    assert.equal((await login({ password: 'incorrect' })).status, 401);
    assert.equal((await login({ password }, { Origin: 'https://other.example' })).status, 403);
    assert.equal((await login({ password }, { 'Content-Type': 'text/plain' })).status, 400);
    const session = await login({ password });
    assert.equal(session.status, 204);
    const cookie = session.headers.get('Set-Cookie');
    for (const attr of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=7776000']) {
        assert.ok(cookie.includes(attr));
    }
    assert.ok(await verified(password, 'other=1; ' + cookie.split(';')[0]));
    assert.equal(await verified('updated', cookie), false);
    assert.equal(await verified(password, null), false);
    const logout = await login({ action: 'logout' });
    assert.equal(logout.status, 204);
    assert.match(logout.headers.get('Set-Cookie'), /Max-Age=0/);
});

test('expired sessions cannot initiate a proxied request', async t => {
    const env = { PASSWORD: password };
    const cookie = await issueSession(password, password, true);
    const next = t.mock.fn(() => new Response('ok'));
    const request = new Request(origin + route(endpoint), { headers: { Cookie: cookie } });
    const before = await onRequest({ request, env, next });
    assert.equal(await before.text(), 'ok');
    const later = Date.now() + 91 * 86400000;
    t.mock.method(Date, 'now', () => later);
    const expired = await onRequest({ request, env, next });
    assert.equal(expired.status, 401);
    assert.equal(expired.headers.get('X-Movie-Session'), 'expired');
    assert.equal(next.mock.callCount(), 1);
});

test('only public web targets are accepted, including after a redirect', async t => {
    for (const value of ['invalid', 'ftp://example.com/', 'http://localhost/', 'http://127.0.0.1/',
        'http://192.168.1.1/', 'http://[::1]/', 'https://user@example.com/']) {
        assert.equal(publicTarget(value), null);
    }
    assert.equal(publicTarget(endpoint, { BLOCKED_HOSTS: 'api.example.com' }), null);
    assert.equal((await proxy(origin + '/')).status, 400);
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.redirect('http://localhost/'));
    assert.equal((await proxy()).status, 400);
    assert.equal(fetch.mock.callCount(), 1);
});

test('binary proxy preserves ranges and byte values while keeping cookies local', async t => {
    const bytes = new Uint8Array([0, 255, 128, 12]);
    t.mock.method(globalThis, 'fetch', async (input, { headers }) => {
        assert.equal(input, endpoint);
        assert.equal(headers.get('Range'), 'bytes=0-3');
        assert.equal(headers.get('Cookie'), null);
        return new Response(bytes, { status: 206, headers: {
            'Content-Range': 'bytes 0-3/10', 'Content-Type': 'video/mp4', 'Set-Cookie': 'upstream=1',
        } });
    });
    const result = await proxy(endpoint, { headers: { Range: 'bytes=0-3', Cookie: 'local=1' } }, { PASSWORD: password });
    assert.equal(result.status, 206);
    assert.equal(result.headers.get('content-range'), 'bytes 0-3/10');
    assert.equal(result.headers.get('access-control-allow-origin'), null);
    assert.equal(result.headers.get('set-cookie'), null);
    assert.deepEqual(new Uint8Array(await result.arrayBuffer()), bytes);
});

test('HLS playlists resolve relative segments and variant URLs against the final response URL', async t => {
    const url = 'https://video.example.com/path/master.m3u8?tag=x';
    const file = '#EXTM3U\r\n#EXT-X-MEDIA:TYPE=AUDIO,URI="audio/index.m3u8"\r\n../stream.m3u8?key=1%26a\r\n';
    const expected = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI="' + route('https://video.example.com/path/audio/index.m3u8') +
        '"\n' + route('https://video.example.com/stream.m3u8?key=1%26a') + '\n';
    assert.equal(rewriteManifest(file, url), expected);
    t.mock.method(globalThis, 'fetch', async address => address === endpoint ? Response.redirect(url) : new Response(file));
    const result = await proxy();
    assert.match(result.headers.get('Content-Type'), /mpegurl/);
    assert.equal(await result.text(), expected);
});

test('optional JSON cache is reused, transient errors are not cached or mistaken for session expiry', async t => {
    const store = new Map();
    const env = { LIBRETV_PROXY_KV: {
        get: async key => store.get(key),
        put: async (key, data) => store.set(key, data),
    } };
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ list: [] }));
    await proxy(endpoint, {}, env);
    const cached = await proxy(endpoint, {}, env);
    assert.equal(fetch.mock.callCount(), 1);
    assert.deepEqual(await cached.json(), { list: [] });
    fetch.mock.mockImplementation(async () => new Response(null, { status: 401 }));
    const upstream = await proxy(endpoint + '2', {}, env);
    assert.equal(upstream.status, 401);
    assert.equal(upstream.headers.get('X-Movie-Session'), null);
    assert.equal(store.size, 1);
});
