const bridgeKey = fetch(chrome.runtime.getURL('bridge-key.json'))
  .then((response) => response.json())
  .then(({ key }) => typeof key === 'string' && /^[0-9a-f]{64}$/.test(key) ? key : null)
  .catch(() => null);

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
      !message || typeof message !== 'object') return false;

  const fromDiscord = sender.origin === 'https://discord.com' &&
    /^https:\/\/discord\.com\/(?:channels\/|app(?:[/?#]|$))/.test(sender.url ?? '') &&
    typeof message.discordOpen === 'boolean';
  const fromMusic = sender.origin === 'https://music.yandex.ru' && Object.hasOwn(message, 'track');
  if (!fromDiscord && !fromMusic) return false;
  const endpoint = fromDiscord ? 'discord' : 'track';
  const { id, seq } = message;
  const body = fromDiscord ? { id, seq, open: message.discordOpen } : { id, seq, track: message.track };
  bridgeKey.then((key) => key && fetch(`http://127.0.0.1:17463/${endpoint}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-YM-Bridge-Key': key,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(1500),
    redirect: 'error',
    credentials: 'omit',
  })).then((response) => respond(Boolean(response?.ok)), () => respond(false));
  return true;
});
