import { $, el, button, toast } from './ui.js';
import { get, save, list } from './store.js';
import { card, empty } from './cards.js';
import { defaults, recommendations, fullRows } from './recommendations.js';

export function catalog(show) {
    const grid = $('douban-results');
    const status = $('catalogStatus');
    const refresh = $('douban-refresh');
    const cache = new Map();
    let type = 'movie';
    let tag = '热门';
    let active;
    let batch;
    let currentView;

    const strip = $('douban-tags');
    const prev = $('prevTags');
    const next = $('nextTags');
    const motion = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
    function updateArrows() {
        prev.disabled = strip.scrollLeft <= 1;
        next.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
    }
    function sizeTags() {
        // The parent width is stable whether or not the two outer buttons are shown.
        prev.hidden = next.hidden = strip.scrollWidth <= strip.parentElement.clientWidth + 1;
        updateArrows();
    }
    const moveTags = direction => strip.scrollBy({ left: direction * strip.clientWidth * .8, behavior: motion() });
    prev.onclick = () => moveTags(-1);
    next.onclick = () => moveTags(1);
    strip.addEventListener('scroll', updateArrows, { passive: true });
    window.addEventListener('resize', sizeTags, { passive: true });

    const tagKey = () => type === 'movie' ? 'userMovieTags' : 'userTvTags';
    const tags = () => {
        const items = list(tagKey()).filter(t => typeof t === 'string' && t.trim());
        return items.length ? [...new Set(items)] : defaults[type];
    };
    function tagButtons() {
        const options = tags();
        if (!options.includes(tag)) tag = options[0];
        strip.replaceChildren(...options.map(text => {
            const node = button(text, 'chip', () => {
                if (text === tag) return;
                tag = text;
                if (node.offsetLeft < strip.scrollLeft || node.offsetLeft + node.offsetWidth > strip.scrollLeft + strip.clientWidth) {
                    strip.scrollTo({ left: node.offsetLeft - (strip.clientWidth - node.offsetWidth) / 2, behavior: motion() });
                }
                for (const entry of node.parentNode.children) entry.setAttribute('aria-pressed', String(entry === node));
                load();
            });
            node.setAttribute('aria-pressed', String(text === tag));
            return node;
        }));
        sizeTags();
        const selected = strip.querySelector('[aria-pressed="true"]');
        if (selected) strip.scrollLeft = selected.offsetLeft - (strip.clientWidth - selected.offsetWidth) / 2;
        updateArrows();
    }

    const columns = () => parseInt(getComputedStyle(grid).getPropertyValue('--cols'), 10) || 6;
    function layout() {
        const cols = columns();
        if (!batch) {
            if (grid.getAttribute('aria-busy') === 'true' && grid.childElementCount !== cols) {
                grid.replaceChildren(...Array.from({ length: cols }, () => el('div', 'skeleton')));
            }
            return;
        }
        const count = fullRows(batch.rows.length, cols);
        grid.style.setProperty('--row-cols', Math.min(cols, count));
        grid.classList.toggle('short-row', count < cols);
        // Preserve existing cards, focus and already decoded posters on rotation.
        while (grid.childElementCount > count) grid.lastElementChild.remove();
        for (let i = grid.childElementCount; i < count; i++) grid.append(card(batch.rows[i], show));
        batch.next = batch.rows[count - 1].next;
    }
    // Column breakpoints depend only on the viewport. Observing the grid itself
    // can trigger a resize loop in WebKit when a partial row is added or removed.
    window.addEventListener('resize', layout, { passive: true });

    function render(result, key) {
        batch = { ...result, key };
        grid.replaceChildren();
        layout();
    }

    async function load(start = 0, force = false) {
        const key = type + ':' + tag;
        if (!force && (active?.key === key || batch?.key === key)) return;
        active?.controller.abort();
        const controller = new AbortController();
        active = { key, controller };
        const cached = cache.get(key);
        status.replaceChildren();
        refresh.disabled = true;
        grid.setAttribute('aria-busy', 'true');
        if (batch?.key !== key) {
            batch = null;
            grid.style.removeProperty('--row-cols');
            grid.classList.remove('short-row');
            grid.replaceChildren();
        }
        try {
            if (cached && !force && Date.now() - cached.time < 300000) return render(cached, key);
            layout();
            const result = await recommendations(type, tag, start, controller.signal, batch?.provider);
            if (controller.signal.aborted) return;
            if (start && batch.next !== start) return load(batch.next, true);
            if (!result.rows.length && start) return load(0, true);
            if (!result.rows.length) {
                if (batch) throw new Error('推荐暂时为空');
                grid.replaceChildren(empty('这个分类暂无内容', '试试其他分类，或直接搜索片名。', 'film',
                    button('重新加载', 'btn secondary', () => load(0, true), 'refresh')));
                return;
            }
            if (!start) {
                if (cache.size >= 16) cache.delete(cache.keys().next().value);
                cache.set(key, { ...result, time: Date.now() });
            }
            render(result, key);
        } catch {
            if (controller.signal.aborted) return;
            if (!batch && cached) render(cached, key);
            if (!batch) grid.replaceChildren();
            status.append(el('span', '', batch ? '更新失败，正在显示上次的结果' : '豆瓣推荐暂时不可用'),
                button('重试', 'text-btn', () => load(start ? batch.next : 0, true), 'refresh'));
        } finally {
            if (!controller.signal.aborted) {
                active = null;
                refresh.disabled = false;
                grid.setAttribute('aria-busy', 'false');
            }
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
            active?.controller.abort();
            active = null;
            batch = null;
            grid.setAttribute('aria-busy', 'false');
            return;
        }
        if (!home && type !== view) {
            type = view;
            tag = tags()[0];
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
            display(currentView);
        };
    }
    refresh.onclick = () => load(batch?.next || 0, true);

    function updateTags(items) {
        save(tagKey(), items);
        const previous = tag;
        tagButtons();
        if (tag !== previous) load();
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
