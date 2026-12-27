import { ready } from './password.js';
import { $, button, icon, copyText } from './ui.js';
import { get, put, list, readJSON, save, playerState, viewingHistory, displayTime, safeBack } from './store.js';
import { hlsOptions, canResume, rememberEpisode } from './media.js';
import { keepAwake } from './wakelock.js';
import { sourcePicker } from './source-picker.js';

function start() {
    const params = new URLSearchParams(location.search);
    // A few old history entries contain a player link instead of a direct media URL.
    if (/^(?:https?:\/\/[^/]+\/|\/)?player(?:\.html)?\?/i.test(params.get('url') || '')) {
        const nested = new URL(params.get('url'), location.origin).searchParams;
        for (const name of ['title', 'year', 'index', 'position', 'id', 'source', 'source_code']) {
            if (!params.has(name) && nested.has(name)) params.set(name, nested.get(name));
        }
        params.set('url', nested.get('url') || '');
    }
    let session;
    try { session = JSON.parse(sessionStorage.getItem('playback')); } catch { /* optional */ }
    const state = playerState(params, session, list('currentEpisodes'));
    const { episodes, title } = state;
    const back = safeBack(params.get('returnUrl') || params.get('back') || document.referrer || get('lastPageUrl'));
    $('goBack').href = back;
    $('goBack').onclick = event => {
        event.preventDefault();
        location.replace(back);
    };
    const canSearch = !!params.get('title')?.trim();
    if (!canSearch) {
        $('switchSource').textContent = '返回首页';
        $('switchSource').removeAttribute('aria-haspopup');
        $('moreSources').hidden = true;
    }
    $('videoTitle').textContent = title;
    document.title = title + ' · 1258Movie';
    let reversed = get('episodesReversed') === 'true';
    let autoplay = get('autoplayEnabled') !== 'false';
    let locked = false;
    let player;
    let hls;
    let lifecycle;
    let loadTimer;
    let nextTimer;
    let lastSave = 0;
    let loaded = false;
    let ended = false;
    const key = () => 'videoProgress_' + encodeURIComponent(episodes[state.index]);
    const hasNext = () => state.index + 1 < episodes.length;
    const auto = $('autoplayToggle');
    auto.checked = autoplay;
    auto.onchange = () => { autoplay = auto.checked; put('autoplayEnabled', autoplay); };

    function renderEpisodes() {
        $('episodeInfo').textContent = episodes.length ? '共 ' + episodes.length + ' 集' : '暂无剧集';
        $('playbackMeta').textContent = [state.source, episodes.length > 1 ? '第 ' + (state.index + 1) + ' 集' : ''].filter(Boolean).join(' · ');
        $('order').hidden = episodes.length < 2;
        $('orderText').textContent = reversed ? '正序' : '倒序';
        const buttons = episodes.map((_, i) => {
            const active = i === state.index;
            const node = button(episodes.length === 1 ? '正片' : String(i + 1), 'btn ' + (active ? 'primary' : 'secondary'), () => {
                if (i !== state.index || !$('error').hidden) load(i);
            });
            node.id = 'episode-' + i;
            node.setAttribute('aria-label', '第 ' + (i + 1) + ' 集');
            if (active) node.setAttribute('aria-current', 'true');
            return node;
        });
        $('episodesList').replaceChildren(...(reversed ? buttons.reverse() : buttons));
        const active = $('episode-' + state.index);
        if (active) {
            const grid = $('episodesList');
            grid.scrollTop += active.getBoundingClientRect().top - grid.getBoundingClientRect().top - grid.clientHeight / 2 + active.clientHeight / 2;
        }
        $('prevButton').disabled = state.index === 0;
        $('nextButton').disabled = !hasNext();
        $('copyLinks').disabled = !episodes.length;
    }
    function controlsLock(value) {
        locked = value;
        $('playerContainer').classList.toggle('controls-locked', value);
        $('player').inert = value;
        $('unlock').hidden = !value;
        const toggle = $('lockToggle');
        toggle.setAttribute('aria-pressed', String(value));
        toggle.title = value ? '解锁控制' : '锁定控制';
        toggle.setAttribute('aria-label', toggle.title);
        toggle.replaceChildren(icon(value ? 'unlock' : 'lock'));
    }
    function persist() {
        const video = player?.video;
        if (!loaded || !video || !Number.isFinite(video.duration) || !video.duration) return;
        const time = video.currentTime;
        if ((!time || !Number.isFinite(time)) && !ended) return;
        state.position = ended ? 0 : time;
        lastSave = Date.now();
        if (ended) put(key(), null);
        else save(key(), { position: time, duration: video.duration, timestamp: lastSave });
        save('viewingHistory', rememberEpisode(state, time, video.duration, ended, viewingHistory()));
    }
    function release() {
        clearTimeout(loadTimer);
        clearTimeout(nextTimer);
        lifecycle?.abort();
        loaded = false;
        keepAwake(false);
        hls?.destroy();
        hls = null;
        player?.destroy(false);
        player = null;
        $('player').replaceChildren();
    }
    function fail(message) {
        persist();
        release();
        controlsLock(false);
        $('loading').hidden = true;
        $('error').hidden = false;
        $('error-message').textContent = message;
        $('retry').hidden = !episodes.length;
        $('lockToggle').disabled = true;
    }

    function load(index, throughProxy = false) {
        if (!episodes[index]) return;
        persist();
        release();
        lifecycle = new AbortController();
        const { signal } = lifecycle;
        if (state.index !== index) state.position = 0;
        state.index = index;
        ended = false;
        lastSave = 0;
        const url = episodes[index];
        const target = throughProxy ? location.origin + '/proxy/' + encodeURIComponent(url) : url;
        const nativeFile = /\.(?:mp4|webm|m4v|mov|ogg)(?:[?#]|$)/i.test(url);
        const hlsSupported = window.Hls?.isSupported();
        const startAt = state.position || readJSON(key(), {}).position || 0;
        state.position = startAt;
        $('error').hidden = true;
        $('loading').hidden = false;
        $('lockToggle').disabled = false;
        controlsLock(false);
        params.set('url', url);
        params.set('index', index);
        params.set('returnUrl', back);
        params.delete('position');
        history.replaceState({}, '', location.pathname + '?' + params);
        renderEpisodes();

        function recover() {
            if (signal.aborted) return;
            if (!loaded && !throughProxy && new URL(url).origin !== location.origin) {
                state.position = startAt;
                load(index, true);
                return;
            }
            fail(canSearch ? '当前片源无响应或格式不受支持，请换源播放。' : '当前链接无法播放，请重试或返回首页。');
        }
        function attach(video, source) {
            if (signal.aborted) return;
            if (!hlsSupported) {
                if (video.canPlayType('application/vnd.apple.mpegurl')) video.src = source;
                else queueMicrotask(() => { if (!signal.aborted) fail('当前浏览器不支持 HLS 播放。'); });
                return;
            }
            const Hls = window.Hls;
            const stream = new Hls(hlsOptions(Hls, get('adFilteringEnabled') !== 'false'));
            hls = stream;
            let recoveredMedia = false;
            stream.on(Hls.Events.ERROR, (_, data) => {
                if (signal.aborted || !data.fatal) return;
                if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredMedia) {
                    recoveredMedia = true;
                    stream.recoverMediaError();
                } else recover();
            });
            stream.loadSource(source);
            stream.attachMedia(video);
        }
        if (!window.Artplayer) return fail('播放器组件未加载，请刷新页面。');
        window.Artplayer.FULLSCREEN_WEB_IN_BODY = true;
        try {
            player = new window.Artplayer({
                container: '#player', url: target, title,
                ...(nativeFile ? {} : { type: 'm3u8', customType: { m3u8: attach } }),
                autoplay: true, volume: .8, pip: true, screenshot: true, setting: true,
                playbackRate: true, fullscreen: true, fullscreenWeb: true, playsInline: true,
                hotkey: false, airplay: true, miniProgressBar: true, mutex: true, autoMini: true,
                theme: getComputedStyle(document.documentElement).getPropertyValue('--red').trim(),
                lang: 'zh-cn', moreVideoAttr: { preload: 'auto' },
            });
        } catch {
            return fail('播放器初始化失败，请刷新页面后重试。');
        }
        const video = player.video;
        // Metadata alone does not mean the first frame will ever arrive.
        const clearDeadline = () => {
            clearTimeout(loadTimer);
            loadTimer = null;
        };
        const playable = () => {
            loaded = true;
            clearDeadline();
            $('loading').hidden = true;
        };
        const watchBuffer = () => {
            if (!loaded || loadTimer || video.paused || video.ended || video.readyState >= 3) return;
            loadTimer = setTimeout(() => {
                clearDeadline();
                if (!signal.aborted && !video.paused && !video.ended && video.readyState < 3) recover();
            }, 12000);
        };
        loadTimer = setTimeout(recover, 10000);
        const on = (name, handler, options) => video.addEventListener(name, handler, { ...options, signal });
        on('loadedmetadata', () => {
            if (canResume(startAt, video.duration)) {
                video.currentTime = startAt;
                player.notice.show = '已续播至 ' + displayTime(startAt);
            }
        }, { once: true });
        on('canplay', playable);
        on('playing', () => {
            playable();
            keepAwake(true);
            ended = false;
            clearTimeout(nextTimer);
        });
        for (const event of ['waiting', 'stalled', 'seeking', 'play']) on(event, watchBuffer);
        on('error', recover);
        on('pause', () => {
            if (loaded) clearDeadline();
            persist();
            keepAwake(false);
        });
        on('timeupdate', () => {
            if (loaded && loadTimer && video.readyState >= 3) clearDeadline();
            if (Date.now() - lastSave >= 5000) persist();
        });
        on('ended', () => {
            clearDeadline();
            ended = true;
            keepAwake(false);
            persist();
            if (autoplay && hasNext()) nextTimer = setTimeout(() => {
                if (autoplay && ended) load(state.index + 1);
            }, 700);
        });
        player.on('fullscreen', isFull => {
            if (isFull && screen.orientation?.lock) screen.orientation.lock('landscape').catch(() => {});
            else if (!isFull) screen.orientation?.unlock?.();
        });
        bindLongPress(video, signal);
    }
    function bindLongPress(video, signal) {
        let timer;
        let original;
        const reset = () => {
            clearTimeout(timer);
            if (original != null) video.playbackRate = original;
            original = undefined;
        };
        const stage = $('player');
        stage.addEventListener('touchstart', event => {
            if (locked || video.paused || event.touches.length !== 1 || event.target.closest('.art-bottom')) return;
            reset();
            timer = setTimeout(() => {
                if (video.paused || locked) return;
                original = video.playbackRate;
                video.playbackRate = 3;
                player.notice.show = '3 倍速';
            }, 500);
        }, { passive: true, signal });
        stage.addEventListener('touchend', event => {
            if (original != null && event.cancelable) event.preventDefault();
            reset();
        }, { passive: false, signal });
        stage.addEventListener('touchcancel', reset, { signal });
        stage.addEventListener('touchmove', () => { if (original == null) reset(); }, { passive: true, signal });
        video.addEventListener('pause', reset, { signal });
        signal.addEventListener('abort', reset, { once: true });
    }

    const pick = sourcePicker(state, back, () => {
        persist();
        return ended ? 0 : state.position;
    });
    $('switchSource').onclick = $('moreSources').onclick = () => {
        if (!canSearch) return location.replace('/');
        clearTimeout(nextTimer);
        const video = player?.video;
        if (video && !video.paused && !video.ended) {
            video.pause();
            $('sourcePicker').addEventListener('close', () => {
                if (player?.video === video && !$('sourcePicker').open) video.play().catch(() => {});
            }, { once: true });
        }
        pick();
    };
    $('retry').onclick = () => load(state.index);
    $('prevButton').onclick = () => load(state.index - 1);
    $('nextButton').onclick = () => load(state.index + 1);
    $('lockToggle').onclick = () => controlsLock(!locked);
    $('unlock').onclick = () => controlsLock(false);
    $('copyLinks').onclick = () => copyText(episodes.join('\n'));
    $('order').onclick = () => {
        reversed = !reversed;
        put('episodesReversed', reversed);
        renderEpisodes();
    };
    document.addEventListener('keydown', event => {
        if (locked || !player || event.ctrlKey || event.metaKey || event.isComposing ||
            event.target.closest('input,button,textarea,select,dialog,a,[contenteditable]')) return;
        const video = player.video;
        const key = event.key.toLowerCase();
        if (event.altKey && key === 'arrowleft' && state.index > 0) load(state.index - 1);
        else if (event.altKey && key === 'arrowright' && hasNext()) load(state.index + 1);
        else if (event.altKey) return;
        else if (key === 'arrowleft' || key === 'arrowright') {
            const forward = key === 'arrowright';
            video.currentTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + (forward ? 5 : -5)));
            player.notice.show = forward ? '快进 5 秒' : '快退 5 秒';
        } else if (key === 'arrowup' || key === 'arrowdown') {
            player.volume = Math.min(1, Math.max(0, player.volume + (key === 'arrowup' ? .1 : -.1)));
        } else if (key === 'm') video.muted = !video.muted;
        else if (key === ' ') player.toggle();
        else if (key === 'f') player.fullscreen = !player.fullscreen;
        else return;
        event.preventDefault();
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden) persist(); });
    window.addEventListener('pagehide', () => {
        persist();
        keepAwake(false);
        clearTimeout(nextTimer);
    });
    if (episodes.length) load(state.index);
    else {
        renderEpisodes();
        fail(canSearch ? '播放链接已失效，请换源播放。' : '播放链接无效或已失效，请返回重新选择影片。');
    }
}
ready().then(start);
