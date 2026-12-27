import { $, el, button, toast } from './ui.js';
import { get, save, list, webUrl } from './store.js';
import { card, empty } from './cards.js';
import { proxy } from './api.js';

const defaults = {
    movie: ['热门', '最新', '经典', '豆瓣高分', '冷门佳片', '华语', '欧美', '韩国', '日本', '动作', '喜剧', '爱情', '科幻', '悬疑', '恐怖', '治愈'],
    tv: ['热门', '美剧', '英剧', '韩剧', '日剧', '国产剧', '港剧', '日本动画', '综艺', '纪录片'],
};

export function catalog(show) {
    const grid = $('douban-results');
    const status = $('catalogStatus');
    const cache = new Map();
    let type = 'movie';
    let tag = '热门';
    let page = 0;
    let active;
    let lastKey;
    let currentView;

    const key = () => type === 'movie' ? 'userMovieTags' : 'userTvTags';
    const tags = () => {
        const items = list(key()).filter(t => typeof t === 'string' && t.trim());
        return items.length ? [...new Set(items)] : defaults[type];
    };
    function tagButtons() {
        const options = tags();
        if (!options.includes(tag)) tag = options[0];
        $('douban-tags').replaceChildren(...options.map(text => {
            const node = button(text, 'chip', () => {
                if (text === tag) return;
                tag = text;
                page = 0;
                for (const entry of node.parentNode.children) entry.setAttribute('aria-pressed', String(entry === node));
                load();
            });
            node.setAttribute('aria-pressed', String(text === tag));
            return node;
        }));
    }

    function render(rows) {
        grid.replaceChildren(...rows.map(item => card(item, show)));
    }

    async function load(force = false) {
        const id = type + ':' + tag + ':' + page;
        if (id === lastKey && !force) return;
        active?.abort();
        const controller = new AbortController();
        active = controller;
        lastKey = id;
        status.replaceChildren();
        const cached = cache.get(id);
        grid.setAttribute('aria-busy', 'false');
        if (cached && !force && Date.now() - cached.time < 300000) {
            render(cached.rows);
            return;
        }
        grid.setAttribute('aria-busy', 'true');
        grid.replaceChildren(...Array.from({ length: 6 }, () => el('div', 'skeleton')));
        const query = new URLSearchParams({ type, tag, sort: 'recommend', page_limit: 24, page_start: 24 * page });
        try {
            const data = await proxy('https://movie.douban.com/j/search_subjects?' + query, controller.signal);
            if (controller.signal.aborted) return;
            if (!Array.isArray(data?.subjects)) throw new Error('无效推荐');
            const rows = data.subjects.filter(item => item?.title && typeof item.title === 'string').map(item => ({
                title: item.title.trim(), rate: Number(item.rate) > 0 ? String(item.rate) : '',
                url: webUrl(item.url), cover: webUrl(item.cover), type: type === 'tv' ? '剧集' : '电影',
            }));
            if (!rows.length && page) {
                page = 0;
                return load();
            }
            if (!rows.length) {
                grid.replaceChildren(empty('这个分类暂无内容', '试试其他分类，或直接搜索片名。', 'film'));
                return;
            }
            if (cache.size >= 16) cache.delete(cache.keys().next().value);
            cache.set(id, { rows, time: Date.now() });
            render(rows);
        } catch {
            if (controller.signal.aborted) return;
            grid.replaceChildren();
            if (cached) render(cached.rows);
            status.append(el('span', '', cached ? '更新失败，正在显示上次的结果' : '豆瓣推荐暂时不可用'),
                button('重试', 'text-btn', () => load(true), 'refresh'));
        } finally {
            if (!controller.signal.aborted) grid.setAttribute('aria-busy', 'false');
        }
    }

    function display(view) {
        currentView = view;
        const home = view === 'home';
        const visible = ['movie','tv'].includes(view) || (home && get('doubanEnabled') !== 'false');
        $('doubanArea').hidden = !home && !visible;
        $('discover').hidden = !visible;
        $('picks').hidden = !home;
        if (!visible) {
            active?.abort();
            lastKey = null;
            return;
        }
        if (!home && type !== view) {
            type = view;
            tag = tags()[0];
            page = 0;
        }
        $('discoverTitle').textContent = home ? '豆瓣热门' : type === 'movie' ? '电影' : '剧集';
        $('typeSwitch').hidden = !home;
        $('douban-tv-toggle').setAttribute('aria-pressed', String(type === 'tv'));
        $('douban-movie-toggle').setAttribute('aria-pressed', String(type === 'movie'));
        tagButtons();
        load();
    }
    for (const name of ['movie', 'tv']) {
        $('douban-' + name + '-toggle').onclick = () => {
            if (type === name) return;
            type = name;
            tag = tags()[0];
            page = 0;
            display(currentView);
        };
    }
    $('douban-refresh').onclick = () => {
        page = (page + 1) % 10;
        load(true);
    };

    function updateTags(items) {
        save(key(), items);
        const previous = tag;
        tagButtons();
        if (tag !== previous) { page = 0; load(); }
        manage();
    }
    function manage() {
        $('tagTitle').textContent = (type === 'movie' ? '电影' : '剧集') + '分类';
        $('tagList').replaceChildren(...tags().map(text => {
            const node = button(text, 'chip', () => {
                if (tags().length < 2) return toast('请至少保留一个分类');
                updateTags(tags().filter(name => name !== text));
            }, 'close');
            node.setAttribute('aria-label', '删除分类 ' + text);
            return node;
        }));
    }
    $('editTags').onclick = () => { manage(); $('tagManager').showModal(); };
    $('resetTags').onclick = () => updateTags(defaults[type]);
    $('addTagForm').onsubmit = event => {
        event.preventDefault();
        const value = $('newTag').value.trim();
        if (!value || tags().includes(value)) return toast('请输入新的分类名称');
        updateTags([...tags(), value]);
        $('newTag').value = '';
    };
    return display;
}
