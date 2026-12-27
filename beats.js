'use strict';
// Finds the beat of a song and turns it into a level. No three.js and no page here, so node can test it.

const ANALYSIS_RATE = 22050;         // samples per second that analyseSong expects
const WINDOW = 1024;
const HOP = 256;
// A new sound shows up in the analysis once it reaches the edge of the window, before its middle.
// Measured with clicks at known times, see tests/beats.test.js.
const ONSET_DELAY = 0.012;           // seconds from the middle of the window
const FRAME_RATE = ANALYSIS_RATE / HOP;
const frameTime = (frame) => (frame * HOP + WINDOW / 2) / ANALYSIS_RATE + ONSET_DELAY;
const frameAt = (time) => ((time - ONSET_DELAY) * ANALYSIS_RATE - WINDOW / 2) / HOP;

const COLUMNS = 4;
const ROWS = 3;

// Everything that a difficulty changes.
const LEVELS = {
  easy: {
    parts: 1,                        // slots for blocks in each beat
    perBeat: 0.6,                    // about how many blocks for each beat
    gap: 0.5, handGap: 0.95,         // least seconds between blocks, and between those of one hand
    doubles: 0, diagonals: 0,
    speed: 8,                        // metres per second
    angle: 80,                       // how far off the arrow a swing may be, in degrees
    walls: 0.12, bombs: 0.12,        // how likely a wall is in a bar, and a bomb on a beat that has room
    lose: 0.06, gain: 0.05,          // energy, of 1, when failing is allowed
  },
  medium: {
    parts: 2, perBeat: 1.2, gap: 0.26, handGap: 0.42, doubles: 0.35, diagonals: 0.25,
    speed: 10.5, angle: 65, walls: 0.25, bombs: 0.35, lose: 0.08, gain: 0.035,
  },
  hard: {
    parts: 4, perBeat: 2.2, gap: 0.13, handGap: 0.25, doubles: 0.5, diagonals: 0.45,
    speed: 13, angle: 55, walls: 0.35, bombs: 0.6, lose: 0.09, gain: 0.025,
  },
};

function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- listening

function createFft(size) {
  const bits = Math.log2(size);
  const reversed = new Uint16Array(size);
  for (let i = 0; i < size; i++) reversed[i] = (reversed[i >> 1] >> 1) | ((i & 1) << (bits - 1));
  const cos = Float32Array.from({ length: size / 2 }, (_, i) => Math.cos(2 * Math.PI * i / size));
  const sin = Float32Array.from({ length: size / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / size));
  return (re, im) => {
    for (let i = 0; i < size; i++) {
      const j = reversed[i];
      if (j > i) {
        let swap = re[i]; re[i] = re[j]; re[j] = swap;
        swap = im[i]; im[i] = im[j]; im[j] = swap;
      }
    }
    for (let half = 1; half < size; half *= 2) {
      const step = size / (2 * half);
      for (let start = 0; start < size; start += 2 * half) {
        for (let k = 0; k < half; k++) {
          const a = start + k;
          const b = a + half;
          const x = re[b] * cos[k * step] - im[b] * sin[k * step];
          const y = re[b] * sin[k * step] + im[b] * cos[k * step];
          re[b] = re[a] - x; im[b] = im[a] - y;
          re[a] += x; im[a] += y;
        }
      }
    }
  };
}

const mean = (values) => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : 0);

