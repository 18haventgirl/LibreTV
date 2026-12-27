import { $, button, el, icon, toast } from './ui.js';
import { favorites, toggleFavorite, sameMovie, webUrl } from './store.js';

export const features = [
    {
        title: '星际穿越', original: 'Interstellar', hero: 'interstellar', year: '2014', duration: '2 小时 49 分',
        type: '科幻 / 冒险', rate: '9.4', director: '克里斯托弗·诺兰', url: 'https://movie.douban.com/subject/1889243/',
        desc: '地球逐渐失去生机，前宇航员库珀告别女儿，穿越土星附近的虫洞，在浩瀚宇宙中为人类寻找新的家园。',
    },
    {
        title: '沙丘2', original: 'Dune: Part Two', hero: 'dune', tile: 0, year: '2024', duration: '2 小时 46 分',
        type: '科幻 / 动作', rate: '8.2', director: '丹尼斯·维伦纽瓦', url: 'https://movie.douban.com/subject/35575567/',
        desc: '保罗与契妮并肩走入厄拉科斯的沙海。为了阻止预言中的未来，他必须在挚爱与整个宇宙的命运之间做出选择。',
    },
    {
        title: '千与千寻', original: 'Spirited Away', hero: 'spirited', tile: 2, year: '2001', duration: '2 小时 5 分',
        type: '动画 / 奇幻', rate: '9.4', director: '宫崎骏', url: 'https://movie.douban.com/subject/1291561/',
        desc: '搬家途中，千寻误入一个只在夜晚苏醒的小镇。为了救回父母，她在神灵的汤屋里工作，努力记住自己的名字。',
    },
];

// Local editorial picks are available while loading live recommendations or when offline.
export const picks = [
    features[1],
    { title: '盗梦空间', tile: 1, year: '2010', type: '科幻 / 悬疑', rate: '9.4', url: 'https://movie.douban.com/subject/3541415/' },
    features[2],
    { title: '奥本海默', tile: 3, year: '2023', type: '剧情 / 传记', rate: '8.8', url: 'https://movie.douban.com/subject/35593344/' },
    { title: '爱乐之城', tile: 4, year: '2016', type: '爱情 / 音乐', rate: '8.4', url: 'https://movie.douban.com/subject/25934014/' },
    { title: '绿皮书', tile: 5, year: '2018', type: '剧情 / 喜剧', rate: '8.9', url: 'https://movie.douban.com/subject/27060077/' },
    { title: '银翼杀手2049', tile: 6, year: '2017', type: '科幻 / 剧情', rate: '8.3', url: 'https://movie.douban.com/subject/10512661/' },
    { title: '布达佩斯大饭店', tile: 7, year: '2014', type: '剧情 / 喜剧', rate: '8.9', url: 'https://movie.douban.com/subject/11525673/' },
];

export const knownItem = item => features.find(f => sameMovie(f, item)) || picks.find(p => sameMovie(p, item)) || item;

export function score(item) {
    const label = el('span', 'score');
    label.append(icon('star'), item.rate);
    label.title = '豆瓣评分 ' + item.rate;
    return label;
}

export function cover(item, eager = false) {
    // Only use local art for identified titles, never guess the year of a remake.
    const art = item.year || item.url ? knownItem(item) : item;
    const box = el('span', 'poster');
    const fallback = () => {
        const label = el('span', 'fallback-cover');
        label.setAttribute('aria-hidden', 'true');
        label.append(icon('film'), item.title);
        box.prepend(label);
        return label;
    };
    if (Number.isInteger(art.tile) && art.tile >= 0 && art.tile < 8) {
        const tile = el('span', 'tile');
        tile.style.setProperty('--tile-x', (art.tile % 4) * 100 / 3 + '%');
        tile.style.setProperty('--tile-y', art.tile < 4 ? '0%' : '100%');
        box.append(tile);
    } else {
        const feature = features.find(f => f.hero === art.hero);
        const source = webUrl(item.cover);
        if (!feature && !source) {
            fallback();
        } else {
            const placeholder = fallback();
            const image = el('img');
            image.loading = eager ? 'eager' : 'lazy';
            image.decoding = 'async';
            image.className = 'loading-cover';
            image.onload = () => {
                image.classList.remove('loading-cover');
                placeholder.remove();
            };
            image.alt = '';
            image.referrerPolicy = 'no-referrer';
            let retried = source && /(^|\.)doubanio\.com$/i.test(new URL(source).hostname);
            image.onerror = () => {
                if (!retried && source) {
                    retried = true;
                    image.src = '/proxy/' + encodeURIComponent(source);
                } else {
                    image.remove();
                }
            };
            image.src = feature ? '/image/cinema/' + feature.hero + '.webp' : retried ? '/proxy/' + encodeURIComponent(source) : source;
            box.append(image);
        }
    }
    return box;
}

const saveControls = new WeakMap();

