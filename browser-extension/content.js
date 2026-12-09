(() => {
  const id = crypto.randomUUID();
  let seq = 0;
  let playing = false;
  let timer;

  function send(track) {
    if (!chrome.runtime?.id) {
      clearInterval(timer);
      return;
    }
    chrome.runtime.sendMessage({ id, seq: ++seq, track }).catch(() => {});
  }

  function sample() {
    document.dispatchEvent(new Event('ym-discord-request-track'));
  }

  document.addEventListener('ym-discord-track', (event) => {
    if (typeof event.detail !== 'string' || event.detail.length > 2048) return;
    let track;
    try {
      track = JSON.parse(event.detail);
    } catch {
      return;
    }
    if (track || playing) send(track);
    playing = Boolean(track);
  });

  addEventListener('pagehide', () => {
    if (playing) send(null);
    playing = false;
  });
  addEventListener('pageshow', sample);
  timer = setInterval(sample, 2000);
  sample();
})();