// How much new sound starts in each frame, for low, middle and high notes, each around 1 on average.
function* findOnsets(samples) {
  const frames = Math.max(0, Math.floor((samples.length - WINDOW) / HOP) + 1);
  const bands = [0, 1, 2].map(() => new Float32Array(frames));
  const loudness = new Float32Array(frames);
  // How strong each of the twelve notes is, in any octave, to hear when the chord changes.
  const notes = new Float32Array(frames * 12);
  const noteBins = [];
  for (let k = Math.ceil(350 * WINDOW / ANALYSIS_RATE); k * ANALYSIS_RATE / WINDOW < 2500; k++) {
    noteBins.push([k, ((Math.round(12 * Math.log2(k * ANALYSIS_RATE / WINDOW / 440)) % 12) + 12) % 12]);
  }
  const fft = createFft(WINDOW);
  const hann = Float32Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / WINDOW));
  // Narrow groups of tones, evenly spaced to the ear, from 40 to 10,000 Hz.
  const edges = [];
  for (let hz = 40; hz < 10000; hz *= 1.26) {
    const bin = Math.max(1, Math.round(hz / ANALYSIS_RATE * WINDOW));
    if (bin !== edges[edges.length - 1]) edges.push(bin);
  }
  const groups = edges.length - 1;
  const bandOf = edges.map((bin) => { const hz = bin * ANALYSIS_RATE / WINDOW; return hz < 160 ? 0 : hz < 2000 ? 1 : 2; });
  let before = new Float32Array(groups);
  let now = new Float32Array(groups);
  const strength = new Float32Array(WINDOW / 2);
  const re = new Float32Array(WINDOW);
  const im = new Float32Array(WINDOW);
  for (let frame = 0; frame < frames; frame += 2) {
    // Two frames at once: one as the real part, one as the imaginary part.
    const at = frame * HOP;
    for (let i = 0; i < WINDOW; i++) {
      re[i] = samples[at + i] * hann[i];
      im[i] = (samples[at + HOP + i] || 0) * hann[i];
    }
    fft(re, im);
    for (let half = 0; half < 2 && frame + half < frames; half++) {
      let power = 0;
      for (let group = 0; group < groups; group++) {
        let sum = 0;
        for (let k = edges[group]; k < edges[group + 1]; k++) {
          const m = WINDOW - k;
          const x = half ? im[k] + im[m] : re[k] + re[m];
          const y = half ? re[k] - re[m] : im[k] - im[m];
          strength[k] = Math.sqrt(x * x + y * y);
          sum += strength[k];
        }
        power += sum;
        now[group] = Math.log(1 + 0.5 * sum);
        const rise = now[group] - before[group];
        if (rise > 0 && frame + half > 0) bands[bandOf[group]][frame + half] += rise;
      }
      loudness[frame + half] = power;
      for (const [k, name] of noteBins) notes[(frame + half) * 12 + name] += strength[k];
      [before, now] = [now, before];
    }
    if (frame % 64 === 0) yield frame / frames;
  }
  for (const band of [...bands, loudness]) {
    const average = mean(band);
    if (average > 1e-6) for (let i = 0; i < frames; i++) band[i] /= average;
  }
  return { bands, loudness, notes };
}

// What stands out from the half second around it, smoothed a little, with a spread of 1.
function toEnvelope(onsets) {
  const length = onsets.length;
  const reach = Math.round(FRAME_RATE * 0.5);
  const sums = new Float64Array(length + 1);
  for (let i = 0; i < length; i++) sums[i + 1] = sums[i] + onsets[i];
  const sharp = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const from = Math.max(0, i - reach);
    const to = Math.min(length, i + reach + 1);
    sharp[i] = Math.max(0, onsets[i] - (sums[to] - sums[from]) / (to - from));
  }
  const envelope = new Float32Array(length);
  let square = 0;
  for (let i = 0; i < length; i++) {
    envelope[i] = (sharp[i - 1] || 0) * 0.25 + sharp[i] * 0.5 + (sharp[i + 1] || 0) * 0.25;
    square += envelope[i] ** 2;
  }
  const spread = Math.sqrt(square / Math.max(1, length));
  if (spread > 1e-6) for (let i = 0; i < length; i++) envelope[i] /= spread;
  return envelope;
}

