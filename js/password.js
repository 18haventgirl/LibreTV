import { get, put, readJSON, save } from './store.js';
import { el, button, initDialogs, toast } from './ui.js';
import { sha256 } from './sha256.js';

const days90 = 90 * 24 * 60 * 60 * 1000;

export async function digest(value) {
    if (globalThis.crypto?.subtle) return sha256(value);
    if (!window.sha256) {
        await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = '/libs/sha256.min.js';
            script.onload = resolve;
            script.onerror = reject;
            document.head.append(script);
        });
    }
    return window.sha256(value);
}

function showTerms() {
    const terms = el('dialog', 'dialog compact');
    terms.id = 'disclaimerModal';
    terms.setAttribute('aria-labelledby', 'termsTitle');
    terms.innerHTML = `
        <header class="dialog-head"><h2 id="termsTitle">使用声明</h2><button type="button" class="icon-btn" data-close aria-label="关闭"><svg class="icon" aria-hidden="true"><use href="/image/icons.svg#close"></use></svg></button></header>
        <div class="dialog-body stack terms-body">
            <p><strong>服务性质</strong>1258Movie 仅提供搜索工具，不直接提供、存储或上传视频。影片信息和播放地址来自第三方接口。</p>
            <p><strong>用户责任</strong>请遵守当地法律法规，仅观看有权访问的内容，不要下载、传播未经授权的作品。</p>
            <p><strong>广告风险</strong>视频中的广告与本站无关。请勿轻信广告或按提示转账、安装软件。</p>
        </div>`;
    const accept = button('我已了解并接受', 'btn primary', () => {
        acceptTerms();
        terms.close();
    });
    terms.querySelector('.dialog-body').append(accept);
    terms.onclose = () => terms.remove();
    document.body.append(terms);
    terms.showModal();
}

function acceptTerms() {
    put('hasSeenDisclaimer', 'true');
    document.getElementById('termsNote')?.remove();
}

function termsNote() {
    if (get('hasSeenDisclaimer') === 'true') return;
    const note = el('aside', 'terms-note');
    note.id = 'termsNote';
    const text = el('span', '', '视频来自第三方，请留意广告风险。');
    text.append(button('使用声明', 'more', showTerms));
    const accept = button('我已了解并接受', 'btn secondary', acceptTerms);
    accept.id = 'acceptDisclaimerBtn';
    note.append(text, accept);
    document.body.append(note);
}

async function login(value, mode) {
    if (mode === 'required') {
        const response = await fetch('/auth', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: value }),
        });
        if (response.status === 401) return false;
        if (response.status !== 204) throw new Error('暂时无法验证');
        return true;
    }
    // Compatibility with hosts that still replace the original SHA-256 placeholder.
    if (await digest(value) !== mode) return false;
    save('passwordVerified', { verified: true, passwordHash: mode, timestamp: Date.now() });
    return true;
}

function unlock(mode) {
    return new Promise(resolve => {
        const page = el('div', 'access');
        page.id = 'passwordModal';
        page.innerHTML = `
            <header class="topbar wrap"><a class="brand" href="/" aria-label="1258Movie 首页"><span>1258</span>MOVIE</a><button class="icon-btn" type="button" data-switch-theme aria-label="切换至暖瓷白"><svg class="icon" aria-hidden="true"><use href="/image/icons.svg#sun"></use></svg></button></header>
            <main class="access-body">
                <div class="access-panel">
                    <div class="hero-label"><span></span>北新楼 1258</div>
                    <h1>欢迎回来</h1>
                    <p>输入访问密码，进入私人影院。</p>
                    <form id="passwordForm">
                        <input type="text" autocomplete="username" hidden value="1258Movie">
                        <div class="password-field">
                            <svg class="icon" aria-hidden="true"><use href="/image/icons.svg#lock"></use></svg>
                            <input type="password" id="passwordInput" autocomplete="current-password" placeholder="访问密码" required maxlength="512" aria-label="访问密码" aria-describedby="passwordError">
                            <button class="icon-btn" type="button" id="showPassword" aria-label="显示密码"><svg class="icon" aria-hidden="true"><use href="/image/icons.svg#eye"></use></svg></button>
                        </div>
                        <div hidden id="passwordError" role="alert"></div>
                        <button type="submit" id="passwordSubmitBtn" class="btn primary">进入影院 <svg class="icon" aria-hidden="true"><use href="/image/icons.svg#arrow"></use></svg></button>
                    </form>
                    <small>进入即表示你已阅读并同意<button data-terms>《使用声明》</button></small>
                </div>
            </main>
            <footer class="access-footer wrap">© 1258Movie · 北新楼 1258 寝室出品</footer>`;
        document.body.prepend(page);
        const form = page.querySelector('form');
        const input = form.querySelector('#passwordInput');
        const submit = form.querySelector('[type=submit]');
        const error = form.querySelector('[role=alert]');
        const toggle = form.querySelector('#showPassword');
        toggle.onclick = () => {
            const show = input.type === 'password';
            input.type = show ? 'text' : 'password';
            toggle.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
            toggle.querySelector('use').setAttribute('href', '/image/icons.svg#' + (show ? 'eye-off' : 'eye'));
            input.focus();
        };
        input.oninput = () => { error.hidden = true; };
        form.onsubmit = async event => {
            event.preventDefault();
            if (submit.disabled) return;
            submit.disabled = true;
            error.hidden = true;
            try {
                if (await login(input.value, mode)) {
                    acceptTerms();
                    page.remove();
                    resolve();
                    return;
                }
                error.textContent = '密码错误，请重试';
                input.select();
            } catch {
                error.textContent = '验证服务暂时不可用，请稍后重试';
            } finally {
                submit.disabled = false;
            }
            error.hidden = false;
            input.focus();
        };
    });
}

export async function ready() {
    initDialogs();
    document.addEventListener('click', event => {
        if (event.target.closest('[data-terms]')) showTerms();
    });
    const mode = window.__ENV__?.PASSWORD || '';
    const legacy = /^[a-f0-9]{64}$/i.test(mode);
    const saved = readJSON('passwordVerified', {});
    const valid = saved.verified && saved.passwordHash === mode && Date.now() - saved.timestamp < days90;
    if (mode === 'required' || (legacy && !valid)) await unlock(mode);
    document.documentElement.classList.remove('locked');
    if (!legacy) put('passwordVerified', null);
    const logout = document.getElementById('logout');
    if (logout && (legacy || mode === 'verified' || mode === 'required')) {
        logout.hidden = false;
        logout.onclick = async () => {
            logout.disabled = true;
            try {
                if (legacy) put('passwordVerified', null);
                else {
                    const response = await fetch('/auth', {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ action: 'logout' }),
                    });
                    if (response.status !== 204) throw new Error();
                }
                location.replace('/');
            } catch {
                logout.disabled = false;
                toast('退出失败，请检查网络后重试');
            }
        };
    }
    window.addEventListener('sessionexpired', () => {
        toast('登录已过期，请重新验证');
        setTimeout(() => location.reload(), 900);
    }, { once: true });
    termsNote();
}
