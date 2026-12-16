// A soundtrack for the active card: a 30 s iTunes preview, chosen from a list of track ids kept in
// data/music/*.json (put together offline). The id is all we store: iTunes' lookup gives the
// current preview file and the page to open in Apple Music.
//
// Browsers only allow sound after a tap, but they do allow a muted <audio> to play. So the track
// plays muted from the start, and the speaker button unmutes it (that tap is the gesture).
import { trait } from './look.js';

const MUSIC_FILES = ['viral-hits.json', 'classical-bangers.json', 'pop-classical.json'];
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
        // Each track carries the categories it belongs to: its file's (the playlist or list it came
        // from) and any of its own `tags`, so a set can be addressed later (tracksIn).
        .then((data) => data.tracks.map((t) => ({ ...t, categories: [data.category, ...(t.tags ?? [])].filter(Boolean) })))
        .catch(() => []),
    ),
  ).then((lists) => {
    const tracks = lists.flat();
    batch = lookupAll(tracks.map((t) => t.id)); // one call fills the cache, so no card makes its own
    return tracks;
  });
  return pool;
}

// The tracks in a category ('viral hits', 'classical bangers', 'pop classical' ...).
export async function tracksIn(category) {
  return (await loadPool()).filter((t) => t.categories.includes(category));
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

// Loudness. Previews differ a lot in level (classical ones are quiet, and some open softly), and an
// <audio> element can't be turned up, only down. So once the speaker is first turned on, every track
// runs through Web Audio: a gain that brings the track to a common level (measured while it plays
// and remembered), a compressor that evens out quiet and loud passages, and a limiter so the boost
// can't clip. If Web Audio can't start (or Apple's server stops allowing it) the track just plays
// as it is, plain.
const TARGET_RMS = 0.1; // the level every track is brought to (about -20 dBFS)
const GAIN_MIN = 0.1; // loud tracks are turned down toward the quiet ones, too
const GAIN_MAX = 8; // about +18 dB
const GAIN_FIRST = 2; // until a track has been measured
const GAIN_KEY = 'wiki-cards-music-gain';

function readGains() {
  try {
    return JSON.parse(localStorage.getItem(GAIN_KEY) ?? '{}');
  } catch {
    return {};
  }
}
function saveGain(id, gain) {
  try {
    const all = readGains();
    all[id] = Math.round(gain * 100) / 100;
    localStorage.setItem(GAIN_KEY, JSON.stringify(all));
  } catch {
    // only for this session
  }
}

class Processing {
  constructor() {
    const Ctx = window.AudioContext ?? window.webkitAudioContext;
    this.ctx = new Ctx();
    // Made inside the tap that turned the speaker on, a context starts running at once. If it
    // doesn't, we don't use it: a track connected to a context that never runs would be silent.
    if (this.ctx.state !== 'running') {
      this.ctx.close();
      throw new Error('Web Audio is not running');
    }
    const { ctx } = this;
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -32;
    this.compressor.knee.value = 24;
    this.compressor.ratio.value = 4;
    this.compressor.attack.value = 0.01;
    this.compressor.release.value = 0.3;
    this.makeup = ctx.createGain();
    this.makeup.gain.value = 1.6;
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -3;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.1;
    this.master = ctx.createGain(); // the mute
    this.level = ctx.createAnalyser(); // what comes out (for checking the chain)
    this.compressor.connect(this.makeup).connect(this.limiter).connect(this.master).connect(ctx.destination);
    this.master.connect(this.level);
  }

  // Connect an <audio> element to the chain; it can't be unconnected again.
  wrap(audio, id) {
    const { ctx } = this;
    const source = ctx.createMediaElementSource(audio);
    const gain = ctx.createGain();
    gain.gain.value = readGains()[id] ?? GAIN_FIRST;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(gain).connect(this.compressor);
    source.connect(analyser);
    audio.fx = { gain, analyser, samples: [], saved: false, buffer: new Float32Array(analyser.fftSize) };
  }

  setMuted(muted) {
    this.master.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.03);
  }
}

