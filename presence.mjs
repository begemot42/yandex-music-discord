import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findCover } from './covers.mjs';
import { startBrowserBridge } from './browser.mjs';
import { claimInstance, startDiscordMinimized } from './windows.mjs';

const defaultAppId = '1269826362399522849';
const appId = process.env.YM_DISCORD_APP_ID || defaultAppId;

class DiscordConnection {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.pending = null;
    socket.on('data', (chunk) => this.receive(chunk));
    socket.on('error', (error) => this.fail(error));
    socket.on('close', () => this.fail(new Error('Discord закрыл соединение.')));
  }

  static async connect() {
    for (let index = 0; index < 10; index++) {
      const socket = createConnection(`\\\\.\\pipe\\discord-ipc-${index}`);
      const connection = new DiscordConnection(socket);
      const deadline = setTimeout(() => socket.destroy(new Error('Таймаут подключения.')), 500);
      try {
        await once(socket, 'connect');
      } catch {
        socket.destroy();
        continue;
      } finally {
        clearTimeout(deadline);
      }

      try {
        await connection.request(0, { v: 1, client_id: appId }, (reply) => reply.evt === 'READY');
        return connection;
      } catch (error) {
        socket.destroy();
        throw error;
      }
    }
    throw Object.assign(new Error('Ожидаю запущенный Discord для Windows.'), { code: 'DISCORD_NOT_RUNNING' });
  }

  write(opcode, body) {
    const header = Buffer.alloc(8);
    header.writeUInt32LE(opcode);
    header.writeUInt32LE(body.length, 4);
    this.socket.write(Buffer.concat([header, body]));
  }

  receive(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 8) {
      const opcode = this.buffer.readUInt32LE();
      const size = this.buffer.readUInt32LE(4);
      if (size > 1024 * 1024) {
        this.socket.destroy(new Error('Слишком большой ответ Discord.'));
        return;
      }
      if (this.buffer.length < size + 8) return;
      const body = this.buffer.subarray(8, size + 8);
      this.buffer = this.buffer.subarray(size + 8);

      if (opcode === 3) {
        this.write(4, body);
        continue;
      }
      if (opcode !== 1 && opcode !== 2) continue;

      let reply;
      try {
        reply = JSON.parse(body.toString('utf8'));
        if (!reply || typeof reply !== 'object' || Array.isArray(reply)) throw new Error('Invalid RPC payload');
      } catch {
        this.socket.destroy(new Error('Некорректный ответ Discord.'));
        return;
      }
      if (opcode === 2 || reply.evt === 'ERROR') {
        const message = reply.data?.message || reply.message || 'Ошибка Discord RPC.';
        this.socket.destroy(new Error(message));
        return;
      }
      if (this.pending?.matches(reply)) this.pending.finish();
    }
  }

  fail(error) {
    this.pending?.finish(error);
  }

  request(opcode, payload, matches, timeoutMs = 3000) {
    if (this.socket.destroyed) return Promise.reject(new Error('Discord отключён.'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.socket.destroy(new Error('Discord не ответил вовремя.'));
      }, timeoutMs);
      this.pending = {
        matches,
        finish: (error) => {
          clearTimeout(timer);
          this.pending = null;
          if (error) reject(error);
          else resolve();
        },
      };
      this.write(opcode, Buffer.from(JSON.stringify(payload)));
    });
  }

  setActivity(activity) {
    const nonce = randomUUID();
    // Discord resolves external artwork before acknowledging the activity.
    const timeoutMs = activity?.assets?.large_image?.startsWith('https://') ? 12_000 : 3000;
    return this.request(1, {
      cmd: 'SET_ACTIVITY',
      args: { pid: process.pid, activity },
      nonce,
    }, (reply) => reply.cmd === 'SET_ACTIVITY' && reply.nonce === nonce, timeoutMs);
  }
}

function activityFor(track, cover) {
  if (!track) return null;
  const details = track.title.trim().slice(0, 100).trimEnd();
  const state = track.artist?.trim().slice(0, 80).trimEnd();
  const activity = {
    type: 2,
    details: details.length < 2 ? `♪ ${details}` : details.toWellFormed(),
  };
  if (state) activity.state = state.length < 2 ? `♪ ${state}` : state.toWellFormed();
  if (cover) {
    activity.assets = { large_image: cover };
  } else if (appId === defaultAppId) {
    activity.assets = { large_image: 'music_note', large_text: 'Яндекс Музыка' };
  }

  const { position, duration, updatedAt, rate } = track;
  const now = Date.now();
  if (duration > 0 && position >= 0 && position < duration && (!rate || rate === 1)) {
    const reference = updatedAt > 0 && updatedAt <= now ? updatedAt : now;
    const start = reference - position;
    if (start + duration > now) {
      activity.timestamps = { start: Math.floor(start / 1000), end: Math.ceil((start + duration) / 1000) };
    }
  }
  return activity;
}

function sameActivity(previous, next) {
  if (!previous || !next) return previous === next;
  if (previous.details !== next.details || previous.state !== next.state) return false;
  if (previous.assets?.large_image !== next.assets?.large_image) return false;
  if (!previous.timestamps || !next.timestamps) return previous.timestamps === next.timestamps;
  return Math.abs(previous.timestamps.start - next.timestamps.start) <= 3 &&
    Math.abs(previous.timestamps.end - next.timestamps.end) <= 3;
}

