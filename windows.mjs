import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { access } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';

export async function claimInstance() {
  const suffix = createHash('sha256').update(process.env.LOCALAPPDATA.toLowerCase()).digest('hex').slice(0, 20);
  const lock = createServer((socket) => socket.end());
  lock.listen(`\\\\.\\pipe\\ym-discord-presence-${suffix}`);
  try {
    await once(lock, 'listening');
    return lock;
  } catch (error) {
    if (error.code === 'EADDRINUSE') return null;
    throw error;
  }
}

export async function startDiscordMinimized() {
  const folder = join(process.env.LOCALAPPDATA, 'Discord');
  const updater = join(folder, 'Update.exe');
  await access(updater);
  const child = spawn(updater, ['--processStart', 'Discord.exe', '--process-start-args', '--start-minimized'], {
    cwd: folder,
    stdio: 'ignore',
    windowsHide: true,
  });
  await once(child, 'spawn');
  child.unref();
}
