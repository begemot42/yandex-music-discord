(() => {
  const id = crypto.randomUUID();
  let seq = 0;
  let timer;

  function report(open) {
    if (!chrome.runtime?.id) {
      clearInterval(timer);
      return;
    }
    chrome.runtime.sendMessage({ id, seq: ++seq, discordOpen: open }).catch(() => {});
  }

  // Chromium can run background-tab timers only once a minute.
  timer = setInterval(() => report(true), 5000);
  addEventListener('pageshow', () => report(true));
  addEventListener('pagehide', () => report(false));
  report(true);
})();
