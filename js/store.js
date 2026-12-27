// UI preferences are best-effort. Corrupt or unavailable storage must not block startup.
const memory = new Map();

export function get(key, fallback = null) {
    if (memory.has(key)) return memory.get(key) ?? fallback;
    try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

export function put(key, value) {
    const text = value === null ? null : String(value);
    try {
        if (text === null) localStorage.removeItem(key);
        else localStorage.setItem(key, text);
        memory.delete(key);
        return true;
    } catch {
        memory.set(key, text);
        return false;
    }
}

export function readJSON(key, fallback) {
    try { return JSON.parse(get(key)) ?? fallback; } catch { return fallback; }
}

export function list(key, fallback = []) {
    const value = readJSON(key, fallback);
    return Array.isArray(value) ? value : fallback;
}

export function save(key, data) {
    return put(key, JSON.stringify(data));
}

export function webUrl(input) {
    if (typeof input !== 'string' || !/^https?:\/\//i.test(input)) return '';
    try {
        const url = new URL(input);
        return url.username || url.password ? '' : url.href;
    } catch { return ''; }
}

export function safeBack(input, origin = location.origin) {
    if (!input) return '/';
    try {
        // Old watch.html clients passed an additionally encoded returnUrl.
        const raw = /^(?:https?%3A|%2F)/i.test(input) ? decodeURIComponent(input) : input;
        const url = new URL(raw, origin);
        if (url.origin !== origin || !/^\/(?:index\.html|s=[^/]*)?$/.test(url.pathname)) return '/';
        return url.pathname + url.search + url.hash;
    } catch { return '/'; }
}

export function displayTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
    const h = Math.floor(seconds / 3600);
    const mm = String(Math.floor(seconds / 60) % 60).padStart(2, '0');
    const ss = String(Math.floor(seconds % 60)).padStart(2, '0');
    return (h ? h + ':' : '') + mm + ':' + ss;
}

export function viewingHistory() {
    return list('viewingHistory').filter(item => item && typeof item.title === 'string' &&
        (webUrl(item.directVideoUrl) || typeof item.url === 'string')).slice(0, 50);
}

export function favorites() {
    return list('movieList').filter(item => item && typeof item.title === 'string');
}

export function sameMovie(a, b) {
    if (a.title !== b.title) return false;
    if (a.url && b.url && a.url !== b.url) return false;
    return !a.year || !b.year || String(a.year) === String(b.year);
}

export function toggleFavorite(item) {
    const current = favorites();
    const removed = current.filter(f => !sameMovie(f, item));
    const had = removed.length < current.length;
    // Never persist external descriptions or full API responses.
    const { title, cover, tile, rate, url, year, type, hero } = item;
    if (!had) removed.unshift({ title, cover, tile, rate, url, year, type, hero });
    save('movieList', removed);
    return !had;
}

export function playbackUrl({ title, year, source, id, episodes, cover, index = 0, position = 0, tile, hero, returnUrl }) {
    const links = episodes.map(webUrl).filter(Boolean);
    if (!links.length) return null;
    const safeIndex = Number.isInteger(index) && links[index] ? index : 0;
    const query = new URLSearchParams({
        title, url: links[safeIndex], index: safeIndex,
        id: id || '', source: source?.name || '', source_code: source?.id || '',
        returnUrl: safeBack(returnUrl || location.href),
    });
    if (year) query.set('year', year);
    if (position > 0) query.set('position', Math.floor(position));
    // Keep long episode lists out of the URL and isolate simultaneous player tabs.
    const state = { episodes: links, cover, tile, hero };
    try {
        sessionStorage.setItem('playback', JSON.stringify(state));
    } catch {
        // Legacy fallback for browsers without tab storage.
        save('currentEpisodes', links);
    }
    return '/player.html?' + query;
}

export function historyRequest(item, origin = location.origin) {
    let url;
    try { url = new URL(item.url, origin); } catch { url = new URL(origin); }
    const direct = webUrl(item.directVideoUrl) || webUrl(url.searchParams.get('url')) ||
        (url.origin !== origin ? webUrl(item.url) : '');
    const episodes = Array.isArray(item.episodes) ? item.episodes.map(webUrl).filter(Boolean) : [];
    const index = episodes.indexOf(direct);
    return {
        title: item.title, year: item.year || url.searchParams.get('year'), cover: item.cover, tile: item.tile, hero: item.hero,
        id: item.vod_id || url.searchParams.get('id'),
        source: {
            name: item.sourceName || url.searchParams.get('source'),
            id: item.sourceCode || url.searchParams.get('source_code') || item.sourceName,
        },
        episodes: index < 0 && direct ? [direct] : episodes,
        index: index < 0 ? Math.max(0, Number(item.episodeIndex) || 0) : index,
        position: Number(item.playbackPosition ?? url.searchParams.get('position')) || 0,
    };
}

const legacyPlaybackKeys = [
    'currentEpisodes', 'currentVideoTitle', 'currentEpisodeIndex', 'currentSourceCode',
    'currentPlayingId', 'currentPlayingSource', 'lastPlayTime',
];

// Forget associated progress, including orphaned keys left by older releases or expired history rows.
export function forgetPlayback(item, origin) {
    const urls = item && new Set(historyRequest(item, origin).episodes);
    const matches = values => Array.isArray(values) && values.some(value => urls.has(webUrl(value)));
    if (item) {
        for (const url of urls) put('videoProgress_' + encodeURIComponent(url), null);
    } else {
        const keys = new Set(memory.keys());
        try { for (const key of Object.keys(localStorage)) keys.add(key); } catch { /* memory only */ }
        for (const key of keys) if (key.startsWith('videoProgress_')) put(key, null);
    }
    if (!item || matches(list('currentEpisodes')) || get('currentVideoTitle') === item.title) {
        for (const key of legacyPlaybackKeys) put(key, null);
    }
    try {
        if (!item || matches(JSON.parse(sessionStorage.getItem('playback'))?.episodes)) {
            sessionStorage.removeItem('playback');
        }
    } catch { /* unavailable or malformed session storage */ }
}

export function playerState(params, session, stored) {
    let direct = webUrl(params.get('url'));
    let episodes = [];
    const supplied = params.get('episodes');
    if (supplied) {
        // Accept legacy links without decoding percent escapes inside signed media URLs twice.
        try {
            const raw = JSON.parse(supplied.trim().startsWith('[') ? supplied : decodeURIComponent(supplied));
            if (Array.isArray(raw)) episodes = raw.map(webUrl).filter(Boolean);
        } catch { /* Recover from a valid direct URL. */ }
    }
    let index = Number(params.get('index'));
    if (!Number.isSafeInteger(index) || index < 0) index = 0;
    const matches = array => Array.isArray(array) && direct && array.some(v => webUrl(v) === direct);
    const sameTab = matches(session?.episodes);
    if (!episodes.length && direct) {
        const candidate = sameTab ? session.episodes : stored;
        episodes = matches(candidate) ? candidate.map(webUrl).filter(Boolean) : [direct];
    }
    if (direct && !episodes.includes(direct)) episodes = [direct];
    if (direct && episodes[index] !== direct) index = episodes.indexOf(direct);
    if (!episodes[index]) index = 0;
    return {
        episodes, index, title: params.get('title') || '未命名影片', year: params.get('year') || '',
        source: params.get('source') || '', sourceId: params.get('source_code') || params.get('source') || '',
        id: params.get('id') || '', position: Math.max(0, Number(params.get('position')) || 0),
        ...(sameTab ? { cover: session.cover, tile: session.tile, hero: session.hero } : {}),
    };
}
