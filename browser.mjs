import { timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { coverUrl } from './covers.mjs';

const port = 17463;
const origin = 'chrome-extension://pcbebpkjfpcofedjpijepdgipjdakoel';
const expiry = 12_000;
const bodyLimit = 4096;

function parseTrack(track) {
  const title = typeof track?.title === 'string' ? track.title.trim().slice(0, 256) : '';
  if (!title) return null;
  return {
    title,
    artist: typeof track.artist === 'string' ? track.artist.slice(0, 256) : '',
    album: typeof track.album === 'string' ? track.album.slice(0, 256) : '',
    cover: coverUrl(track.cover),
    position: Number.isFinite(track.position) ? track.position : null,
    duration: Number.isFinite(track.duration) ? track.duration : null,
    updatedAt: Number.isFinite(track.updatedAt) ? track.updatedAt : null,
    rate: Number.isFinite(track.rate) ? track.rate : null,
  };
}

export async function startBrowserBridge(keyFile = join(
  process.env.LOCALAPPDATA, 'YandexMusicDiscord', 'browser-extension', 'bridge-key.json',
)) {
  let key;
  try {
    ({ key } = JSON.parse(await readFile(keyFile, 'utf8')));
  } catch {
    throw new Error('откройте настройки, чтобы подготовить расширение');
  }
  if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) {
    throw new Error('повреждён файл ключа расширения');
  }
  const expectedKey = Buffer.from(key, 'hex');
  const tabs = new Map();
  const discordTabs = new Map();
  const activeTabs = (entries, timeout) => {
    const now = Date.now();
    for (const [id, entry] of entries) {
      if (now - entry.receivedAt > timeout) entries.delete(id);
    }
    return entries.values();
  };

  const server = createServer({
    headersTimeout: 2500,
    requestTimeout: 4000,
    keepAliveTimeout: 2500,
    connectionsCheckingInterval: 1000,
    maxHeaderSize: 4096,
  },
    async (request, response) => {
      const fromDiscord = request.url === '/discord';
      const suppliedKey = request.headers['x-ym-bridge-key'];
      if (request.method !== 'POST' || (!fromDiscord && request.url !== '/track') ||
          request.headers.host !== `127.0.0.1:${port}` || request.headers.origin !== origin ||
          request.headers['content-type'] !== 'application/json' ||
          typeof suppliedKey !== 'string' || !/^[0-9a-f]{64}$/.test(suppliedKey) ||
          !timingSafeEqual(expectedKey, Buffer.from(suppliedKey, 'hex'))) {
        response.writeHead(403, { Connection: 'close' }).end();
        return;
      }

      request.setTimeout(3000, () => request.destroy());
      let payload = '';
      let size = 0;
      const decoder = new TextDecoder('utf-8', { fatal: true });
      try {
        for await (const chunk of request) {
          size += chunk.length;
          if (size > bodyLimit) {
            response.writeHead(413, { Connection: 'close' }).end();
            return;
          }
          payload += decoder.decode(chunk, { stream: true });
        }
        payload += decoder.decode();
        const { id, seq, track: rawTrack, open } = JSON.parse(payload);
        const track = parseTrack(rawTrack);
        if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) ||
            !Number.isSafeInteger(seq) || seq < 1 ||
            (fromDiscord ? typeof open !== 'boolean' : rawTrack !== null && !track)) {
          response.writeHead(400).end();
          return;
        }
        const entries = fromDiscord ? discordTabs : tabs;
        activeTabs(entries, fromDiscord ? 85_000 : expiry);
        const old = entries.get(id);
        if (!old || seq > old.seq) {
          const now = Date.now();
          const sameTrack = track && old?.track && track.title === old.track.title &&
            track.artist === old.track.artist && track.album === old.track.album;
          if (!old && entries.size >= 32) entries.delete(entries.keys().next().value);
          entries.set(id, { seq, track, open, receivedAt: now, startedAt: sameTrack ? old.startedAt : now });
        }
        response.writeHead(204).end();
      } catch {
        if (!response.destroyed) response.writeHead(400).end();
      }
    });

  server.maxConnections = 32;
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return {
    currentTrack() {
      let newest;
      for (const entry of activeTabs(tabs, expiry)) {
        if (entry.track && (!newest || entry.startedAt > newest.startedAt)) newest = entry;
      }
      return newest?.track ?? null;
    },
    discordOpen() {
      for (const entry of activeTabs(discordTabs, 85_000)) {
        if (entry.open) return true;
      }
      return false;
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
