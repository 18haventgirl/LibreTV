import { $, el, button, toast } from './ui.js';
import { get, put, list, save, webUrl } from './store.js';
import { customSources } from './api.js';
import { API_SITES, DEFAULT_SOURCES } from './config.js';
import { digest } from './password.js';

const toggles = {
    doubanToggle: 'doubanEnabled', yellowFilterToggle: 'yellowFilterEnabled',
    adFilterToggle: 'adFilteringEnabled', autoplayToggle: 'autoplayEnabled',
};
const arrayKeys = ['selectedAPIs', 'customAPIs', 'viewingHistory', 'videoSearchHistory', 'movieList', 'userMovieTags', 'userTvTags'];
const configKeys = [...arrayKeys, ...Object.values(toggles), 'hasInitializedDefaults', 'theme', 'episodesReversed'];
const maxBytes = 10 * 1024 * 1024;

export function settings(onChange) {
    const panel = $('settingsPanel');
    const form = $('addCustomApiForm');
    const custom = customSources();
    const chosen = new Set(list('selectedAPIs', DEFAULT_SOURCES).filter(id => typeof id === 'string'));
    let editing = -1;
    let dirty = false;
    if (get('selectedAPIs') === null) save('selectedAPIs', DEFAULT_SOURCES);
    put('hasInitializedDefaults', true);
    for (const [id, key] of Object.entries(toggles)) {
        const control = $(id);
        control.checked = get(key) !== 'false';
        control.onchange = () => {
            put(key, control.checked);
            if (id === 'yellowFilterToggle' || id === 'doubanToggle') dirty = true;
            if (id === 'yellowFilterToggle') render();
        };
    }

    function entries() {
        const all = [...Object.entries(API_SITES), ...custom.map((item, index) => ['custom_' + index, item])];
        return all.filter(([, item]) => item && (!(item.isAdult || item.adult) || !$('yellowFilterToggle').checked));
    }
    const count = () => {
        const total = entries().filter(([id]) => chosen.has(id)).length;
        $('selectedApiCount').textContent = '已选 ' + total + ' 个';
    };
    function persist() {
        save('selectedAPIs', [...chosen]);
        dirty = true;
        count();
    }
    function resetForm() {
        form.reset();
        editing = -1;
        form.hidden = true;
        $('addSource').hidden = false;
    }
    function edit(index) {
        form.reset();
        editing = index;
        if (index >= 0) {
            const item = custom[index];
            $('customApiName').value = item.name;
            $('customApiUrl').value = item.url;
            $('customApiDetail').value = item.detail || '';
            $('customApiIsAdult').checked = !!(item.isAdult || item.adult);
        }
        $('addSource').hidden = true;
        form.hidden = false;
        $('customApiName').focus();
    }
    function remove(index) {
        if (!confirm('移除数据源“' + custom[index].name + '”？')) return;
        custom.splice(index, 1);
        const selected = [...chosen];
        chosen.clear();
        for (const id of selected) {
            if (id === 'custom_' + index) continue;
            const num = /^custom_\d+$/.test(id) ? Number(id.slice(7)) : -1;
            chosen.add(num > index ? 'custom_' + (num - 1) : id);
        }
        save('customAPIs', custom);
        persist();
        resetForm();
        render();
    }
    function render() {
        const query = $('filterSources').value.trim().toLowerCase();
        const builtins = [];
        const own = [];
        for (const [id, item] of entries()) {
            const personal = id.startsWith('custom_');
            if (!item.name.toLowerCase().includes(query) && !id.toLowerCase().includes(query)) continue;
            const row = el('div', 'source-item');
            const label = el('label');
            const checkbox = el('input');
            checkbox.id = 'api_' + id;
            checkbox.type = 'checkbox';
            checkbox.checked = chosen.has(id);
            checkbox.onchange = () => {
                if (checkbox.checked) chosen.add(id);
                else chosen.delete(id);
                persist();
            };
            label.append(checkbox, item.name);
            row.append(label);
            if (personal) {
                const index = Number(id.slice(7));
                row.append(button('编辑', 'text-btn', () => edit(index)),
                    button('移除 ' + item.name, 'icon-btn', () => remove(index), 'trash', true));
                own.push(row);
            } else builtins.push(row);
        }
        if (!builtins.length && !own.length) builtins.push(el('p', 'muted', '未找到匹配的数据源'));
        $('apiCheckboxes').replaceChildren(...builtins);
        $('customApisList').replaceChildren(...own);
        count();
    }
    for (const id of ['selectGeneral', 'selectAll', 'deselectAll']) {
        $(id).onclick = () => {
            chosen.clear();
            for (const [code, item] of entries()) {
                if (id === 'selectAll' || (id === 'selectGeneral' && !item.isAdult && !item.adult)) chosen.add(code);
            }
            persist();
            render();
        };
    }
    $('filterSources').oninput = render;
    $('addSource').onclick = () => edit(-1);
    $('cancelSource').onclick = resetForm;
    form.onsubmit = event => {
        event.preventDefault();
        const name = $('customApiName').value.trim();
        const url = webUrl($('customApiUrl').value.trim());
        const optional = $('customApiDetail').value.trim();
        const detail = webUrl(optional);
        const isAdult = $('customApiIsAdult').checked;
        if (!name || !url || (optional && !detail)) return toast('请输入名称和有效的 HTTP 或 HTTPS 地址');
        if (custom.some((item, i) => item && i !== editing && webUrl(item.url) === url)) return toast('这个数据源已存在');
        const index = editing < 0 ? custom.length : editing;
        custom[index] = { name, url, detail, isAdult };
        if (editing < 0) chosen.add('custom_' + index);
        save('customAPIs', custom);
        persist();
        resetForm();
        render();
        toast(isAdult && $('yellowFilterToggle').checked ? '已保存，当前过滤设置会隐藏该源' : '已保存数据源');
    };
    $('openSettings').onclick = () => {
        $('filterSources').value = '';
        render();
        panel.showModal();
        panel.scrollTop = 0;
    };
    panel.onclose = () => {
        resetForm();
        if (dirty) onChange();
        dirty = false;
    };
    $('export').onclick = exportSettings;
    $('import').onclick = () => $('importBox').showModal();
    $('importFile').onchange = event => loadFile(event.target.files[0]);
    $('dropZone').ondragover = event => event.preventDefault();
    $('dropZone').ondrop = event => {
        event.preventDefault();
        loadFile(event.dataTransfer.files[0]);
    };
    $('importForm').onsubmit = async event => {
        event.preventDefault();
        const url = webUrl($('importUrl').value.trim());
        if (!url) return toast('请输入有效的配置网址');
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(10000), credentials: 'omit' });
            if (!response.ok || Number(response.headers.get('Content-Length')) > maxBytes) throw new Error();
            await loadFile(await response.blob());
        } catch { toast('配置文件下载失败，请检查网址或选择本地文件'); }
    };
    $('clearData').onclick = () => {
        if (!confirm('清除本机的片单、观看进度、搜索历史、自定义源与偏好设置？此操作无法撤销。')) return;
        try {
            const keys = [...configKeys, 'currentEpisodes','currentVideoTitle','currentEpisodeIndex','currentSourceCode',
                'passwordVerified','hasSeenDisclaimer','lastPageUrl','lastPlayTime','lastSearchPage','searchPageUrl',
                'currentPlayingId','currentPlayingSource','cameFromSearch'];
            for (const key of Object.keys(localStorage)) {
                if (keys.includes(key) || key.startsWith('videoProgress_')) localStorage.removeItem(key);
            }
            sessionStorage.removeItem('playback');
            location.replace('/');
        } catch { toast('浏览器限制了本机存储，清除失败'); }
    };
}