// The frames between two beats: how far the song has to be moved to match itself best.
function findPeriod(envelope) {
  const slowest = Math.ceil(FRAME_RATE * 60 / 60);
  const fastest = Math.floor(FRAME_RATE * 60 / 190);
  const match = new Float32Array(slowest * 4 + 3);
  for (let lag = fastest - 1; lag < match.length; lag++) {
    let sum = 0;
    for (let i = lag; i < envelope.length; i++) sum += envelope[i] * envelope[i - lag];
    match[lag] = sum / Math.max(1, envelope.length);
  }
  const near = (lag) => { const i = Math.round(lag); return Math.max(match[i - 1] || 0, match[i] || 0, match[i + 1] || 0); };
  let best = Math.round(FRAME_RATE / 2);
  let highest = 0;
  for (let lag = fastest; lag <= slowest; lag++) {
    const octaves = Math.log2(FRAME_RATE * 60 / lag / 120);   // people hear tempos near 120 as the beat
    const score = (match[lag] + 0.5 * near(lag * 2) + 0.5 * near(lag * 4)) * Math.exp(-0.5 * (octaves / 0.8) ** 2);
    if (score > highest) { highest = score; best = lag; }
  }
  // Four beats further on, the same mistake is four times smaller.
  let exact = best;
  for (const times of [2, 4]) {
    const middle = Math.round(exact * times);
    let peak = middle;
    for (let lag = middle - 2; lag <= middle + 2; lag++) if (match[lag] > match[peak]) peak = lag;
    const [a, b, c] = [match[peak - 1], match[peak], match[peak + 1]];
    const bend = a - 2 * b + c;
    exact = (peak + (bend < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / bend)) : 0)) / times;
  }
  return exact;
}

// The best path of beats through the song: on strong sounds, and evenly spaced (Ellis, 2007).
function followBeats(envelope, period) {
  const length = envelope.length;
  const score = new Float32Array(length);
  const from = new Int32Array(length).fill(-1);
  const least = Math.round(period / 2);
  const most = Math.round(period * 2);
  const cost = Float32Array.from({ length: most + 1 }, (_, gap) => (gap ? 100 * Math.log(gap / period) ** 2 : 0));
  for (let i = 0; i < length; i++) {
    let best = 0;
    for (let gap = least; gap <= most && gap <= i; gap++) {
      const value = score[i - gap] - cost[gap];
      if (value > best) { best = value; from[i] = i - gap; }
    }
    score[i] = envelope[i] + best;
  }
  let at = Math.max(0, length - 1);
  for (let i = Math.max(0, length - Math.ceil(period * 1.5)); i < length; i++) if (score[i] > score[at]) at = i;
  const beats = [];
  for (; at >= 0; at = from[at]) beats.push(at);
  return beats.reverse();
}

// Most recorded songs keep exactly one tempo. Then an even grid beats following each sound, because
// it can't slip to the off-beat in a quiet part without drums. Returns null if the tempo changes.
function* findGrid(envelope, period, path) {
  const count = Math.floor(envelope.length / period) - 1;
  if (count < 8) return null;
  // Smoothed again, so that a beat between two frames still counts.
  const soft = envelope.map((v, i) => Math.max(v, 0.8 * (envelope[i - 1] || 0), 0.8 * (envelope[i + 1] || 0)));
  const step = 0.5 / count;
  const steps = Math.min(1500, Math.ceil(period * 0.01 / step));
  let best = { sum: -1 };
  for (let k = -steps; k <= steps; k++) {
    const length = period + k * step;
    for (let phase = 0; phase < length; phase++) {
      let sum = 0;
      for (let at = phase + 0.5; at < soft.length; at += length) sum += soft[at | 0];
      if (sum > best.sum) best = { sum, length, phase };
    }
    if (k % 16 === 0) yield 1;
  }
  const followed = path.reduce((sum, frame) => sum + soft[frame], 0);
  if (best.sum < 0.8 * followed) return null;
  const frames = [];
  for (let at = best.phase; at < soft.length; at += best.length) frames.push(at);
  // The exact place, from where the sounds really peak around the grid.
  let off = 0;
  let weight = 0;
  for (const at of frames) {
    for (let i = Math.max(0, Math.round(at) - 3); i <= Math.round(at) + 3 && i < envelope.length; i++) {
      off += envelope[i] * (i - at);
      weight += envelope[i];
    }
  }
  const shift = weight ? off / weight : 0;
  return { frames: frames.map((at) => at + shift), period: best.length };
}

