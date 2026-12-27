import { $, button, el, toast, copyText } from './ui.js';
import { sources, searchPage, runPool, details } from './api.js';
import { cover, saveButton, empty, knownItem } from './cards.js';
import { playbackUrl, webUrl, get, put, sameMovie } from './store.js';

export function detailDialog(search) {
    const modal = $('modal');
    const body = $('modalContent');
    let task;
    modal.addEventListener('close', () => { if (!modal.open) task?.abort(); });

    function open(movie, autoplay = false) {
        task?.abort();
        if (movie.year || movie.url) movie = { ...knownItem(movie), ...movie };
        task = new AbortController();
        const { signal } = task;
        let selection;
        let auto = autoplay;
        let userSelected = false;
        const info = el('div', 'detail-overview');
        const data = el('div', 'detail-copy');
        const labels = el('p', 'muted');
        const synopsis = el('p', 'detail-description');
        const credits = el('p', 'muted');
        const actions = el('div', 'inline');
        const save = el('button', 'btn secondary');
        saveButton(save, movie);
        actions.append(save);
        const extra = webUrl(movie.url);
        if (extra && new URL(extra).hostname === 'movie.douban.com') {
            const link = el('a','text-btn','豆瓣条目 ↗');
            link.href = extra;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            actions.append(link);
        }
        data.append(labels, synopsis, credits, actions);
        function update(movieInfo) {
            labels.textContent = [movie.year || movieInfo.year, movie.duration, movieInfo.area, movie.type || movieInfo.type].filter(Boolean).join(' · ');
            synopsis.textContent = movie.desc || movieInfo.desc || '';
            credits.textContent = [movie.director || movieInfo.director, movieInfo.actors].filter(Boolean).join(' / ');
        }
        update(movie);
        info.append(cover(movie, true), data);
        const panel = el('div', 'detail-sources');
        const state = el('p', 'muted', autoplay ? '正在匹配可播放的片源…' : '正在查找片源…');
        state.setAttribute('role', 'status');
        const searchAll = button('搜索全部结果', 'text-btn push', () => {
            modal.close();
            search(movie.title);
        }, 'search');
        const sourceHead = el('div', 'inline');
        sourceHead.append(el('h3', '', '选择片源'), searchAll);
        const options = el('div', 'source-options');
        const episodes = el('div', 'detail-episodes');
        panel.append(sourceHead, options, state, episodes);
        body.replaceChildren(info, panel);
        $('modalTitle').textContent = movie.title;
        if (!modal.open) modal.showModal();
        modal.scrollTop = 0;

        function play(result, index) {
            if (signal.aborted) return;
            const url = playbackUrl({ ...result, year: result.year || movie.year, index, hero: movie.hero, tile: movie.tile });
            if (url) location.assign(url);
            else toast('未找到有效的播放链接');
        }
        function episodeButtons(result) {
            const { episodes: links } = result;
            let reversed = get('episodesReversed') === 'true';
            const head = el('div', 'inline');
            const grid = el('div', 'episodes');
            const order = button('', 'text-btn', () => {
                reversed = !reversed;
                put('episodesReversed', reversed);
                render();
            });
            order.hidden = links.length <= 1;
            head.append(el('h3', '', links.length === 1 ? '播放' : '选集 · ' + links.length), order,
                button('复制链接', 'text-btn push', () => copyText(links.join('\n')), 'copy'));
            function render() {
                order.textContent = reversed ? '正序排列' : '倒序排列';
                const buttons = links.map((_, i) => links.length === 1 ?
                    button('立即播放', 'btn primary', () => play(result, i), 'play') :
                    button('第 ' + (i + 1) + ' 集', 'btn secondary', () => play(result, i)));
                grid.replaceChildren(...(reversed ? buttons.reverse() : buttons));
            }
            render();
            episodes.replaceChildren(head, grid);
        }

        const available = [];
        let pending = true;
        let trying = false;
        let failures = 0;
        function openSources() {
            modal.close();
            $('openSettings').click();
        }
        function offerSwitch() {
            state.textContent = '当前片源无法播放，请换源后重试。';
            episodes.replaceChildren(button('更换片源', 'btn primary', () => {
                const next = available.find(option => !option.failed);
                if (next) return choose(next, true);
                openSources();
            }, 'refresh'));
        }
        function noMatch() {
            if (pending || trying || selection || userSelected || signal.aborted) return;
            state.textContent = '';
            if (!available.length) {
                const actions = el('div', 'inline');
                actions.append(button('更换片源', 'btn primary', openSources, 'settings'),
                    button('重新查找', 'btn secondary', () => open(movie), 'refresh'));
                episodes.replaceChildren(empty(failures ? '片源暂时不可用' : '没有找到同名影片',
                    '可以更换片源，或搜索其他版本。', 'film', actions));
            } else {
                offerSwitch();
            }
        }

        async function choose(entry, manual = false) {
            if (manual) {
                userSelected = true;
                auto = false;
            }
            selection?.controller.abort();
            const controller = new AbortController();
            const stop = () => controller.abort();
            signal.addEventListener('abort', stop, { once: true });
            selection = { controller, entry };
            trying = true;
            episodes.replaceChildren();
            state.textContent = '正在读取 ' + entry.item.source.name + '…';
            for (const option of available) option.node.setAttribute('aria-pressed', String(option === entry));
            try {
                const result = await details(entry.item, controller.signal);
                if (controller.signal.aborted || !modal.open) return;
                if (!result.episodes.length) throw new Error('没有播放地址');
                entry.failed = false;
                entry.node.textContent = entry.item.source.name;
                state.textContent = '';
                update(result);
                episodeButtons(result);
                if (auto) play(result, 0);
            } catch {
                if (controller.signal.aborted) return;
                entry.failed = true;
                entry.node.textContent = entry.item.source.name + ' · 不可用';
                selection = null;
                const next = available.find(option => !option.failed);
                if (!manual && next) return choose(next);
                if (manual) offerSwitch();
                else state.textContent = '正在尝试其他片源…';
            } finally {
                signal.removeEventListener('abort', stop);
                if (!controller.signal.aborted && (!selection || selection.controller === controller)) {
                    trying = false;
                    noMatch();
                }
            }
        }

        function offer(item) {
            if (signal.aborted || available.some(o => o.item.source.id === item.source.id)) return;
            const entry = { item };
            entry.node = button(item.source.name, 'chip', () => choose(entry, true));
            entry.node.setAttribute('aria-pressed', 'false');
            options.append(entry.node);
            available.push(entry);
            if (!selection && !userSelected) choose(entry);
        }

        const configured = sources();
        if (movie.source && configured.some(source => source.id === movie.source.id && source.url === movie.source.url)) {
            offer(movie);
        }
        if (!configured.length) {
            state.textContent = '请在设置中选择至少一个数据源。';
            episodes.append(button('打开设置', 'btn secondary', openSources, 'settings'));
            return;
        }
        // Exact-title matches only. Never auto-play a recap or a different year's remake.
        runPool(configured.filter(source => source.id !== movie.source?.id), async source => {
            try {
                const { items } = await searchPage(source, movie.title, 1, signal);
                const result = items.find(item => sameMovie(item, movie));
                if (result) offer(result);
            } catch { failures++; }
        }, signal).then(() => {
            pending = false;
            noMatch();
        });
    }
    return open;
}
