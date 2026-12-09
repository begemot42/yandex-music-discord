import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const source = resolve('.');
const buildDir = resolve('build');
const main = resolve(buildDir, 'bundle.cjs');
await build({
  entryPoints: [resolve('sea-entry.mjs')],
  outfile: main,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node26',
  define: { 'import.meta.url': JSON.stringify('sea:embedded') },
});

const files = [
  'media.ps1', 'autostart.ps1', 'settings.ps1', 'Background.vbs',
  'browser-extension/manifest.json', 'browser-extension/player.js', 'browser-extension/content.js',
  'browser-extension/discord.js', 'browser-extension/background.js',
];
const paths = Object.fromEntries(files.map((file) => [file, resolve(source, file)]));
paths['Node.js-LICENSE.txt'] = resolve(buildDir, 'Node.js-LICENSE.txt');
const packed = resolve(buildDir, 'packed');
await mkdir(packed, { recursive: true });
const assets = {};
for (const [file, original] of Object.entries(paths)) {
  const asset = resolve(packed, file.replaceAll('/', '_') + '.gz');
  await writeFile(asset, gzipSync(await readFile(original), { level: 9 }));
  assets[file] = asset;
}
await writeFile(resolve(buildDir, 'sea-config.json'), JSON.stringify({
  main,
  output: resolve(buildDir, 'Yandex Music in Discord.exe'),
  disableExperimentalSEAWarning: true,
  useCodeCache: false,
  execArgvExtension: 'none',
  assets,
}, null, 2));
