import { $, button, el } from './ui.js';
import { sources, runPool, searchPage } from './api.js';
import { card, empty } from './cards.js';
import { list, save } from './store.js';

const historyKey = 'videoSearchHistory';
const pageSize = 20;

function recent() {
    return list(historyKey).map(item => typeof item === 'string' ? { text: item } : item)
        .filter(item => item && typeof item.text === 'string' &&
            (!item.timestamp || Date.now() - item.timestamp < 60 * 86400000)).slice(0, 5);
}

export function searchForm(run) {
    const input = $('searchInput');
    const area = $('searchArea');
    const choices = $('recentSearches');
    const compact = matchMedia('(max-width: 960px)');
    function update() {
        $('clearSearchInput').hidden = !input.value;
        const entries = recent();
        choices.hidden = !entries.length || !!input.value || document.activeElement !== input;
        if (choices.hidden) return;
        const header = el('div');
        header.append(el('strong', 'muted', '最近搜索'), button('清空', 'text-btn', () => {
            save(historyKey, []);
            choices.hidden = true;
            input.focus();
        }));
        choices.replaceChildren(header);
        entries.forEach(item => {
            const row = el('div');
            row.append(button(item.text, 'query', () => submit(item.text)), button('删除 ' + item.text, 'icon-btn', () => {
                save(historyKey, entries.filter(old => old !== item));
                input.focus();
                update();
            }, 'close', true));
            choices.append(row);
        });
    }
    function close() {
        choices.hidden = true;
        document.body.classList.remove('search-open');
        input.blur();
    }
    function show() {
        if (compact.matches) document.body.classList.add('search-open');
        input.focus();
        input.select();
        update();
    }
    function submit(text) {
        const query = text.trim().slice(0, 100);
        if (!query) return show();
        close();
        run(query);
    }
    $('openSearch').onclick = show;
    $('searchForm').onsubmit = event => {
        event.preventDefault();
        submit(input.value);
    };
    $('clearSearchInput').onclick = () => {
        if (!input.value) return close();
        input.value = '';
        input.focus();
        update();
    };
    input.addEventListener('focus', update);
    input.addEventListener('input', update);
    area.addEventListener('focusout', event => {
        if (event.relatedTarget && !area.contains(event.relatedTarget)) close();
    });
    document.addEventListener('pointerdown', event => { if (!area.contains(event.target)) close(); });
    document.addEventListener('keydown', event => {
        if (event.isComposing || document.querySelector('dialog[open]')) return;
        if (event.key === 'Escape') close();
        if (event.key !== '/' || event.ctrlKey || event.altKey || event.metaKey ||
            event.target.matches('input,textarea,[contenteditable]')) return;
        event.preventDefault();
        show();
    });
    compact.addEventListener('change', close);
    return query => {
        input.value = query || '';
        close();
        update();
    };
}

export function searchResults(show) {
    let controller;
    const container = $('results');
    const filters = $('sourceFilters');
    const count = $('searchResultsCount');
    const pages = $('pagination');
    function start(query, record) {
        controller?.abort();
        if (!query) return;
        controller = new AbortController();
        const { signal } = controller;
        $('searchTitle').textContent = '“' + query + '” 的搜索结果';
        if (record) save(historyKey, [{ text: query, timestamp: Date.now() }, ...recent().filter(item => item.text !== query)].slice(0, 5));
        const tasks = sources().map(source => ({ source, page: 1 }));
        const found = [];
        const seen = new Set();
        let nextTasks = [];
        let selected = '';
        let page = 1;
        let completed = 0;
        let failed = 0;
        let pending = true;
        let frame = 0;
        let visible = [];
        let filterCount = 0;
        filters.replaceChildren();

        function render() {
            frame = 0;
            if (signal.aborted) return;
            const items = selected ? found.filter(item => item.source.id === selected) : found;
            const total = Math.max(1, Math.ceil(items.length / pageSize));
            if (page > total) page = total;
            const suffix = pending ? ' · 搜索中' : failed ? ' · ' + failed + ' 个请求失败' : '';
            count.textContent = items.length + ' 个结果' + suffix;
            const bySource = new Map(found.map(item => [item.source.id, item.source.name]));
            if (bySource.size > 1 && filterCount !== bySource.size) {
                const choices = [['', '全部来源'], ...bySource];
                for (const [id, title] of choices.slice(filters.childElementCount)) {
                    const chip = button(title, 'chip', () => {
                        selected = id;
                        page = 1;
                        render();
                    });
                    chip.dataset.source = id;
                    filters.append(chip);
                }
                filterCount = bySource.size;
            }
            for (const chip of filters.children) {
                chip.setAttribute('aria-pressed', String(chip.dataset.source === selected));
            }
            pages.replaceChildren();
            container.setAttribute('aria-busy', String(pending));
            if (!items.length) {
                if (pending) {
                    container.replaceChildren(...Array.from({ length: 6 }, () => el('div', 'skeleton')));
                    return;
                }
                const unavailable = completed === 0 && failed > 0;
                const title = !tasks.length ? '尚未选择数据源' : unavailable ? '所选数据源暂时不可用' : '没有找到匹配的影片';
                const hint = !tasks.length ? '请先在设置中选择数据源。' : unavailable ? '请稍后重试，或在设置中更换数据源。' : '试试更短的片名，或更换数据源。';
                const state = empty(title, hint, 'search', button('设置数据源', 'btn secondary', () => $('openSettings').click(), 'settings'));
                if (unavailable) state.append(button('重新搜索', 'text-btn', () => start(query, false), 'refresh'));
                container.replaceChildren(state);
            } else {
                const batch = items.slice((page - 1) * pageSize, page * pageSize);
                // Late sources append results without recreating visible cards or losing keyboard focus.
                if (!visible.length || !visible.every((item, i) => item === batch[i])) {
                    container.replaceChildren();
                    visible = [];
                }
                for (const item of batch.slice(visible.length)) {
                    container.append(card(item, show, {
                        meta: [item.source.name, item.year, item.type].filter(Boolean).join(' · '),
                        badge: item.remarks,
                    }));
                }
                visible = batch;
            }
            if (total > 1) {
                const change = delta => {
                    page += delta;
                    render();
                    window.scrollTo(0, 0);
                };
                const prev = button('上一页', 'btn secondary', () => change(-1));
                const next = button('下一页', 'btn secondary', () => change(1));
                prev.disabled = page === 1;
                next.disabled = page >= total;
                pages.append(prev, el('span', 'muted', page + ' / ' + total), next);
            }
            if (!pending && nextTasks.some(t => !selected || t.source.id === selected) && page === total) {
                pages.append(button('加载更多', 'btn secondary', () => {
                    const batch = nextTasks.filter(t => !selected || t.source.id === selected);
                    nextTasks = nextTasks.filter(t => !batch.includes(t));
                    batchSearch(batch);
                }, 'plus'));
            }
        }
        async function batchSearch(batch) {
            pending = true;
            render();
            await runPool(batch, async ({ source, page }) => {
                try {
                    const result = await searchPage(source, query, page, signal);
                    if (signal.aborted) return;
                    completed++;
                    for (const item of result.items) {
                        const key = item.source.id + '/' + item.id;
                        if (!seen.has(key)) {
                            seen.add(key);
                            found.push(item);
                        }
                    }
                    if (result.hasMore) nextTasks.push({ source, page: page + 1 });
                    if (!frame) frame = requestAnimationFrame(render);
                } catch { failed++; }
            }, signal);
            if (signal.aborted) return;
            if (frame) cancelAnimationFrame(frame);
            pending = false;
            render();
        }
        batchSearch(tasks);
    }
    return start;
}