async function exportSettings() {
    try {
        const data = {};
        for (const key of configKeys) if (get(key) !== null) data[key] = get(key);
        const time = String(Date.now());
        const config = { name: 'LibreTV-Settings', time, cfgVer: '1.0.0', data, hash: await digest(JSON.stringify(data)) };
        const link = el('a');
        link.href = URL.createObjectURL(new Blob([JSON.stringify(config)], { type: 'application/json' }));
        link.download = '1258Movie-' + time + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    } catch { toast('配置导出失败，请检查浏览器设置'); }
}

async function loadFile(file) {
    if (!file) return;
    $('importFile').value = '';
    if (file.size > maxBytes) return toast('配置文件不能超过 10 MB');
    try {
        const config = JSON.parse(await file.text());
        if (config?.name !== 'LibreTV-Settings' || !config.data ||
            await digest(JSON.stringify(config.data)) !== config.hash) throw new Error();
        const pairs = Object.entries(config.data).filter(([key]) => configKeys.includes(key));
        if (!pairs.length) throw new Error();
        for (const [key, value] of pairs) {
            if (typeof value !== 'string') throw new Error();
            if (arrayKeys.includes(key) && !Array.isArray(JSON.parse(value))) throw new Error();
            if (!arrayKeys.includes(key) && key !== 'theme' && !['true', 'false'].includes(value)) throw new Error();
        }
        if (!confirm('导入会覆盖配置文件中包含的本机设置和记录，确认继续吗？')) return;
        const before = pairs.map(([key]) => [key, get(key)]);
        for (const [key, value] of pairs) {
            if (!put(key, value)) {
                before.forEach(([k, v]) => put(k, v));
                return toast('本机存储空间不足，未完成导入');
            }
        }
        location.reload();
    } catch { toast('无法导入，请检查配置格式及文件完整性'); }
}
