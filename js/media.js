// Only skip complete ad breaks. A discontinuity alone is valid at a codec or timestamp change.
export function filterBreaks(text) {
    if (typeof text !== 'string' || !text.includes('#EXT-X-CUE-OUT')) return text;
    return text.replace(/^#EXT-X-CUE-OUT(?::[^\r\n]*)?\r?\n[\s\S]*?^#EXT-X-CUE-IN[^\r\n]*(?:\r?\n|$)/gm, '');
}

export function hlsOptions(Hls, filter) {
    const options = {
        enableWorker: true, lowLatencyMode: false, backBufferLength: 60, maxBufferLength: 30,
        maxMaxBufferLength: 60, maxBufferSize: 30 * 1000 * 1000,
    };
    if (filter) {
        options.pLoader = class PlaylistLoader extends Hls.DefaultConfig.loader {
            load(context, config, callbacks) {
                super.load(context, config, {
                    ...callbacks,
                    onSuccess(response, ...rest) {
                        response.data = filterBreaks(response.data);
                        callbacks.onSuccess(response, ...rest);
                    },
                });
            }
        };
    }
    return options;
}

export function canResume(position, duration) {
    return Number.isFinite(position) && Number.isFinite(duration) && position > 5 && position < duration - 2;
}

export function rememberEpisode(state, time, duration, ended, previous = []) {
    const { title, year, source, sourceId, episodes, index, id, cover, tile, hero } = state;
    const media = episodes[index];
    const showIdentifier = sourceId && id ? sourceId + '_' + id : episodes[0];
    const playbackPosition = ended ? 0 : time;
    const query = new URLSearchParams({
        title, source, source_code: sourceId, url: media, id, index,
        position: Math.floor(playbackPosition),
    });
    if (year) query.set('year', year);
    const record = {
        title, year, sourceName: source, sourceCode: sourceId, vod_id: id, showIdentifier,
        directVideoUrl: media, url: 'player.html?' + query,
        episodeIndex: index, episodes, timestamp: Date.now(), playbackPosition,
        duration, finished: ended, cover, tile, hero,
    };
    // Migrate earlier records that used the display name instead of the source id.
    return [record, ...previous.filter(row => {
        if (row.showIdentifier === showIdentifier) return false;
        if (row.directVideoUrl === media) return false;
        return !(id && String(row.vod_id) === id && row.title === title &&
            (row.sourceCode || row.sourceName) === sourceId);
    })].slice(0, 50);
}
