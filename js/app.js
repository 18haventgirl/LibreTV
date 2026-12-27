import { $, button, el, icon, toast } from './ui.js';
import { ready } from './password.js';
import { displayTime, favorites, viewingHistory, historyRequest, playbackUrl, save, forgetPlayback } from './store.js';
import { buildHero, card, shelf, cover, picks, empty, knownItem, refreshSaved } from './cards.js';
import { catalog } from './douban.js';
import { detailDialog } from './details.js';
import { searchForm, searchResults } from './search.js';
import { settings } from './settings.js';

const titles = { home: '北新楼 1258 私人影院', movie: '电影', tv: '剧集', list: '我的片单' };

function route() {
    const params = new URLSearchParams(location.search);
    let query = params.get('s') || '';
    if (location.pathname.startsWith('/s=')) {
        try { query = decodeURIComponent(location.pathname.slice(3)); }
        catch { query = location.pathname.slice(3); }
    }
    query = query.trim().slice(0, 100);
    const page = params.get('view');
    return { view: query ? 'search' : Object.hasOwn(titles, page) ? page : 'home', query };
}

function start() {
    const show = detailDialog(search);
    const updateCatalog = catalog(show);
    const input = searchForm(search);
    const results = searchResults(show);
    const header = $('topbar');
    const navigate = (href, state = {}) => {
        if (location.pathname + location.search !== href) history.pushState(state, '', href);
        render(true);
    };
    function search(query) {
        const href = '/?s=' + encodeURIComponent(query);
        if (document.body.dataset.view === 'search') {
            // Keep a single search entry so 返回 goes back to the catalog even after editing a query.
            history.replaceState(history.state, '', href);
            render(true);
        } else {
            navigate(href, { from: location.pathname + location.search });
        }
    }
    function resume(item) {
        const request = historyRequest(item);
        const url = playbackUrl(request);
        if (url) location.assign(url);
        else {
            $('historyPanel').close();
            toast('旧播放地址不可用，已重新搜索');
            search(item.title);
        }
    }
    function updateList() {
        const items = favorites();
        $('listCount').textContent = items.length + ' 部';
        const nodes = items.map(item => card(knownItem(item), show));
        if (!nodes.length) nodes.push(empty('片单还是空的', '点影片上的“＋”就能把它加入片单。', 'bookmark',
            button('去选片', 'btn primary', () => navigate('/'))));
        $('savedItems').replaceChildren(...nodes);
    }

    function progress(item) {
        const episode = item.episodes?.length > 1 ? '第 ' + (Number(item.episodeIndex || 0) + 1) + ' 集 · ' : '';
        return episode + displayTime(item.playbackPosition) + (item.duration ? ' / ' + displayTime(item.duration) : '');
    }
    function updateHistory() {
        const items = viewingHistory();
        const remaining = items.filter(item => !item.finished && item.playbackPosition > 0 &&
            (!item.duration || item.playbackPosition < item.duration * .98)).slice(0, 12);
        const track = $('resume');
        track.hidden = !remaining.length || document.body.dataset.view !== 'home';
        if (!track.hidden) shelf(track, '继续观看', remaining.map(item => card(item, resume, {
            meta: progress(item), save: false, progress: item.playbackPosition / item.duration,
        })), button('全部历史', 'text-btn', showHistory, 'history'));
        if (!$('historyPanel').open) return;
        $('clearHistory').hidden = !items.length;
        const nodes = items.map((item, index) => {
            const row = el('div', 'history-item');
            const open = button('', 'history-open', () => resume(item));
            const text = el('span', 'history-info');
            const date = new Date(item.timestamp);
            const stamp = Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('zh-CN');
            text.append(el('strong', '', item.title), el('span', 'muted', progress(item)),
                el('span', 'muted', [item.sourceName, stamp].filter(Boolean).join(' · ')));
            open.append(cover(item), text);
            const remove = button('删除 ' + item.title, 'icon-btn', () => {
                save('viewingHistory', items.filter((_, i) => i !== index));
                forgetPlayback(item);
                updateHistory();
            }, 'trash', true);
            row.append(open, remove);
            return row;
        });
        if (!nodes.length) nodes.push(empty('暂无观看记录', '开始播放后，观看进度会保存在本机。', 'history'));
        $('historyList').replaceChildren(...nodes);
    }

    function showHistory() {
        $('historyPanel').showModal();
        updateHistory();
    }
    function render(record = false) {
        const { view, query } = route();
        const home = view === 'home';
        document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
        document.body.dataset.view = view;
        for (const link of document.querySelectorAll('.primary-nav a')) {
            if (link.dataset.view === view) link.setAttribute('aria-current', 'page');
            else link.removeAttribute('aria-current');
        }
        $('hero').hidden = !home;
        $('resultsArea').hidden = view !== 'search';
        $('myList').hidden = view !== 'list';
        input(query);
        results(query, record || !history.state);
        updateCatalog(view);
        updateHistory();
        if (view === 'list') updateList();
        document.title = (query || titles[view]) + ' · 1258Movie';
        window.scrollTo(0, 0);
    }

    header.addEventListener('click', event => {
        const link = event.target.closest('a');
        if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        navigate(link.getAttribute('href'));
    });
    $('exitSearch').onclick = () => {
        if (history.state?.from && history.length > 1) history.back();
        else navigate('/');
    };
    $('openHistory').onclick = showHistory;
    $('clearHistory').onclick = () => {
        if (!confirm('确定清空本机的观看历史和播放进度吗？')) return;
        forgetPlayback();
        save('viewingHistory', []);
        updateHistory();
    };
    buildHero(show, item => show(item, true));
    const more = button('全部电影', 'text-btn', () => navigate('/?view=movie'));
    more.append(icon('right'));
    shelf($('picks'), '口碑佳片', picks.map(item => card(item, show)), more);
    settings(() => {
        const { view, query } = route();
        updateCatalog(view);
        if (query) results(query, false);
    });
    window.addEventListener('popstate', () => render());
    const onScroll = () => document.body.classList.toggle('scrolled', window.scrollY > 24);
    window.addEventListener('scroll', onScroll, { passive: true });
    const sync = () => {
        updateHistory();
        refreshSaved();
        if (document.body.dataset.view === 'list') updateList();
    };
    window.addEventListener('listchange', () => {
        if (document.body.dataset.view === 'list') updateList();
    });
    window.addEventListener('storage', event => {
        if (!event.key || ['viewingHistory', 'movieList'].includes(event.key)) sync();
    });
    window.addEventListener('pageshow', event => { if (event.persisted) sync(); });
    onScroll();
    render();
    if (location.hash === '#sources') {
        history.replaceState(history.state, '', location.pathname + location.search);
        $('openSettings').click();
    }
}

ready().then(start);