// Evens out the jitter of single beats over a few beats on each side (reach), but still follows a band
// that speeds up or slows down.
function smoothBeats(frames, period, duration, reach) {
  const times = frames.map(frameTime);
  const seconds = period / FRAME_RATE;
  const smooth = times.map((time, i) => {
    const from = Math.max(0, Math.min(i - reach, times.length - 2 * reach - 1));
    const part = times.slice(from, from + 2 * reach + 1);
    if (part.length < 4) return time;
    const middle = (part.length - 1) / 2;
    const average = mean(part);
    let top = 0;
    let bottom = 0;
    part.forEach((t, k) => { top += (k - middle) * (t - average); bottom += (k - middle) ** 2; });
    return average + top / bottom * (i - from - middle);
  });
  if (!smooth.length) smooth.push(0);
  while (smooth[0] - seconds >= 0) smooth.unshift(smooth[0] - seconds);
  while (smooth[smooth.length - 1] + seconds < duration) smooth.push(smooth[smooth.length - 1] + seconds);
  return smooth;
}

// Whether a bar has three or four beats, and which beat is its first: the one where the chord changes
// and new bass comes in.
function findBar(beats, bands, notes) {
  const chords = beats.slice(0, -1).map((time, i) => {
    const chord = new Array(12).fill(0);
    const to = Math.min(notes.length / 12, Math.round(frameAt(beats[i + 1])));
    for (let frame = Math.max(0, Math.round(frameAt(time))); frame < to; frame++) {
      for (let k = 0; k < 12; k++) chord[k] += notes[frame * 12 + k];
    }
    const length = Math.hypot(...chord);
    return chord.map((v) => (length > 1e-6 ? v / length : 0));
  });
  const change = chords.map((chord, i) => (i ? chord.reduce((sum, v, k) => sum + Math.abs(v - chords[i - 1][k]), 0) : 0));
  const bass = chords.map((_, i) => peakAt(bands[0], beats[i]));
  const [usualChange, usualBass] = [mean(change) || 1, mean(bass) || 1];
  const signs = change.map((v, i) => v / usualChange + 0.5 * bass[i] / usualBass);
  const usual = mean(signs);
  const spread = Math.sqrt(mean(signs.map((v) => (v - usual) ** 2))) || 1;
  // How far the best beat of the bar stands out, compared with what chance would give.
  const [four, three] = [4, 3].map((meter) => {
    const sums = new Array(meter).fill(0);
    signs.forEach((v, i) => { sums[i % meter] += v - usual; });
    const best = Math.max(...sums);
    return { meter, bar: sums.indexOf(best), clear: best / spread / Math.sqrt(Math.max(1, signs.length / meter)) };
  });
  return three.clear > four.clear * 1.25 && three.clear > 3 ? three : four;
}

function peakAt(onsets, time) {
  const middle = Math.round(frameAt(time));
  let peak = 0;
  for (let i = Math.max(0, middle - 3); i <= middle + 3 && i < onsets.length; i++) peak = Math.max(peak, onsets[i]);
  return peak;
}

// Yields how far it is, from 0 to 1, so that a page can go on drawing in between.
function* analyseSong(samples) {
  const duration = samples.length / ANALYSIS_RATE;
  const { bands, loudness, notes } = yield* findOnsets(samples);
  const onsets = bands[0].map((low, i) => low + bands[1][i] + 0.6 * bands[2][i]);
  const envelope = toEnvelope(onsets);
  yield 1;
  const period = findPeriod(envelope);
  yield 1;
  const path = followBeats(envelope, period);
  yield 1;
  const grid = yield* findGrid(envelope, period, path);
  const beats = grid ? smoothBeats(grid.frames, grid.period, duration, 8)
    : smoothBeats(path, period, duration, 3);
  const { meter, bar } = findBar(beats, bands, notes);
  return { bpm: 60 * FRAME_RATE / (grid || { period }).period, beats, meter, bar, steady: Boolean(grid), onsets, loudness, duration };
}

// ---------------------------------------------------------------- making a level

