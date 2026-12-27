// Shared by the Express server and Cloudflare Pages. No passwords or password hashes in HTML.
const ttl = 90 * 24 * 60 * 60;
const encoder = new TextEncoder();
const cookieName = 'movie_session';
export const expiredHeaders = { 'Cache-Control': 'no-store', 'X-Movie-Session': 'expired' };
const hex = data => Array.from(new Uint8Array(data), byte => byte.toString(16).padStart(2, '0')).join('');

function signingKey(password) {
    return crypto.subtle.importKey('raw', encoder.encode(JSON.stringify(['1258Movie', password])),
        { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

function payload(expiry) {
    return encoder.encode('1258Movie/session/v1/' + expiry);
}

export async function verified(password, cookie = '') {
    if (!password) return true;
    const token = (cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(cookieName + '='));
    if (!token) return false;
    const match = /^(\d{10})\.([a-f0-9]{64})$/.exec(token.slice(cookieName.length + 1));
    if (!match || Number(match[1]) <= Date.now() / 1000) return false;
    const signature = Uint8Array.from(match[2].match(/../g), byte => parseInt(byte, 16));
    return crypto.subtle.verify('HMAC', await signingKey(password), signature, payload(match[1]));
}

export async function issueSession(password, input, secure) {
    if (!password || typeof input !== 'string' || !input || input.length > 512) return null;
    const key = await signingKey(password);
    const login = text => encoder.encode('1258Movie/login/v1/' + text);
    const candidate = await crypto.subtle.sign('HMAC', key, login(input));
    if (!await crypto.subtle.verify('HMAC', key, candidate, login(password))) return null;
    const expiry = String(Math.floor(Date.now() / 1000) + ttl);
    const signature = hex(await crypto.subtle.sign('HMAC', key, payload(expiry)));
    return `${cookieName}=${expiry}.${signature}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ttl}${secure ? '; Secure' : ''}`;
}

export function sessionCookie(password, data, secure) {
    if (data?.action === 'logout') {
        return `${cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
    }
    return issueSession(password, data?.password, secure);
}

export function renderAccess(html, password, authorized) {
    return html.replace('{{PASSWORD}}', !password ? '' : authorized ? 'verified' : 'required');
}
