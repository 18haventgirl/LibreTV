import { copyFile, lstat, mkdir, readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = join(root, 'dist');
// Keep server code, local settings and dependencies out of the Pages asset directory.
// Wrangler bundles functions/ from the project root in a separate step.
const assets = [
    'index.html', 'player.html', 'watch.html', 'about.html', 'privacy.html',
    'manifest.json', 'robots.txt', 'service-worker.js', 'VERSION.txt', '_headers', '_routes.json',
    'image/icon-192.png', 'image/icon-512.png', 'image/logo.svg', 'image/icons.svg',
    'libs/hls.min.js', 'libs/artplayer.min.js', 'libs/sha256.min.js',
];

for (const [folder, pattern] of Object.entries({
    js: /^[\w-]+\.js$/,
    css: /^[\w-]+\.css$/,
    fonts: /^(?:[\w-]+\.woff2|OFL-[\w-]+\.txt)$/,
    'image/cinema': /^[\w-]+\.webp$/,
})) {
    const files = await readdir(join(root, folder), { withFileTypes: true });
    for (const file of files) {
        if (file.isFile() && pattern.test(file.name)) assets.push(folder + '/' + file.name);
    }
}

for (const name of assets) {
    if (!(await lstat(join(root, name))).isFile()) throw new Error('Missing asset ' + name);
}
await rm(out, { recursive: true, force: true });
for (const name of assets) {
    const dest = join(out, name);
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(join(root, name), dest);
}
console.log('Built ' + assets.length + ' Pages assets in dist/');
