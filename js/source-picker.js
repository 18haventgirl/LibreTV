import { $, button, el, icon } from './ui.js';
import { sources, searchPage, details, runPool } from './api.js';
import { playbackUrl, sameMovie } from './store.js';

export function otherSources(state, configured = sources()) {
    const current = sources([state.sourceId])[0];
    return configured.filter(source => source.id !== state.sourceId && source.name !== state.source &&
        (!current || source.url.replace(/\/$/, '') !== current.url.replace(/\/$/, '')));
}

// Search on demand. Only offer a different address for the same title and episode.
export async function findAlternative(state, source, signal) {
    const { items } = await searchPage(source, state.title, 1, signal);
    signal.throwIfAborted();
    const matches = items.filter(item => sameMovie(item, state));
    const match = matches.find(item => item.year && item.year === state.year) || matches[0];
    if (!match) return null;
    const result = await details(match, signal);
    signal.throwIfAborted();
    const address = result.episodes[state.index];
    if (!address || state.episodes.includes(address)) return null;
    return result;
}

export function sourcePicker(state, back, position) {
    const dialog = $('sourcePicker');
    const choices = $('sourceChoices');
    const status = $('sourceStatus');
    const retry = $('findSources');
    const query = '/?s=' + encodeURIComponent(state.title);
    $('searchVersions').href = query;
    $('configureSources').href = query + '#sources';
    let task;

    function choose(item) {
        const url = playbackUrl({
            ...item, year: state.year || item.year, index: state.index, position: position(),
            hero: state.hero, tile: state.tile, cover: item.cover || state.cover, returnUrl: back,
        });
        if (!url) return;
        task?.abort();
        location.replace(url);
    }

    async function find() {
        task?.abort();
        task = new AbortController();
        const { signal } = task;
        const configured = otherSources(state);
        choices.replaceChildren();
        retry.hidden = true;
        if (!configured.length) {
            status.textContent = '尚未启用其他片源，请在片源设置中添加或勾选更多来源。';
            return;
        }
        status.textContent = '正在查找同名影片的其他片源…';
        const seen = new Set();
        let failures = 0;
        await runPool(configured, async source => {
            try {
                const item = await findAlternative(state, source, signal);
                if (!item || signal.aborted || !dialog.open) return;
                const address = item.episodes[state.index];
                if (seen.has(address)) return;
                seen.add(address);
                const action = button('', 'source-choice', () => choose(item));
                const label = el('span');
                const count = item.episodes.length;
                const meta = [item.year, count > 1 ? '共 ' + count + ' 集' : '正片'].filter(Boolean).join(' · ');
                label.append(el('strong', '', source.name), el('small', 'muted', meta));
                action.append(label, icon('play'));
                choices.append(action);
                status.textContent = '选择片源继续观看，正在查找更多来源…';
            } catch {
                failures++;
            }
        }, signal, 4);
        if (signal.aborted || !dialog.open) return;
        retry.hidden = false;
        if (seen.size) {
            status.textContent = '选择片源继续观看';
        } else if (failures === configured.length) {
            status.textContent = '其他片源暂时无法连接，请重试或检查片源设置。';
        } else {
            const media = state.episodes.length > 1 ? '这一集' : '这部影片';
            status.textContent = media + '暂无其他播放地址，请搜索其他版本或启用更多片源。';
        }
    }
    retry.onclick = find;
    dialog.addEventListener('close', () => { if (!dialog.open) task?.abort(); });
    window.addEventListener('pagehide', () => task?.abort());
    return () => {
        const episode = state.episodes.length > 1 ? '第 ' + (state.index + 1) + ' 集' : '';
        $('sourceMovie').textContent = [state.title, state.year, episode].filter(Boolean).join(' · ');
        $('currentSource').textContent = state.source ? '当前片源 · ' + state.source : '';
        dialog.showModal();
        find();
    };
}