const LEFT = 0;
const RIGHT = 1;
const BOMB_ROOM = 0.3;               // seconds between a bomb and the blocks on its side
const DOUBLE_ROOM = 0.32;            // seconds without other blocks around one for both hands
const REST = 0.8;                    // seconds in which a hand can get ready for the same swing again

// Returns what comes at the player, each list in order of time:
// blocks: { time, hand, column, row, angle, double }. The angle is that of the swing: 0 is down,
//   180 is up, and 45 is down and to the right.
// bombs: { time, column, row }, which no saber should touch.
// walls: { from, to, kind }, to keep the head out of. 'left' and 'right' fill that half of the
//   track, and 'high' leaves room only below.
function makeLevel(song, difficulty, { from = 1.5 } = {}) {
  const level = LEVELS[difficulty];
  const times = pickTimes(song, level, from);
  const walls = placeWalls(song, level, times);
  const blocks = placeBlocks(times, level, walls);
  return { blocks, walls, bombs: placeBombs(song, level, blocks, walls) };
}

const WALL_ROOM = 0.35;              // seconds before and after a wall that belong to it, too
const isIn = (wall, time) => time > wall.from - WALL_ROOM && time < wall.to + WALL_ROOM;

// Walls start with a bar and last two beats, never in two bars in a row, so there is time to move back.
function placeWalls({ beats, meter, bar }, level, times) {
  const walls = [];
  if (times.length < 2) return walls;
  const random = createRandom(beats.length * 7 + times.length);
  const end = times[times.length - 1].time - 2;
  let free = times[0].time + 4;      // first some blocks to get going
  for (let beat = bar; beat + 2 < beats.length; beat += meter) {
    const from = beats[beat];
    const to = beats[beat + 2];
    if (from < free || to > end || random() >= level.walls) continue;
    const kinds = ['left', 'right', 'high'].filter((kind) => !walls.length || kind !== walls[walls.length - 1].kind);
    walls.push({ from, to, kind: kinds[Math.floor(random() * kinds.length)] });
    free = to + Math.max(2, 1.5 * (beats[beat + 1] - from) * meter);
  }
  return walls;
}

// Bombs hang where a hand has just left: high after a swing down, low after a swing up. So they
// are only in the way of a saber that does something else than wait for its next block.
function placeBombs({ beats, duration }, level, blocks, walls) {
  const random = createRandom(beats.length * 13 + blocks.length);
  const room = Math.max(BOMB_ROOM, level.handGap * 0.45);
  const bombs = [];
  for (const time of beats) {
    for (const hand of [LEFT, RIGHT]) {
      const chance = random();
      const mine = blocks.filter((block) => block.hand === hand);
      const next = mine.findIndex((block) => block.time > time);
      if (next < 1 || time > duration - 1 || chance >= level.bombs) continue;
      const [before, after] = [mine[next - 1], mine[next]];
      const isDown = (block) => Math.cos(block.angle * Math.PI / 180) > 0;
      if (time - before.time < room || after.time - time < room || isDown(before) === isDown(after)) continue;
      if (walls.some((wall) => isIn(wall, time)) || bombs.some((bomb) => time - bomb.time < 0.9)) continue;
      bombs.push({ time, column: hand === LEFT ? 0 : COLUMNS - 1, row: isDown(before) ? 2 : 0 });
    }
  }
  return bombs;
}

// Players who don't follow a click are never quite on an even beat, so there a block goes to the sound itself.
function toSound(onsets, time) {
  const middle = Math.round(frameAt(time));
  let peak = middle;
  for (let i = Math.max(0, middle - 4); i <= middle + 4 && i < onsets.length; i++) if (onsets[i] > (onsets[peak] || 0)) peak = i;
  return onsets[peak] > 1.5 ? frameTime(peak) : time;
}

