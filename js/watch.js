import { safeBack } from './store.js';

// Legacy bookmarks should neither drop query parameters nor trap the browser's Back button.
const player = new URL('/player.html', location.origin);
player.search = location.search;
const params = player.searchParams;
params.set('returnUrl', safeBack(params.get('returnUrl') || params.get('back') || document.referrer));
params.delete('back');
document.getElementById('manual-redirect').href = player.href;
location.replace(player.href);