// One audio element for the whole app, owned by whichever feed's card is playing (the owner is the
// FeedView), so a column that is off screen can't change what the visible one plays.
class MusicPlayer {
  constructor() {
    this.elements = new Map(); // track id -> its <audio>, loading ahead of time (newest last)
    this.audio = new Audio(); // replaced by the track's own element when one starts
    this.muted = true;
    this.dsp = null; // Processing, once the speaker has been turned on
    this.meter = null;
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
      audio.crossOrigin = 'anonymous'; // Web Audio only gets the sound of a cross-origin file when allowed
      audio.loop = true; // a track shorter than the card's loop starts over by itself
      audio.preload = 'auto';
      audio.muted = true;
      audio.trackId = id;
      // If the server doesn't allow it after all, play the file plainly, without the processing.
      audio.addEventListener('error', () => {
        if (!audio.crossOrigin || audio.fx) return;
        audio.removeAttribute('crossorigin');
        audio.crossOrigin = null;
        audio.load();
        if (this.audio === audio && this.track) audio.play().catch(() => {});
      });
      if (info) audio.src = info.previewUrl;
      if (this.dsp) this.dsp.wrap(audio, id);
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
      this.applyMute();
      // While held or covered it waits; the loop's clock starts it (setPlaying).
      if (owner.musicMayPlay?.() !== false) this.audio.play().catch(() => {});
      this.startMeter();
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
    clearInterval(this.meter);
  }

  // With Web Audio the mute is a gain (so the level can still be measured while muted); without
  // it, the element's own mute.
  applyMute() {
    if (this.dsp) {
      this.audio.muted = false;
      this.dsp.setMuted(this.muted);
    } else {
      this.audio.muted = this.muted;
    }
  }

  // Called from the speaker button's tap, the first time inside a gesture, so the audio context can run.
  toggleMute() {
    this.muted = !this.muted;
    if (!this.muted && !this.dsp && !this.dspFailed) {
      try {
        this.dsp = new Processing();
        for (const [id, audio] of this.elements) if (!audio.fx && audio.crossOrigin) this.dsp.wrap(audio, id);
        if (!this.audio.fx) this.dsp = null; // the playing track couldn't be connected: stay plain
        else this.audio.muted = false;
      } catch (err) {
        console.warn('Music plays without processing', err);
        this.dsp = null;
        this.dspFailed = true;
      }
    }
    this.applyMute();
    if (!this.muted && this.track) this.audio.play().catch(() => {});
    this.emit();
  }

  // While a track plays, its loudness is measured (the louder passages, not the quiet intro) and
  // its gain follows, so quiet tracks come up to the common level. The result is remembered.
  startMeter() {
    clearInterval(this.meter);
    this.meter = setInterval(() => {
      const audio = this.audio;
      const fx = audio.fx;
      if (!fx || audio.paused || !this.dsp) return;
      fx.analyser.getFloatTimeDomainData(fx.buffer);
      let sum = 0;
      for (const v of fx.buffer) sum += v * v;
      const rms = Math.sqrt(sum / fx.buffer.length);
      if (rms > 0.0005) fx.samples.push(rms); // silence says nothing about how loud the music is
      if (fx.samples.length < 15) return;
      const sorted = [...fx.samples].sort((a, b) => a - b);
      const loud = sorted[Math.floor(sorted.length * 0.8)];
      const gain = Math.min(GAIN_MAX, Math.max(GAIN_MIN, TARGET_RMS / loud));
      fx.gain.gain.setTargetAtTime(gain, this.dsp.ctx.currentTime, 0.5);
      fx.target = gain;
      if (!fx.saved && fx.samples.length >= 80) {
        fx.saved = true;
        saveGain(audio.trackId, gain);
      }
    }, 100);
  }

  // How loud what comes out is (RMS 0..1), for checking the chain.
  outputLevel() {
    if (!this.dsp) return null;
    const buffer = new Float32Array(this.dsp.level.fftSize);
    this.dsp.level.getFloatTimeDomainData(buffer);
    return Math.sqrt(buffer.reduce((sum, v) => sum + v * v, 0) / buffer.length);
  }
}

export const music = new MusicPlayer();