function pickTimes({ beats, meter, bar, steady, onsets, loudness, duration }, level, from) {
  const slots = [];
  for (let beat = 0; beat < beats.length - 1; beat++) {
    for (let part = 0; part < level.parts; part++) {
      const even = beats[beat] + (beats[beat + 1] - beats[beat]) * part / level.parts;
      const time = steady ? even : toSound(onsets, even);
      const place = (beat - bar + meter) % meter;
      const weight = part === 0 ? (place === 0 ? 1.4 : 1.2) : part * 2 === level.parts ? 1 : 0.8;
      slots.push({ time, beat, place, part, strength: peakAt(onsets, time) * weight });
    }
  }
  const total = mean(slots.map((slot) => slot.strength));
  const reach = 4 * meter * level.parts;
  const chosen = [];
  const size = meter * level.parts;
  const random = createRandom(slots.length);
  const first = bar * level.parts - size;
  for (let start = first; start < slots.length; start += size) {
    const inBar = slots.slice(Math.max(0, start), Math.max(0, start + size));
    if (!inBar.length) continue;
    // A quiet part gets fewer blocks than a loud one, but is still compared with itself.
    const around = mean(slots.slice(Math.max(0, start - reach), start + size + reach).map((slot) => slot.strength));
    const usual = (around + total) / 2;
    const [a, b] = [inBar[0].time, inBar[inBar.length - 1].time].map((time) => Math.max(0, Math.round(frameAt(time))));
    const loud = mean(loudness.slice(a, b + 1));
    if (loud < 0.05) continue;
    const budget = Math.round(meter * level.perBeat * Math.max(0.4, Math.min(1.3, loud)));
    const picked = [];
    for (const slot of [...inBar].sort((x, y) => y.strength - x.strength || x.time - y.time)) {
      if (picked.length >= budget || slot.strength < 0.45 * usual || slot.strength <= 0) break;
      if (slot.time < from || slot.time > duration - 0.5) continue;
      const near = (other) => Math.abs(other.time - slot.time) < level.gap;
      if (picked.some(near) || chosen.slice(-size).some(near)) continue;
      picked.push({ ...slot, accent: slot.strength / usual });
    }
    // The strongest hit of a bar can be for both hands, with room around it to get ready.
    const top = picked[0];
    if (random() < level.doubles && top && top.accent > 1.2 && top.part === 0) {
      const crowds = (other) => other !== top && Math.abs(other.time - top.time) < DOUBLE_ROOM;
      if (!chosen.slice(-size).some(crowds)) {
        top.double = true;
        picked.splice(0, picked.length, ...picked.filter((other) => !crowds(other)));
      }
    }
    // The bar before may have ended in a double, which needs its room too.
    const doubles = chosen.slice(-size).filter((slot) => slot.double);
    chosen.push(...picked.filter((slot) => !doubles.some((other) => slot.time - other.time < DOUBLE_ROOM)).sort((x, y) => x.time - y.time));
  }
  return chosen;
}

