(() => {
  const session = navigator.mediaSession;
  if (!session) return;

  let timeline;
  const trackKey = (metadata) => JSON.stringify([metadata?.title, metadata?.artist, metadata?.album]);
  const setPositionState = session.setPositionState;
  if (typeof setPositionState === 'function') {
    session.setPositionState = function (...args) {
      const result = setPositionState.apply(this, args);
      if (this === session) {
        const [position] = args;
        timeline = position?.duration > 0 ? {
          key: trackKey(session.metadata),
          duration: position.duration * 1000,
          position: (position.position ?? 0) * 1000,
          rate: position.playbackRate ?? 1,
          updatedAt: Date.now(),
        } : null;
      }
      return result;
    };
  }

  document.addEventListener('ym-discord-request-track', () => {
    const metadata = session.metadata;
    const audio = [...document.querySelectorAll('audio')].find((item) => !item.paused && !item.ended);
    const playing = session.playbackState === 'playing' ||
      (session.playbackState === 'none' && audio);
    let track = null;

    if (playing && metadata?.title?.trim()) {
      const artwork = [...(metadata.artwork ?? [])].reverse()
        .find((image) => image.src.startsWith('https://avatars.yandex.net/') ||
          image.src.startsWith('https://avatars.mds.yandex.net/'));
      const liveTimeline = audio && Number.isFinite(audio.duration) && audio.duration > 0
        ? {
            duration: audio.duration * 1000,
            position: audio.currentTime * 1000,
            rate: audio.playbackRate,
            updatedAt: Date.now(),
          }
        : timeline?.key === trackKey(metadata) ? timeline : {};
      track = {
        title: metadata.title,
        artist: metadata.artist,
        album: metadata.album,
        cover: artwork?.src,
        duration: liveTimeline.duration,
        position: liveTimeline.position,
        rate: liveTimeline.rate,
        updatedAt: liveTimeline.updatedAt,
      };
    }
    document.dispatchEvent(new CustomEvent('ym-discord-track', { detail: JSON.stringify(track) }));
  });
})();
