import express from 'express';
import dotenv from 'dotenv';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { verified, sessionCookie, renderAccess, expiredHeaders } from './server/access.js';
import { proxyResponse } from './server/proxy.js';

dotenv.config();

const root = fileURLToPath(new URL('.', import.meta.url));
const app = express();
const password = process.env.PASSWORD || '';
const port = Number(process.env.PORT) || 8080;
const authorized = req => verified(password, req.get('Cookie'));
app.disable('x-powered-by');
app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'same-origin');
    next();
});

app.post('/auth', express.json({ limit: '4kb' }), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.get('Origin');
    if (origin && !['http://', 'https://'].some(scheme => scheme + req.get('Host') === origin)) return res.sendStatus(403);
    if (!req.is('application/json')) return res.sendStatus(400);
    const cookie = await sessionCookie(password, req.body, req.secure || origin?.startsWith('https:'));
    if (!cookie) return res.sendStatus(401);
    res.set('Set-Cookie', cookie).status(204).end();
});

app.get(['/', '/index.html', /^\/s=.*/, '/player', '/player.html'], async (req, res) => {
    const page = req.path.startsWith('/player') ? 'player.html' : 'index.html';
    const html = await readFile(new URL(page, import.meta.url), 'utf8');
    res.set('Cache-Control', 'private, no-store').send(renderAccess(html, password, await authorized(req)));
});

app.all(/^\/proxy\//, async (req, res) => {
    if (!await authorized(req)) return res.status(401).set(expiredHeaders).end();
    // req.originalUrl still contains the encoded path. Decode once inside proxyResponse.
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    const request = new Request('http://' + req.get('Host') + req.originalUrl, {
        method: req.method, headers: req.get('Range') ? { Range: req.get('Range') } : {},
        signal: controller.signal,
    });
    const response = await proxyResponse(request, process.env);
    res.status(response.status).set(Object.fromEntries(response.headers));
    if (!response.body) return res.end();
    try { await pipeline(Readable.fromWeb(response.body), res); }
    catch (error) { if (!controller.signal.aborted) throw error; }
});

for (const dir of ['css', 'image', 'fonts', 'libs', 'js']) {
    app.use('/' + dir, express.static(root + dir, {
        maxAge: dir === 'css' || dir === 'js' ? 0 : process.env.CACHE_MAX_AGE || '1d',
        index: false, redirect: false,
    }));
}
for (const page of ['watch', 'privacy', 'about']) {
    app.get(['/' + page, '/' + page + '.html'], (_, res) => res.sendFile(page + '.html', { root }));
}
app.get(['/manifest.json', '/service-worker.js', '/robots.txt', '/VERSION.txt'], (req, res) => {
    res.sendFile(req.path.slice(1), { root });
});

app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (process.env.DEBUG === 'true') console.error(err.message);
    res.status(err.status || 500).send('无法处理该请求');
});
app.use((_, res) => res.status(404).send('页面未找到'));

app.listen(port, process.env.HOST || '0.0.0.0', () => {
    console.log(`1258Movie · http://localhost:${port} · ${password ? '已启用密码验证' : '未设置访问密码'}`);
});
