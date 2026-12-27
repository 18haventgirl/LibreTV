// The local server and Pages use the same URL and streaming rules.
const split = text => (text || '').split(',').map(item => item.trim().toLowerCase()).filter(Boolean);
const fallbackAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function publicTarget(input, env = {}) {
    let url;
    try { url = new URL(input); } catch { return null; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.localhost') || host.endsWith('.internal')) return null;
    if (/^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(host)) return null;
    if (split(env.BLOCKED_HOSTS).includes(host) || split(env.BLOCKED_IP_PREFIXES).some(v => host.startsWith(v))) return null;
    return url;
}

export function rewriteManifest(text, base) {
    const rewrite = part => {
        const link = new URL(part, base);
        return /^https?:$/.test(link.protocol) ? '/proxy/' + encodeURIComponent(link.href) : part;
    };
    // Keep master playlists and alternate tracks so the player can adapt to bandwidth.
    return text.split(/\r?\n/).map(line => {
        const part = line.trim();
        if (!part) return line;
        if (!part.startsWith('#')) return rewrite(part);
        return line.replace(/\bURI="([^"]+)"/g, (_, uri) => 'URI="' + rewrite(uri) + '"');
    }).join('\n');
}

function userAgent(env) {
    try {
        const list = JSON.parse(env.USER_AGENTS_JSON || '[]');
        if (Array.isArray(list) && list.length) return list[Math.floor(Math.random() * list.length)];
    } catch { /* Invalid overrides use the default. */ }
    return env.USER_AGENT || fallbackAgent;
}

function headersFor(type, env) {
    const headers = new Headers({
        'Content-Type': type, 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'private, no-store',
    });
    if (!env.PASSWORD) headers.set('Access-Control-Allow-Origin', env.CORS_ORIGIN || '*');
    return headers;
}

export async function proxyResponse(request, env = {}, waitUntil = () => {}) {
    const error = (status, message) => new Response(message, { status, headers: headersFor('text/plain;charset=UTF-8', env) });
    if (request.method === 'OPTIONS') {
        const headers = headersFor('text/plain', env);
        headers.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
        headers.set('Access-Control-Allow-Headers', 'Range, Content-Type');
        return new Response(null, { status: 204, headers });
    }
    if (!['GET', 'HEAD'].includes(request.method)) return error(405, '不支持的请求方式');
    const local = new URL(request.url);
    let target;
    try {
        const encoded = local.pathname.slice('/proxy/'.length);
        target = publicTarget(decodeURIComponent(encoded), env);
    } catch { /* rejected below */ }
    if (!target || target.origin === local.origin) return error(400, '无效的目标地址');
    const range = request.headers.get('range');
    const kv = env.LIBRETV_PROXY_KV;
    const key = 'catalog-v2:' + target.href;
    const cacheable = kv && request.method === 'GET' && !range && key.length < 500;
    if (cacheable) {
        try {
            const json = await kv.get(key);
            if (json) return new Response(json, { headers: headersFor('application/json;charset=UTF-8', env) });
        } catch { /* Cache is optional. */ }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Number(env.REQUEST_TIMEOUT) || 8000);
    const abort = () => controller.abort();
    request.signal?.addEventListener('abort', abort, { once: true });
    try {
        const upstream = new Headers({ 'User-Agent': userAgent(env), 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6' });
        if (range) upstream.set('Range', range);
        let response;
        for (let redirects = 0; redirects <= 4; redirects++) {
            const douban = /(^|\.)douban(io)?\.com$/i.test(target.hostname);
            upstream.set('Referer', douban ? 'https://movie.douban.com/' : target.origin + '/');
            response = await fetch(target.href, {
                method: request.method, headers: upstream, redirect: 'manual', signal: controller.signal,
            });
            if (response.status < 300 || response.status >= 400) break;
            const location = response.headers.get('Location');
            await response.body?.cancel();
            target = location && publicTarget(new URL(location, target), env);
            if (!target || target.origin === local.origin) return error(400, '无效的重定向地址');
        }
        if (!response.ok) {
            await response.body?.cancel();
            return error(response.status >= 400 ? response.status : 502, '数据源暂时不可用');
        }
        const mime = response.headers.get('content-type') || '';
        const manifest = /mpegurl/i.test(mime) || /\.m3u8$/i.test(target.pathname);
        const json = !manifest && /json/i.test(mime);
        const binary = /^(image\/(?!svg)|audio\/|video\/|application\/octet-stream)/i.test(mime);
        const type = manifest ? 'application/vnd.apple.mpegurl' : json ? 'application/json;charset=UTF-8' :
            binary ? mime : 'text/plain;charset=UTF-8';
        const headers = headersFor(type, env);
        if (request.method === 'HEAD') return new Response(null, { headers, status: response.status });
        if (manifest) {
            const body = rewriteManifest(await response.text(), target);
            return new Response(body, { headers });
        }
        if (cacheable && json) {
            const body = await response.text();
            const ttl = Math.max(60, Number(env.CACHE_TTL) || 600);
            if (body.length < 1_000_000) waitUntil(kv.put(key, body, { expirationTtl: ttl }).catch(() => {}));
            return new Response(body, { headers });
        }
        if (binary && mime.startsWith('image/')) headers.set('Cache-Control', 'private, max-age=86400');
        // Use an allowlist. Do not forward upstream cookies or the size of a compressed body.
        for (const name of ['Accept-Ranges', 'Content-Range']) {
            if (response.headers.has(name)) headers.set(name, response.headers.get(name));
        }
        return new Response(response.body, { status: response.status, headers });
    } catch {
        return controller.signal.aborted ? error(504, '数据源响应超时') : error(502, '无法连接数据源');
    } finally {
        clearTimeout(timer);
        request.signal?.removeEventListener('abort', abort);
    }
}
