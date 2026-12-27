// Synchronous on every page to apply the saved palette before first paint.
(() => {
    const root = document.documentElement;
    const palettes = {
        cinema: { label: '影院黑', color: '#090a0d', icon: 'moon' },
        porcelain: { label: '暖瓷白', color: '#faf8f4', icon: 'sun' },
    };

    function apply(value) {
        const theme = Object.hasOwn(palettes, value) ? value : 'cinema';
        const next = palettes[theme === 'cinema' ? 'porcelain' : 'cinema'];
        root.dataset.theme = theme;
        document.querySelector('meta[name="theme-color"]')?.setAttribute('content', palettes[theme].color);
        document.querySelectorAll('[data-switch-theme]').forEach(button => {
            const text = '切换至' + next.label;
            button.title = text;
            button.setAttribute('aria-label', text);
            button.querySelector('use')?.setAttribute('href', '/image/icons.svg#' + next.icon);
        });
        document.querySelectorAll('[data-palette]').forEach(button => {
            button.setAttribute('aria-pressed', String(theme === button.dataset.palette));
        });
        window.dispatchEvent(new CustomEvent('themechange', { detail: theme }));
    }

    let initial;
    try { initial = localStorage.getItem('theme'); } catch { /* Private browsing */ }
    apply(initial);
    document.addEventListener('DOMContentLoaded', () => apply(root.dataset.theme));
    document.addEventListener('click', event => {
        const button = event.target.closest('[data-switch-theme],[data-palette]');
        if (!button) return;
        const value = button.dataset.palette || (root.dataset.theme === 'cinema' ? 'porcelain' : 'cinema');
        apply(value);
        try { localStorage.setItem('theme', value); } catch { /* Keep this tab usable. */ }
    });
    window.addEventListener('storage', event => {
        if (event.key === 'theme' || event.key === null) apply(event.newValue);
    });
})();
