import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { getAsset, getAssetKeys } from 'node:sea';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { runPresence } from './presence.mjs';

const call = promisify(execFile);
const installDir = join(process.env.LOCALAPPDATA, 'YandexMusicDiscord');
const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const helper = join(installDir, 'media.ps1');
const command = process.argv[2];

async function fileExists(file) {
  try {
    return (await stat(file)).isFile();
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function replaceAsset(destination, bytes) {
  if (await fileExists(destination) && bytes.equals(await readFile(destination))) return;
  const pending = `${destination}.${randomUUID()}.tmp`;
  try {
    await writeFile(pending, bytes, { flag: 'wx' });
    await rename(pending, destination);
  } finally {
    await rm(pending, { force: true });
  }
}

async function install() {
  for (const asset of getAssetKeys()) {
    const destination = join(installDir, asset);
    await mkdir(dirname(destination), { recursive: true });
    await replaceAsset(destination, gunzipSync(Buffer.from(getAsset(asset))));
  }

  // Keep the installed executable separate from the download and any running version.
  const fingerprint = createHash('sha256');
  for await (const bytes of createReadStream(process.execPath)) fingerprint.update(bytes);
  const bin = join(installDir, 'bin', fingerprint.digest('hex').slice(0, 20));
  const executable = join(bin, 'Yandex Music in Discord.exe');
  if (!await fileExists(executable)) {
    await mkdir(bin, { recursive: true });
    const pending = join(bin, `${randomUUID()}.tmp`);
    try {
      await copyFile(process.execPath, pending);
      try {
        await rename(pending, executable);
      } catch (error) {
        if (!await fileExists(executable)) throw error;
      }
    } finally {
      await rm(pending, { force: true });
    }
  }

  await call(powershell, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned',
    '-File', join(installDir, 'autostart.ps1'), '-Executable', executable, '-IfEnabled',
  ], { windowsHide: true });
  return executable;
}

async function main() {
  if (command === '--version') {
    console.log(`Yandex Music in Discord 1.3.2 (Windows x64, встроенный Node.js ${process.version})`);
    return;
  }
  if (command === '--background' || command === '--run' || command === '--check') {
    if (!await fileExists(helper)) await install();
    await runPresence({ helper, check: command === '--check' });
    return;
  }

  const executable = await install();
  if (command === '--prepare') return;

  await call(powershell, [
    '-NoLogo', '-NoProfile', '-STA', '-ExecutionPolicy', 'RemoteSigned',
    '-File', join(installDir, 'settings.ps1'), '-Executable', executable,
  ]);
}

main().catch((error) => {
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 1;
});
