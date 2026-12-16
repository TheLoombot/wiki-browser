// A soundtrack for the active card: a 30 s iTunes preview, chosen from a list of track ids kept in
// data/music/*.json (put together offline). The id is all we store: iTunes' lookup gives the
// current preview file and the page to open in Apple Music.
//
// Browsers only allow sound after a tap, but they do allow a muted <audio> to play. So the track
// plays muted from the start, and the speaker button unmutes it (that tap is the gesture).
import { trait } from './look.js';

const MUSIC_FILES = ['viral-hits.json', 'classical-bangers.json'];
const COUNTRY = 'us';
const MAX_ELEMENTS = 5; // tracks kept loaded: the playing one and a few around it
const CACHE_KEY = 'wiki-cards-music';
const CACHE_MS = 24 * 3600 * 1000; // preview links are looked up again after a day

let pool = null;
let batch = Promise.resolve();
function loadPool() {
  pool ??= Promise.all(
    MUSIC_FILES.map((file) =>
      fetch(new URL(`../data/music/${file}`, import.meta.url))
        .then((res) => (res.ok ? res.json() : { tracks: [] }))
        .then((data) => data.tracks)
        .catch(() => []),
    ),
  ).then((lists) => {
    const tracks = lists.flat();
    batch = lookupAll(tracks.map((t) => t.id)); // one call fills the cache, so no card makes its own
    return tracks;
  });
  return pool;
}

const memory = new Map();
function readCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}');
  } catch {
    return {};
  }
}

const toInfo = (t) => ({ previewUrl: t.previewUrl, url: t.trackViewUrl, title: t.trackName, artist: t.artistName });

function remember(infos) {
  try {
    const cache = readCache();
    const fresh = Object.fromEntries(Object.entries(cache).filter(([, v]) => Date.now() - v[0] < CACHE_MS));
    for (const [id, info] of infos) fresh[id] = [Date.now(), info];
    localStorage.setItem(CACHE_KEY, JSON.stringify(fresh));
  } catch {
    // full or private: only the session cache
  }
}

// iTunes' lookup takes up to 200 ids in one call: look up the whole list at once, 200 at a time
// (those not already cached) so the per-card lookup below is a cache hit.
async function lookupAll(ids) {
  const cache = readCache();
  const missing = ids.filter((id) => !(cache[id] && Date.now() - cache[id][0] < CACHE_MS) && !memory.has(id));
  for (let i = 0; i < missing.length; i += 200) {
    try {
      const res = await fetch(`https://itunes.apple.com/lookup?id=${missing.slice(i, i + 200).join(',')}&country=${COUNTRY}`);
      if (!res.ok) continue;
      const found = (await res.json()).results.filter((t) => t.previewUrl).map((t) => [t.trackId, toInfo(t)]);
      for (const [id, info] of found) memory.set(id, info);
      remember(found);
    } catch {
      // the per-card lookup will try again
    }
  }
}

// { previewUrl, url, title, artist } for an iTunes track id, or null.
async function lookup(id) {
  await batch;
  if (memory.has(id)) return memory.get(id);
  const cache = readCache();
  const hit = cache[id];
  if (hit && Date.now() - hit[0] < CACHE_MS) {
    memory.set(id, hit[1]);
    return hit[1];
  }
  const res = await fetch(`https://itunes.apple.com/lookup?id=${id}&country=${COUNTRY}`);
  if (!res.ok) throw new Error(`iTunes lookup ${res.status}`);
  const t = (await res.json()).results?.[0];
  if (!t?.previewUrl) return null;
  const info = toInfo(t);
  memory.set(id, info);
  remember([[id, info]]);
  return info;
}

// One audio element for the whole app, owned by whichever feed's card is playing (the owner is the
// FeedView), so a column that is off screen can't change what the visible one plays.
class MusicPlayer {
  constructor() {
    this.elements = new Map(); // track id -> its <audio>, loading ahead of time (newest last)
    this.audio = new Audio(); // replaced by the track's own element when one starts
    this.muted = true;
    this.owner = null;
    this.track = null; // { previewUrl, url, title, artist } of what is loaded
    this.listeners = new Set();
    this.ticket = 0;
  }

  // The <audio> for a track: made (and its download started) the first time it is asked for, so a
  // card's track can be fetched while the card before it is still playing. Keeps the last few.
  element(id, info) {
    let audio = this.elements.get(id);
    if (audio) {
      this.elements.delete(id); // moves to the newest end
    } else {
      audio = new Audio();
      audio.loop = true; // a track shorter than the card's loop starts over by itself
      audio.preload = 'auto';
      audio.muted = true;
      if (info) audio.src = info.previewUrl;
    }
    this.elements.set(id, audio);
    for (const [oldId, old] of this.elements) {
      if (this.elements.size <= MAX_ELEMENTS) break;
      if (old === this.audio) continue;
      old.pause();
      old.removeAttribute('src');
      old.load();
      this.elements.delete(oldId);
    }
    return audio;
  }

  // Get these cards' tracks loading now (the neighbours of the card that is playing).
  async prefetch(titles) {
    try {
      const tracks = await loadPool();
      if (!tracks.length) return;
      for (const title of titles) {
        const track = tracks[trait(title, 'music', tracks.length)];
        const info = await lookup(track.id);
        if (info) this.element(track.id, info);
      }
    } catch {
      // only a head start
    }
  }

  onChange(listener) {
    this.listeners.add(listener);
  }

  offChange(listener) {
    this.listeners.delete(listener);
  }

  emit() {
    for (const listener of this.listeners) listener();
  }

  // The card with this title became the one playing: pick its track (the same one every time)
  // and start it, muted unless the speaker was turned on.
  // current(): false once the card that asked is no longer the one that should play.
  async start(owner, title, current = () => true) {
    const ticket = ++this.ticket;
    this.silence();
    this.owner = owner;
    try {
      const tracks = await loadPool();
      if (!tracks.length) return;
      const id = tracks[trait(title, 'music', tracks.length)].id;
      const info = await lookup(id);
      if (ticket !== this.ticket || !info || !current()) return;
      this.track = info;
      this.audio = this.element(id, info);
      this.audio.currentTime = 0;
      this.audio.muted = this.muted;
      // While held or covered it waits; the loop's clock starts it (setPlaying).
      if (owner.musicMayPlay?.() !== false) this.audio.play().catch(() => {});
      this.emit();
    } catch (err) {
      console.warn('No music', err);
    }
  }

  // The card's loop started over: so does the track.
  restart(owner) {
    if (owner !== this.owner || !this.track) return;
    this.audio.currentTime = 0;
    this.audio.play().catch(() => {});
  }

  // Held, or an article or panel is open, or the feed is off screen: pause with the loop.
  setPlaying(owner, playing) {
    if (owner !== this.owner || !this.track) return;
    if (playing) this.audio.play().catch(() => {});
    else this.audio.pause();
  }

  stop(owner) {
    if (owner !== this.owner) return;
    this.ticket++;
    this.silence();
    this.owner = null;
    this.emit();
  }

  silence() {
    this.audio.pause();
    this.track = null;
  }

  toggleMute() {
    this.muted = !this.muted;
    this.audio.muted = this.muted;
    if (!this.muted && this.track) this.audio.play().catch(() => {});
    this.emit();
  }
}

export const music = new MusicPlayer();
