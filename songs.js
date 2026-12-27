'use strict';
/* global ANALYSIS_RATE, analyseSong, createDemoSong */
// The songs: reading files, finding their beat once, and remembering both in this browser.

const LONGEST_SONG = 15 * 60;        // seconds; a longer one could use up the headset's memory
const ANALYSIS_VERSION = 3;          // raise it when beats.js finds beats differently, to listen again

let audio = null;
// Browsers let sound start only after a click, so every button that starts something calls this.
function startAudio() {
  audio = audio || new AudioContext({ latencyHint: 'interactive' });
  audio.resume().catch(() => {});
  return audio;
}

// Runs long work in short slices, so that the picture goes on moving.
async function inSlices(steps, onProgress = () => {}) {
  for (;;) {
    const end = performance.now() + 5;
    while (performance.now() < end) {
      const step = steps.next();
      if (step.done) return step.value;
      onProgress(step.value);
    }
    await new Promise((resolve) => { setTimeout(resolve, 0); });
  }
}

// ---------------------------------------------------------------- the browser's own storage

const store = {
  database: null,
  async open() {
    if (!window.indexedDB) return;
    this.database = await new Promise((resolve) => {
      const request = indexedDB.open('music-sticks', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('songs', { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = request.onblocked = () => resolve(null);
    }).catch(() => null);
  },
  run(mode, action) {
    if (!this.database) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      const transaction = this.database.transaction('songs', mode);
      const request = action(transaction.objectStore('songs'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  },
};

// ---------------------------------------------------------------- the list

const DEMO = { id: 'demo', name: 'First Sparks', demo: true };
const songs = [DEMO];                // { id, name, file, analysis }, in the order of the alphabet
const sortSongs = () => songs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) || (a.added || 0) - (b.added || 0));

async function loadSongs() {
  try {
    await store.open();
    const saved = await store.run('readonly', (table) => table.getAll());
    if (saved) songs.push(...saved);
    sortSongs();
  } catch (error) { console.warn('The saved songs could not be read:', error); }
}

const isCurrent = (song) => song.analysis && song.analysis.version === ANALYSIS_VERSION;

async function analyseBuffer(buffer, onProgress) {
  const length = Math.max(1, Math.ceil(buffer.duration * ANALYSIS_RATE));
  const offline = new OfflineAudioContext(1, length, ANALYSIS_RATE);  // mixes to one channel, and resamples
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start();
  const samples = (await offline.startRendering()).getChannelData(0);
  const analysis = await inSlices(analyseSong(samples), onProgress);
  return { ...analysis, version: ANALYSIS_VERSION };
}

// The sound and the beat of a song. Keeps the sound of one song only, which takes about 20 MB a minute.
let loaded = null;
let loading = Promise.resolve();
function loadSong(song, onProgress) {
  const run = async () => {
    if (loaded && loaded.song === song) return loaded;
    loaded = null;
    let buffer;
    if (song.demo) {
      const samples = await inSlices(createDemoSong(32000));
      buffer = startAudio().createBuffer(1, samples.length, 32000);
      buffer.copyToChannel(samples, 0);
    } else buffer = await startAudio().decodeAudioData(await song.file.arrayBuffer());
    if (!isCurrent(song)) {
      song.analysis = await analyseBuffer(buffer, onProgress);
      if (!song.demo) await store.run('readwrite', (table) => table.put(song)).catch(() => {});
    }
    loaded = { song, buffer };
    return loaded;
  };
  loading = loading.then(run, run);  // one at a time
  return loading;
}

// Returns the new song. Throws an Error whose message can be shown.
async function addSong(file, onProgress) {
  const name = file.name.replace(/\.[^.]+$/, '');
  const same = songs.find((song) => song.file && song.name === name && song.file.size === file.size);
  if (same) return same;
  const seconds = await new Promise((resolve) => {   // before decoding, which needs the memory
    const probe = new Audio();
    const url = URL.createObjectURL(file);
    const finish = () => { URL.revokeObjectURL(url); resolve(probe.duration); };
    probe.onloadedmetadata = probe.onerror = finish;
    setTimeout(finish, 5000);
    probe.src = url;
  });
  if (Number.isFinite(seconds) && seconds > LONGEST_SONG) throw new Error(`“${name}” is longer than ${LONGEST_SONG / 60} minutes.`);
  // A copy in memory: a file from a phone, stick or cloud drive may be gone later.
  const copy = new Blob([await file.arrayBuffer()], { type: file.type });
  const song = { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, name, file: copy, added: Date.now() };
  try {
    await loadSong(song, onProgress);
  } catch (error) {
    console.warn(error);
    throw new Error(`This browser can't read the sound of “${file.name}”. Try an MP3.`);
  }
  songs.push(song);
  sortSongs();
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    await store.run('readwrite', (table) => table.put(song));
  } catch (error) {
    console.warn(error);
    song.unsaved = true;             // still playable until the page is closed
  }
  return song;
}

async function removeSong(song) {
  songs.splice(songs.indexOf(song), 1);
  if (loaded && loaded.song === song) loaded = null;
  await store.run('readwrite', (table) => table.delete(song.id)).catch(() => {});
}

// ---------------------------------------------------------------- playing

// Plays the loaded song and says which moment of it is heard now. All game time comes from here.
const player = {
  source: null, gain: null, startedAt: 0, clock: null, late: 0, stoppedAt: 0,

  // from can be negative: then the song starts that much later.
  play(buffer, from) {
    this.stop();
    const start = audio.currentTime + 0.08;
    this.gain = audio.createGain();
    this.gain.connect(audio.destination);
    this.gain.gain.setValueAtTime(from > 0 ? 0 : 1, start);
    this.gain.gain.linearRampToValueAtTime(1, start + 0.4);
    this.source = audio.createBufferSource();
    this.source.buffer = buffer;
    this.source.connect(this.gain);
    this.source.start(start + Math.max(0, -from), Math.max(0, from));
    this.startedAt = start - from;
    this.clock = null;
    this.late = audio.outputLatency || audio.baseLatency || 0;
  },

  // slowTo below 1 lets the song run down like a tape, while it fades.
  stop(fade = 0, slowTo = 1) {
    if (!this.source) return;
    this.stoppedAt = this.time();
    if (fade) {
      this.gain.gain.cancelScheduledValues(audio.currentTime);
      this.gain.gain.setValueAtTime(1, audio.currentTime);
      this.gain.gain.linearRampToValueAtTime(0, audio.currentTime + fade);
    }
    if (slowTo < 1) {
      this.source.playbackRate.setValueAtTime(1, audio.currentTime);
      this.source.playbackRate.linearRampToValueAtTime(slowTo, audio.currentTime + fade);
    }
    this.source.stop(audio.currentTime + fade);
    this.source = null;
  },

  // The seconds of the song that are coming out of the speakers now.
  time() {
    if (!this.source) return this.stoppedAt;
    // The audio clock moves in small jumps, so follow its most advanced reading with the page's clock.
    const now = performance.now() / 1000;
    const reading = audio.currentTime - now;
    const jumped = this.clock === null || Math.abs(reading - this.clock) > 0.1;
    this.clock = jumped ? reading : Math.max(reading, this.clock - 0.00002);
    const late = audio.outputLatency || audio.baseLatency || 0;
    this.late += (late - this.late) * 0.02;   // the browser's figure flickers
    return now + this.clock - this.startedAt - this.late;
  },
};

// A short sound for a 'cut', a 'bad' cut, a 'missed' block, a 'bomb' or a 'wall'.
function playEffect(kind, pan = 0) {
  if (!audio || audio.state !== 'running') return;
  const now = audio.currentTime;
  const gain = audio.createGain();
  const side = audio.createStereoPanner();
  side.pan.value = pan;
  gain.connect(side).connect(audio.destination);
  const length = { cut: 0.09, bomb: 0.4, wall: 0.3 }[kind] || 0.16;
  gain.gain.setValueAtTime({ cut: 0.22, bomb: 0.35, wall: 0.12 }[kind] || 0.16, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + length);
  let source;
  if (kind === 'cut') {
    if (!playEffect.noise) {
      playEffect.noise = audio.createBuffer(1, audio.sampleRate * 0.1, audio.sampleRate);
      const samples = playEffect.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    source = audio.createBufferSource();
    source.buffer = playEffect.noise;
    const filter = audio.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(5200, now);
    filter.frequency.exponentialRampToValueAtTime(1400, now + length);
    source.connect(filter).connect(gain);
  } else {
    source = audio.createOscillator();
    source.type = kind === 'wall' ? 'sawtooth' : 'triangle';
    source.frequency.setValueAtTime({ bad: 150, bomb: 220 }[kind] || 95, now);
    source.frequency.exponentialRampToValueAtTime(55, now + length);
    source.connect(gain);
  }
  source.start(now);
  source.stop(now + length);
}
