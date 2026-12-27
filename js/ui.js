export const $ = id => document.getElementById(id);

export function el(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
}

export function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'icon');
    const use = document.createElementNS(ns, 'use');
    use.setAttribute('href', '/image/icons.svg#' + name);
    svg.append(use);
    return svg;
}

export function button(label, className, action, glyph, iconOnly = false) {
    const b = el('button', className);
    b.type = 'button';
    if (glyph) b.append(icon(glyph));
    if (iconOnly) {
        b.title = label;
        b.setAttribute('aria-label', label);
    } else b.append(label);
    b.addEventListener('click', action);
    return b;
}

let toastTimer;
export function toast(message) {
    // A native dialog is above all stacking contexts, so announce inside the active dialog.
    const destination = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
    const element = $('toast') || el('div', 'toast');
    element.id = 'toast';
    element.setAttribute('role', 'status');
    destination.append(element);
    element.textContent = message;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.remove(), 2600);
}

export function initDialogs() {
    document.addEventListener('click', event => {
        const close = event.target.closest('[data-close]');
        if (close) close.closest('dialog')?.close();
        const dialog = event.target;
        if (dialog.tagName !== 'DIALOG' || !dialog.open) return;
        const rect = dialog.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right ||
            event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
}

export async function copyText(value) {
    try {
        await navigator.clipboard.writeText(value);
        toast('已复制播放链接');
    } catch {
        const box = el('dialog', 'dialog compact');
        const content = el('div', 'dialog-body stack');
        const field = el('textarea', 'field');
        field.value = value;
        field.readOnly = true;
        field.rows = 5;
        field.setAttribute('aria-label', '播放链接');
        content.append(el('h2', '', '请手动复制链接'), field, button('完成', 'btn primary', () => box.close()));
        box.append(content);
        box.addEventListener('close', () => box.remove());
        document.body.append(box);
        box.showModal();
        field.select();
    }
}