export function saveButton(node, item, compact = false) {
    const update = saved => {
        const onList = saved.some(entry => sameMovie(entry, item));
        const action = onList ? '移出片单' : '加入片单';
        node.title = action;
        node.setAttribute('aria-pressed', String(onList));
        node.setAttribute('aria-label', item.title + '，' + action);
        node.replaceChildren(icon(onList ? 'check' : 'plus'));
        if (!compact) node.append(onList ? '已加入片单' : action);
    };
    saveControls.set(node, update);
    node.dataset.save = item.title;
    update(favorites());
    node.onclick = () => {
        const added = toggleFavorite(item);
        toast(added ? '已加入我的片单' : '已从片单移除');
        refreshSaved();
        window.dispatchEvent(new Event('listchange'));
    };
}

export function refreshSaved() {
    const saved = favorites();
    for (const node of document.querySelectorAll('[data-save]')) saveControls.get(node)?.(saved);
}

export function card(item, onSelect, { meta, badge, save = true, progress } = {}) {
    const article = el('article', 'poster-card');
    const link = button('', 'poster-link', () => onSelect(item));
    const image = cover(item);
    const hover = el('span', 'play-hover');
    hover.append(icon('play'));
    image.append(hover);
    if (item.rate) image.append(score(item));
    if (badge) image.append(el('span', 'badge', badge));
    if (progress > 0 && Number.isFinite(progress)) {
        const meter = el('span', 'meter');
        const line = el('span');
        line.style.width = Math.min(progress * 100, 100) + '%';
        meter.append(line);
        image.append(meter);
    }
    const title = el('span', 'poster-title', item.title);
    link.title = item.title;
    link.append(image, title);
    const sub = meta ?? [item.year, item.type].filter(Boolean).join(' · ');
    if (sub) link.append(el('span', 'poster-meta', sub));
    article.append(link);
    if (save) {
        const add = el('button', 'icon-btn poster-save');
        saveButton(add, item, true);
        article.append(add);
    }
    return article;
}

export function empty(message, detail, glyph, action) {
    const state = el('div', 'empty');
    state.append(icon(glyph), el('h3', '', message));
    if (detail) state.append(el('p', 'muted', detail));
    if (action) state.append(action);
    return state;
}

const observers = new WeakMap();
export function shelf(section, title, items, more) {
    observers.get(section)?.disconnect();
    const head = el('div', 'shelf-header');
    const track = el('div', 'shelf-track');
    const actions = el('div', 'shelf-actions');
    const move = direction => {
        if (track.children.length < 2) return;
        const width = track.children[1].offsetLeft - track.children[0].offsetLeft;
        track.scrollBy({
            left: Math.max(1, Math.floor((track.clientWidth + 20) / width)) * width * direction,
            behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        });
    };
    const prev = button(title + '，上一组', 'round', () => move(-1), 'left', true);
    const next = button(title + '，下一组', 'round', () => move(1), 'right', true);
    const update = () => {
        const overflow = track.scrollWidth > track.clientWidth + 2;
        prev.hidden = next.hidden = !overflow;
        prev.disabled = track.scrollLeft <= 1;
        next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 2;
    };
    if (more) actions.append(more);
    actions.append(prev, next);
    head.append(el('h2', '', title), actions);
    track.append(...items);
    section.replaceChildren(head, track);
    track.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observers.set(section, observer);
    observer.observe(track);
    update();
}

export function buildHero(show, play) {
    let index = 0;
    const pages = features.map((item, i) => button('切换至' + item.title, '', () => render(i), null, true));
    $('heroPages').append(...pages);
    function render(next) {
        index = (next + features.length) % features.length;
        const item = features[index];
        const image = el('img');
        image.alt = '';
        image.fetchPriority = 'high';
        image.src = '/image/cinema/' + item.hero + '.webp';
        if (!$('heroArt').firstChild) $('heroArt').append(image);
        else image.decode().then(() => {
            if (features[index] === item) $('heroArt').replaceChildren(image);
        }).catch(() => {});
        const heading = el('h1', '', item.title);
        const meta = el('div', 'hero-meta');
        meta.append(score(item), ...[item.year, item.duration, item.type].map(value => el('span', '', value)));
        $('heroText').replaceChildren(heading, el('p', 'original-title', item.original), meta, el('p', 'synopsis', item.desc));
        $('heroPlay').onclick = () => play(item);
        $('heroInfo').onclick = () => show(item);
        saveButton($('heroSave'), item);
        pages.forEach((node, i) => node.setAttribute('aria-pressed', String(index === i)));
    }
    $('prevHero').onclick = () => render(index - 1);
    $('nextHero').onclick = () => render(index + 1);
    let start;
    $('hero').addEventListener('touchstart', e => { start = e.touches[0]; }, { passive: true });
    $('hero').addEventListener('touchend', e => {
        if (!start) return;
        const dx = e.changedTouches[0].clientX - start.clientX;
        const dy = e.changedTouches[0].clientY - start.clientY;
        if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.8) render(index + (dx > 0 ? -1 : 1));
        start = null;
    }, { passive: true });
    render(0);
}
