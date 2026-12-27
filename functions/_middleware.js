import { verified, sessionCookie, renderAccess, expiredHeaders } from '../server/access.js';

export async function onRequest({ request, env, next }) {
    const url = new URL(request.url);
    const password = env.PASSWORD || '';
    if (url.pathname === '/auth') {
        const headers = new Headers({ 'Cache-Control': 'no-store' });
        if (request.method !== 'POST') return new Response(null, { status: 405, headers });
        const origin = request.headers.get('Origin');
        if (origin && origin !== url.origin) return new Response(null, { status: 403, headers });
        const type = request.headers.get('Content-Type') || '';
        const size = Number(request.headers.get('Content-Length'));
        if (!type.startsWith('application/json') || size > 4096) return new Response(null, { status: 400, headers });
        const data = await request.json().catch(() => null);
        const cookie = await sessionCookie(password, data, url.protocol === 'https:');
        if (!cookie) return new Response(null, { status: 401, headers });
        headers.set('Set-Cookie', cookie);
        return new Response(null, { status: 204, headers });
    }

    if (url.pathname.startsWith('/proxy/')) {
        if (!await verified(password, request.headers.get('Cookie'))) {
            return new Response(null, { status: 401, headers: expiredHeaders });
        }
        // Never inject site login state into HTML returned by an external provider.
        return next();
    }
    const response = await next();
    if (!response.headers.get('Content-Type')?.includes('text/html') || !response.ok || request.method === 'HEAD') {
        return response;
    }
    const authorized = await verified(password, request.headers.get('Cookie'));
    const html = renderAccess(await response.text(), password, authorized);
    const headers = new Headers(response.headers);
    for (const name of ['Content-Length', 'Content-Encoding', 'ETag', 'Last-Modified']) headers.delete(name);
    headers.set('Cache-Control', 'private, no-store');
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(html, { headers, status: response.status });
}
