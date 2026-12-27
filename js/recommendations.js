import { proxy } from './api.js';
import { webUrl } from './store.js';

export const defaults = {
    movie: ['热门', '最新', '经典', '豆瓣高分', '冷门佳片', '华语', '欧美', '韩国', '日本', '动作', '喜剧', '爱情', '科幻', '悬疑', '恐怖', '治愈'],
    tv: ['热门', '美剧', '英剧', '韩剧', '日剧', '国产剧', '港剧', '日本动画', '综艺', '纪录片'],
};

const genres = new Set(['动作', '喜剧', '爱情', '科幻', '悬疑', '恐怖']);
const tvTags = { 美剧: '美国', 英剧: '英国', 韩剧: '韩国', 日剧: '日本', 国产剧: '中国大陆', 港剧: '中国香港', 日本动画: '日本,动画' };
const limit = 24;

function queries(type, tag, start) {
    // The display names of these six movie genres differ from the index keys.
    const movie = type === 'movie';
    const primary = new URLSearchParams({
        type, tag: movie && genres.has(tag) ? tag + '片' : tag,
        sort: 'recommend', page_limit: limit, page_start: start,
    });
    const category = movie ? '电影' : ['综艺', '纪录片'].includes(tag) ? tag : '电视剧';
    const sort = tag === '最新' ? 'R' : tag === '豆瓣高分' ? 'S' : 'T';
    const filter = !movie && Object.hasOwn(tvTags, tag) ? tvTags[tag] : tag;
    const tags = ['热门', '最新', '豆瓣高分', category].includes(filter) ? category : category + ',' + filter;
    const alternate = new URLSearchParams({ sort, range: '0,10', tags, start, limit });
    return [
        ['search_subjects?' + primary, 'subjects'],
        ['new_search_subjects?' + alternate, 'data'],
    ];
}

export async function recommendations(type, tag, start, signal, provider) {
    const plans = queries(type, tag, start);
    // Keep paging within the same ordering. Never mix independent rankings mid-list.
    const order = start && provider != null ? [provider] : [0, 1];
    let failure;
    for (const index of order) {
        const [query, field] = plans[index];
        try {
            signal.throwIfAborted();
            const data = await proxy('https://movie.douban.com/j/' + query, signal, 'json', 6000);
            signal.throwIfAborted();
            const items = data?.[field];
            if (!Array.isArray(items)) throw new Error('无效推荐');
            const rows = [];
            const seen = new Set();
            for (const [i, item] of items.entries()) {
                if (typeof item?.title !== 'string' || !item.title.trim()) continue;
                const id = item.id || item.url || item.title.trim();
                if (seen.has(id)) continue;
                seen.add(id);
                rows.push({
                    title: item.title.trim(), rate: Number(item.rate) > 0 ? String(item.rate) : '',
                    url: webUrl(item.url), cover: webUrl(item.cover), type: type === 'tv' ? '剧集' : '电影',
                    next: start + i + 1,
                });
            }
            if (rows.length) return { rows, provider: index };
        } catch (error) {
            if (signal.aborted) throw error;
            failure = error;
        }
    }
    if (failure) throw failure;
    return { rows: [] };
}

// The caller advances only past cards actually displayed, including on resize.
export function fullRows(total, columns) {
    return total < columns ? total : total - total % columns;
}
