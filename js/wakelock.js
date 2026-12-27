// A wake lock belongs to active playback, never to a form, pause screen or failed load.
let lock;
let active = false;
let pending = false;

async function sync() {
    if (!navigator.wakeLock) return;
    if (!active || document.hidden) {
        const previous = lock;
        lock = null;
        await previous?.release().catch(() => {});
    } else if (!lock && !pending) {
        pending = true;
        try {
            const next = await navigator.wakeLock.request('screen');
            if (!active || document.hidden) await next.release();
            else {
                lock = next;
                next.addEventListener('release', () => { if (next === lock) lock = null; });
            }
        } catch { /* Optional, and not supported on every mobile browser. */ }
        finally { pending = false; }
    }
}

export function keepAwake(playing) {
    active = playing;
    sync();
}

document.addEventListener('visibilitychange', sync);
