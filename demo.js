'use strict';
// The song that comes with the game, made of plain waves, so that there is something to play at once.

const DEMO_BPM = 124;
const DEMO_BARS = 32;
const DEMO_START = 1;                // seconds before the first beat

function* createDemoSong(rate) {
  const beat = 60 / DEMO_BPM;
  const out = new Float32Array(Math.ceil((DEMO_START + DEMO_BARS * 4 * beat + 2) * rate));
  const note = (n) => 440 * 2 ** ((n - 69) / 12);
  const at = (bar, beats) => DEMO_START + (bar * 4 + beats) * beat;
  let noiseState = 1;
  const noise = () => { noiseState = (Math.imul(noiseState, 1103515245) + 12345) | 0; return noiseState / 2147483648; };
  const add = (time, length, sample) => {
    const start = Math.round(time * rate);
    const count = Math.min(Math.round(length * rate), out.length - start);
    for (let i = 0; i < count; i++) out[start + i] += sample(i / rate) * Math.min(1, (count - i) / (0.005 * rate));
  };
  const saw = (phase) => 2 * (phase - Math.floor(phase + 0.5));

  const kick = (time) => add(time, 0.28, (t) => 0.85 * Math.exp(-t * 13) * Math.sin(2 * Math.PI * (48 * t + 9 * (1 - Math.exp(-t * 32)) / 2)));
  const snare = (time) => add(time, 0.2, (t) => Math.exp(-t * 22) * (0.32 * noise() + 0.22 * Math.sin(2 * Math.PI * 190 * t)));
  const hat = (time, volume) => { let old = 0; add(time, 0.06, (t) => { const n = noise(); const high = n - old; old = n; return volume * Math.exp(-t * 70) * high; }); };
  const bass = (time, n) => add(time, beat * 0.45, (t) => 0.3 * Math.exp(-t * 5) * (Math.sin(2 * Math.PI * note(n) * t) + 0.35 * saw(note(n) * t)));
  const pluck = (time, n, volume) => add(time, 0.32, (t) => volume * Math.exp(-t * 11) * (saw(note(n) * t) * 0.5 + Math.sin(2 * Math.PI * note(n) * t)));
  const pad = (time, notes) => add(time, beat * 4, (t) => 0.035 * Math.min(1, t * 3) * notes.reduce((sum, n) => sum + saw(note(n) * t) + saw(note(n) * 1.004 * t), 0) * 0.5);

  const chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]; // Am F C G
  const tune = [0, 1, 2, 1, 3, 2, 1, 2];
  for (let bar = 0; bar < DEMO_BARS; bar++) {
    const chord = chords[bar % 4];
    const calm = bar >= 16 && bar < 20;
    const full = bar >= 8 && !calm;
    pad(at(bar, 0), chord);
    for (let step = 0; step < 16; step++) {
      const time = at(bar, step / 4);
      if (step % 4 === 0 && !calm) kick(time);
      if (step % 8 === 4 && bar >= 4 && !calm) snare(time);
      if (bar >= 2 && (full || step % 2 === 0)) hat(time, step % 4 === 2 ? 0.2 : 0.08);
      if (step % 4 !== 0 && step % 2 === 0 && bar >= 4) bass(time, chord[0] - 24);
      if (step % 2 === 0 && (bar >= 4 || bar % 2 === 1)) {
        const k = tune[(step / 2 + (bar % 8 === 7 ? 3 : 0)) % 8];
        pluck(time, (k === 3 ? chord[0] + 12 : chord[k]) + 12, full ? 0.17 : 0.13);
      }
      if (full && bar % 4 === 3 && step >= 12) snare(time);
    }
    yield bar / DEMO_BARS;
  }
  add(at(DEMO_BARS, 0), 1.8, (t) => 0.2 * Math.exp(-t * 2) * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 110 * t)));
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] * 0.9);
  return out;
}

if (typeof module !== 'undefined') module.exports = { DEMO_BPM, DEMO_BARS, DEMO_START, createDemoSong };
