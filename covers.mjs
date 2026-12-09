function normalize(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

export function coverUrl(uri) {
  if (typeof uri !== 'string') return null;
  const address = uri.startsWith('https://') ? uri : `https://${uri}`;
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  if (!['avatars.yandex.net', 'avatars.mds.yandex.net'].includes(url.host) ||
      url.username || url.password || url.protocol !== 'https:') return null;
  return url.href.length <= 248 ? url.href.replace('%%', '400x400') : null;
}

export async function findCover(track, stopSignal) {
  const title = normalize(track.title);
  const artist = normalize(track.artist);
  const album = normalize(track.album);
  if (!title || !artist) return null;

  const search = new URL('https://api.music.yandex.net/search');
  search.search = new URLSearchParams({
    text: `${track.title} ${track.artist}`,
    type: 'track',
    page: '0',
    nocorrect: 'true',
  });
  const response = await fetch(search, {
    redirect: 'error',
    signal: AbortSignal.any([stopSignal, AbortSignal.timeout(3500)]),
  });
  if (!response.ok) throw new Error(`Yandex Music search: HTTP ${response.status}`);
  const payload = await response.json();

  let best = null;
  for (const candidate of payload.result?.tracks?.results ?? []) {
    const candidateTitle = [candidate.title, candidate.version].filter(Boolean).join(' ');
    const artists = candidate.artists?.map((item) => item.name) ?? [];
    const fullArtistMatch = normalize(artists.join(' ')) === artist;
    const fullTitleMatch = normalize(candidateTitle) === title;
    if ((!fullTitleMatch && normalize(candidate.title) !== title) ||
        (!fullArtistMatch && normalize(artists[0]) !== artist)) {
      continue;
    }

    const albums = candidate.albums ?? [];
    const matchedAlbum = albums.find((item) => album && normalize(item.title) === album);
    if (album && !matchedAlbum && albums.length) continue;

    const hasDuration = track.duration > 0 && candidate.durationMs > 0;
    const difference = hasDuration
      ? Math.abs(track.duration - candidate.durationMs)
      : 3000;
    if (difference > 3500 && !matchedAlbum) continue;
    if (!fullTitleMatch && !matchedAlbum && (!hasDuration || difference > 2000)) continue;

    const url = coverUrl(matchedAlbum?.coverUri ?? candidate.coverUri ?? albums[0]?.coverUri);
    const score = (matchedAlbum ? 20000 : 0) + (fullArtistMatch ? 10000 : 0) +
      (fullTitleMatch ? 5000 : 0) - difference;
    if (url && (!best || score > best.score)) best = { url, score };
  }
  return best?.url ?? null;
}
