import { API_SITES, DEFAULT_SOURCES } from './config.js';
import { get, list, webUrl } from './store.js';

export function customSources() {
    return list('customAPIs').map(item => item && typeof item.name === 'string' && webUrl(item.url) ? item : null);
}

export function sources(choices = list('selectedAPIs', DEFAULT_SOURCES), custom = customSources()) {
    const active = [];
    const known = new Set();
    for (const id of choices) {
        if (typeof id !== 'string') continue;
        const isCustom = /^custom_\d+$/.test(id);
        const config = isCustom ? custom[Number(id.slice(7))] : Object.hasOwn(API_SITES, id) && API_SITES[id];
        if (!config || ((config.isAdult || config.adult) && get('yellowFilterEnabled') !== 'false')) continue;
        const url = webUrl(config.url || config.api);
        const key = url.replace(/\/$/, '');
        if (!url || known.has(key)) continue;
        known.add(key);
        active.push({ id, name: config.name, url, detail: webUrl(config.detail) });
    }
    return active;
}

export async function proxy(url, signal, format = 'json', timeout = 8000) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, timeout);
    try {
        const response = await fetch('/proxy/' + encodeURIComponent(url), { signal: controller.signal });
        if (response.status === 401 && response.headers.get('X-Movie-Session') === 'expired' && typeof window !== 'undefined') {
            window.dispatchEvent(new Event('sessionexpired'));
        }
        if (!response.ok) throw new Error('服务暂不可用 (' + response.status + ')');
        // Await the body as well so a slow response cannot leave the UI pending forever.
        return await (format === 'text' ? response.text() : response.json());
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
    }
}

export function vodUrl(base, params) {
    const url = new URL(base);
    url.searchParams.set('ac', 'videolist');
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url.href;
}

export function normalizeResults(items, source, filter = true) {
    const blocked = /伦理片|福利|里番动漫|门事件|萝莉少女|制服诱惑|国产传媒|cosplay|黑丝诱惑|无码|有码|SWAG|网红主播|色情片|成人视频/i;
    const results = [];
    for (const row of items) {
        if (!row || typeof row.vod_name !== 'string' || !row.vod_name.trim() ||
            !/^[\w-]+$/.test(String(row.vod_id ?? ''))) continue;
        if (filter && blocked.test(String(row.type_name || ''))) continue;
        results.push({
            id: String(row.vod_id), title: row.vod_name.trim(), source,
            type: String(row.type_name || ''), year: String(row.vod_year || ''),
            cover: webUrl(row.vod_pic), remarks: String(row.vod_remarks || ''),
        });
    }
    return results;
}

export async function searchPage(source, query, page, signal) {
    const data = await proxy(vodUrl(source.url, { wd: query, pg: page }), signal);
    if (!Array.isArray(data?.list)) throw new Error('数据源返回格式异常');
    const pageCount = Math.max(1, Math.min(50, Number.parseInt(data.pagecount, 10) || 1));
    return {
        items: normalizeResults(data.list, source, get('yellowFilterEnabled') !== 'false'),
        hasMore: page < pageCount && data.list.length > 0,
    };
}

// Bound parallelism even when all sources are selected. Page 2+ is only fetched on demand.
export async function runPool(tasks, worker, signal, concurrency = 5) {
    let cursor = 0;
    async function consume() {
        while (cursor < tasks.length && !signal.aborted) await worker(tasks[cursor++]);
    }
    await Promise.all(Array.from({ length: Math.min(tasks.length, concurrency) }, consume));
}

export function parseEpisodes(value) {
    if (typeof value !== 'string') return [];
    const tracks = value.split('$$$').map(track => track.split('#').map(episode => {
        const raw = episode.trim();
        const url = /^https?:/i.test(raw) ? raw : raw.slice(raw.indexOf('$') + 1);
        return webUrl(url.trim());
    }).filter(Boolean));
    // Some providers put a web player first, followed by a playable HLS or MP4 track.
    return tracks.find(track => track.some(url => /\.(?:m3u8|mp4|webm)(?:$|[?#])/i.test(url))) ||
        tracks.find(track => track.length) || [];
}

export function linksInText(text) {
    const links = String(text || '').match(/https?:\/\/[^\s"'<>#$]+?\.m3u8(?:\?[^\s"'<>#$]*)?/gi) || [];
    return [...new Set(links.map(s => webUrl(s.replace(/&amp;/g, '&'))).filter(Boolean))];
}

const plain = value => String(value || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

export async function details(item, signal) {
    const { id, source } = item;
    if (!/^[\w-]+$/.test(id)) throw new Error('影片编号无效');
    let row;
    try {
        const data = await proxy(vodUrl(source.url, { ids: id }), signal);
        const records = Array.isArray(data?.list) ? data.list : [];
        row = records.find(entry => String(entry?.vod_id) === id);
        // Some APIs omit the ID on a single-item detail response.
        if (!row && records.length === 1 && records[0]?.vod_id == null && records[0]?.vod_name === item.title) {
            row = records[0];
        }
        if (!row) throw new Error('未获取到影片信息');
    } catch (error) {
        if (signal?.aborted || !source.detail) throw error;
    }
    let episodes = parseEpisodes(row?.vod_play_url);
    if (!episodes.length) episodes = linksInText(row?.vod_content);
    if (!episodes.length && source.detail) {
        const path = source.detail.replace(/\/$/, '') + '/index.php/vod/detail/id/' + id + '.html';
        const html = await proxy(path, signal, 'text');
        episodes = linksInText(html);
    }
    return {
        ...item, episodes, desc: plain(row?.vod_content),
        director: plain(row?.vod_director), actors: plain(row?.vod_actor),
        area: plain(row?.vod_area), cover: item.cover || webUrl(row?.vod_pic),
    };
}