export async function runPresence({ helper, check = false }) {
  if (!/^\d{17,20}$/.test(appId)) throw new Error('Проверьте YM_DISCORD_APP_ID.');

  const lock = check ? null : await claimInstance();
  if (!check && !lock) {
    console.log('Яндекс Музыка в Discord уже работает.');
    return;
  }
  const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const media = spawn(powershell, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned',
    '-File', helper, '-ParentProcessId', String(process.pid), ...(check ? ['-Check'] : []),
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const lines = createInterface({ input: media.stdout });
  const stop = new AbortController();
  const covers = new Map();
  let latest;
  let mediaProblem;
  let discord;
  let published = null;
  let lastMessage;
  let lastUpdate = 0;
  let nextDiscordLaunch = 0;
  let browser;

  const coverFor = (track) => {
    if (!track?.artist) return null;
    const key = JSON.stringify([track.title, track.artist, track.album, Math.round(track.duration / 1000)]);
    const cached = covers.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.url;

    const entry = { url: null, expiresAt: Infinity };
    covers.delete(key);
    if (covers.size >= 100) covers.delete(covers.keys().next().value);
    covers.set(key, entry);
    findCover(track, stop.signal).then((url) => {
      entry.url = url;
      entry.expiresAt = Date.now() + (url ? 60 * 60_000 : 5 * 60_000);
    }).catch(() => {
      entry.expiresAt = Date.now() + 60_000;
    });
    return null;
  };

  const report = (message) => {
    if (message !== lastMessage) console.log(message);
    lastMessage = message;
  };
  const stopOnSignal = () => stop.abort();
  process.once('SIGINT', stopOnSignal);
  process.once('SIGTERM', stopOnSignal);
  media.stderr.setEncoding('utf8');
  media.stderr.on('data', (error) => { mediaProblem = error.trim(); });
  const completion = once(media, 'close').catch((error) => {
    mediaProblem = error.message;
    stop.abort();
    return [-1];
  });
  if (!check) completion.then(() => stop.abort());
  lines.on('line', (line) => {
    try {
      latest = JSON.parse(line);
    } catch {
      mediaProblem = 'Не удалось прочитать данные медиасессии Windows.';
    }
  });

  try {
    if (check) {
      const [code] = await completion;
      if (code !== 0 || !latest) throw new Error(mediaProblem || 'Медиасессии Windows недоступны.');
      console.log(`Медиасессии Windows: ${latest.sources.join(', ') || 'нет активных сессий'}.`);
      if (latest.track) console.log(`Яндекс Музыка: ${latest.track.title} — ${latest.track.artist || '—'}.`);
      if (mediaProblem) console.warn(mediaProblem);
      discord = await DiscordConnection.connect();
      console.log('Discord ответил. Проверка не меняет статус.');
      return;
    }

    try {
      browser = await startBrowserBridge();
    } catch (error) {
      console.warn(`Веб-версия недоступна: ${error.code === 'EADDRINUSE' ? 'порт 17463 уже занят' : error.message}.`);
    }
    console.log('Яндекс Музыка → Discord. Для выхода нажмите Ctrl+C.');
    while (!stop.signal.aborted) {
      const track = latest?.track ?? browser?.currentTrack();
      if (track && (!discord || discord.socket.destroyed)) {
        try {
          discord = await DiscordConnection.connect();
          published = null;
          lastUpdate = 0;
        } catch (error) {
          if (error.code === 'DISCORD_NOT_RUNNING' && browser?.discordOpen() && Date.now() >= nextDiscordLaunch) {
            nextDiscordLaunch = Date.now() + 60_000;
            try {
              await startDiscordMinimized();
              report('Открываю Discord в фоне для публикации статуса.');
            } catch {
              report('Для статуса в браузере установите или откройте Discord для Windows.');
            }
          } else {
            report(error.message);
          }
        }
      }

      if (discord && !discord.socket.destroyed) {
        const next = activityFor(track, track?.cover ?? coverFor(track));
        try {
          if (!sameActivity(published, next) && (!next || Date.now() - lastUpdate >= 4000)) {
            const sentAt = Date.now();
            await discord.setActivity(next);
            published = next;
            lastUpdate = sentAt;
          }
          report(published
            ? `Discord для Windows принял статус: ${published.details}${published.state ? ` — ${published.state}` : ''}`
            : 'Discord подключён. Включите трек в Яндекс Музыке.');
        } catch (error) {
          report(error.message);
          discord.socket.destroy();
        }
      }
      await sleep(2000, undefined, { signal: stop.signal }).catch(() => {});
    }
    if (media.exitCode !== null || mediaProblem) {
      throw new Error(mediaProblem || 'Чтение медиасессий Windows остановилось.');
    }
  } finally {
    stop.abort();
    browser?.close();
    if (published && discord && !discord.socket.destroyed) {
      await discord.setActivity(null).catch(() => {});
    }
    discord?.socket.destroy();
    lines.close();
    media.kill();
    lock?.close();
    process.off('SIGINT', stopOnSignal);
    process.off('SIGTERM', stopOnSignal);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runPresence({
    helper: fileURLToPath(new URL('./media.ps1', import.meta.url)),
    check: process.argv.includes('--check'),
  }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
