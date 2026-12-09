import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const name = `ym-presence-test-${process.pid}-`;
const fixture = await mkdtemp(join(tmpdir(), name));

const source = await readFile('presence.mjs', 'utf8');
await writeFile(join(fixture, 'presence.mjs'), source.replace('discord-ipc-', name));
await writeFile(join(fixture, 'browser.mjs'), `
export async function startBrowserBridge() {
  return { currentTrack: () => null, close: () => {} };
}
`);
await writeFile(join(fixture, 'windows.mjs'), `
export async function claimInstance() { return { close() {} }; }
export async function startDiscordMinimized() { throw new Error('Unexpected spawn'); }
`);
await writeFile(join(fixture, 'covers.mjs'), `
export async function findCover(track) {
  await new Promise((resolve) => setTimeout(resolve, 300));
  return track.title === 'Первый трек'
    ? 'https://avatars.yandex.net/get-music-content/test/400x400'
    : null;
}
`);
await writeFile(join(fixture, 'media.ps1'), `\uFEFF
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
function Track($Name, $Position) {
    $item = @{ title = $Name; artist = 'Исполнитель'; position = $Position; duration = 180000; updatedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); rate = 1 }
    Write-Output (@{ sources = @('ru.yandex.desktop.music'); track = $item } | ConvertTo-Json -Compress)
}
Track 'Первый трек' 4000
Start-Sleep -Seconds 2
Track 'Первый трек' 6000
Start-Sleep -Seconds 6
Track 'Второй трек' 3000
Start-Sleep -Seconds 5
Write-Output '{"sources":["ru.yandex.desktop.music"],"track":null}'
Start-Sleep -Seconds 10
`);

function frame(opcode, body) {
  const bytes = Buffer.from(JSON.stringify(body));
  const header = Buffer.alloc(8);
  header.writeUInt32LE(opcode);
  header.writeUInt32LE(bytes.length, 4);
  return Buffer.concat([header, bytes]);
}

const calls = [];
const socketName = `\\\\.\\pipe\\${name}0`;
let peer;
let pong = false;
let done;
const updates = new Promise((resolve) => { done = resolve; });
const server = createServer((socket) => {
  peer = socket;
  let buffer = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 8 && buffer.length >= 8 + buffer.readUInt32LE(4)) {
      const op = buffer.readUInt32LE();
      const end = buffer.readUInt32LE(4) + 8;
      const message = JSON.parse(buffer.subarray(8, end));
      buffer = buffer.subarray(end);
      if (op === 0) {
        assert.equal(message.client_id, '1269826362399522849');
        const reply = frame(1, { evt: 'READY' });
        socket.write(reply.subarray(0, 5));
        socket.write(Buffer.concat([reply.subarray(5), frame(3, { keepalive: true })]));
      } else if (op === 4) {
        assert.equal(message.keepalive, true);
        pong = true;
      } else {
        calls.push(message.args.activity);
        const reply = frame(1, { cmd: 'SET_ACTIVITY', nonce: message.nonce });
        if (message.args.activity?.assets?.large_image?.startsWith('https://')) {
          setTimeout(() => socket.write(reply), 4000);
        } else {
          socket.write(reply);
        }
        if (message.args.activity === null) done();
      }
    }
  });
});
server.listen(socketName);
await once(server, 'listening');
const child = spawn(process.execPath, [join(fixture, 'presence.mjs')], { stdio: 'inherit' });
const exit = once(child, 'close');
const deadline = AbortSignal.timeout(25000);
try {
  await Promise.race([
    updates,
    exit.then(([code]) => { throw new Error(`Утилита завершилась с кодом ${code}`); }),
    new Promise((_, reject) => deadline.addEventListener('abort', () => reject(new Error('Таймаут проверки.')))),
  ]);
  assert.deepEqual(calls.map((item) => item?.details ?? null), ['Первый трек', 'Первый трек', 'Второй трек', null]);
  assert.deepEqual(calls.slice(0, 3).map((item) => item.assets.large_image), [
    'music_note', 'https://avatars.yandex.net/get-music-content/test/400x400', 'music_note',
  ]);
  assert.ok(Math.abs(calls[0].timestamps.start - calls[1].timestamps.start) <= 1);
  assert.equal(calls[0].state, 'Исполнитель');
  assert.equal(calls[0].type, 2);
  assert.ok(calls[0].timestamps.end > calls[0].timestamps.start);
  assert.ok(calls.slice(0, 3).every((activity) => !('buttons' in activity)));
  assert.equal(pong, true);
  console.log('Проверено: обновление обложки, сброс при смене трека, очистка на паузе, таймер и ответы IPC.');
} finally {
  child.kill();
  await exit;
  peer?.destroy();
  server.close();
  await rm(fixture, { recursive: true, force: true });
}