function placeBlocks(times, level, walls) {
  const blocks = [];
  const hands = [LEFT, RIGHT].map(() => ({ time: -10, up: true, column: 0 })); // up: the saber is up
  let last = LEFT;
  let bar = null;
  let random = null;

  const add = (hand, time, column, row, tilt, double) => {
    const state = hands[hand];
    const side = hand === LEFT ? -1 : 1;
    const down = state.up;
    // A slanted swing goes outwards when it goes down, and comes back inwards when it goes up.
    const angle = down ? side * tilt : 180 + side * tilt;
    blocks.push({ time, hand, column: hand === LEFT ? column : COLUMNS - 1 - column, row, angle: (angle + 360) % 360, double });
    Object.assign(state, { time, up: !down, column });
  };
  // Never the middle row in the middle columns, where a block hides those behind it.
  const pickRow = (down, column) => {
    if (column === 1) return down ? 0 : 2;
    return random() < 0.4 ? 1 : down ? 0 : 2;
  };

  times.forEach((slot, i) => {
    // Bars with the same rhythm start from the same seed, so a repeated phrase looks repeated.
    const start = slot.beat - slot.place;               // the first beat of this bar
    if (start !== bar) {
      bar = start;
      let shape = 17;
      for (let k = i; k < times.length && times[k].beat - times[k].place === start; k++) {
        shape = Math.imul(shape, 31) + times[k].place * 4 + times[k].part;
      }
      random = createRandom(shape);
    }
    for (const state of hands) if (slot.time - state.time > 1.6) state.up = true; // time to raise it again
    const tilt = random() < level.diagonals ? 45 : 0;
    const column = random() < 0.5 ? 0 : 1;
    const wall = walls.find((other) => isIn(other, slot.time));
    if (wall) {
      // Beside a wall only the free half is used. Under one there are no high blocks.
      const free = wall.kind === 'left' ? [RIGHT] : wall.kind === 'right' ? [LEFT] : [1 - last, last];
      const hand = free.find((side) => slot.time - hands[side].time >= level.handGap);
      if (hand === undefined) return;
      const down = hands[hand].up;
      if (wall.kind === 'high') add(hand, slot.time, 0, down ? 0 : 1, 0, false);
      else add(hand, slot.time, column, pickRow(down, column), tilt, false);
      last = hand;
      return;
    }
    const isLevel = () => hands[LEFT].up === hands[RIGHT].up;
    if (slot.double) {
      // Both hands must be on the same side. After a short rest there is time to raise one.
      if (!isLevel() && hands.every((state) => state.up || slot.time - state.time >= REST)) hands[LEFT].up = hands[RIGHT].up = true;
      if (isLevel() && hands.every((state) => slot.time - state.time >= level.handGap)) {
        const row = pickRow(hands[LEFT].up, column);
        // Slanted swings side by side in the middle would start inside each other.
        const slant = column === 0 ? tilt : 0;
        add(LEFT, slot.time, column, row, slant, true);
        add(RIGHT, slot.time, column, row, slant, true);
        return;
      }
    }
    // Leave out the block before a double if it would put the hands on different sides. The short
    // silence also makes the double stand out.
    const next = times[i + 1];
    if (next && next.double && isLevel() && next.time - slot.time < REST) return;
    let hand = 1 - last;
    const again = slot.time - hands[last].time >= level.handGap && random() < 0.15;
    if (again) hand = last;
    if (slot.time - hands[hand].time < level.handGap) hand = 1 - hand;
    if (slot.time - hands[hand].time < level.handGap) return;   // neither hand would make it
    add(hand, slot.time, column, pickRow(hands[hand].up, column), tilt, false);
    last = hand;
  });
  return blocks;
}

// ---------------------------------------------------------------- keeping score

const multiplierFor = (combo) => (combo >= 30 ? 8 : combo >= 14 ? 4 : combo >= 5 ? 2 : 1);

// Without a level nobody can fail. With one, energy runs out and comes back as that level says.
function createScore(blocks, level = null) {
  let best = 0;                      // what a perfect round would have earned
  for (let i = 1; i <= blocks; i++) best += 100 * multiplierFor(i);
  return {
    points: 0, combo: 0, longest: 0, cut: 0, bad: 0, missed: 0, bombs: 0, walls: 0, energy: 0.6, over: false,
    // quality from 0 to 1: how well the swing follows the arrow through the middle.
    hit(quality) {
      this.combo += 1;
      this.cut += 1;
      this.longest = Math.max(this.longest, this.combo);
      this.points += Math.round((60 + 40 * quality) * multiplierFor(this.combo));
      if (level) this.energy = Math.min(1, this.energy + level.gain);
    },
    fail(kind) {                     // 'bad', 'missed', 'bombs' or 'walls'
      this[kind] += 1;
      this.combo = 0;
      this.drain(1);
    },
    drain(times) {
      if (level) this.energy = Math.max(0, this.energy - level.lose * times);
      if (this.energy < 1e-9) this.over = true; // a cut in the same moment doesn't undo it
    },
    share() { return best ? this.points / best : 0; },
    stars() { const s = this.share(); return s > 0.8 ? 3 : s > 0.5 ? 2 : 1; },
  };
}

if (typeof module !== 'undefined') {
  module.exports = { ANALYSIS_RATE, COLUMNS, ROWS, LEVELS, createRandom, analyseSong, makeLevel, createScore, multiplierFor };
}
