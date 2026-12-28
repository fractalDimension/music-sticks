'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { ANALYSIS_RATE, LEVELS, createRandom, analyseSong, songIntensity, makeLevel, createScore } = require('../beats.js');
const { SEQUENCES, RELAX, readSteps, createMove, canSwing, swing } = require('../moves.js');
const { DEMO_BPM, DEMO_START, createDemoSong } = require('../demo.js');

const finish = (steps) => { let step; do step = steps.next(); while (!step.done); return step.value; };

// Drums at given times: a low one on each beat, a noisy one on every second, over a steady chord.
function drums(times, length, seed = 1) {
  const random = createRandom(seed);
  const samples = new Float32Array(length * ANALYSIS_RATE);
  for (let i = 0; i < samples.length; i++) samples[i] = 0.05 * Math.sin(i * 0.06) + 0.05 * Math.sin(i * 0.09) + 0.01 * (random() - 0.5);
  times.forEach((time, k) => {
    const start = Math.round(time * ANALYSIS_RATE);
    for (let i = 0; i < 4000 && start + i < samples.length; i++) {
      const t = i / ANALYSIS_RATE;
      samples[start + i] += 0.6 * Math.exp(-t * 20) * Math.sin(2 * Math.PI * 60 * t) + (k % 2 ? 0.4 : 0.1) * Math.exp(-t * 40) * (random() * 2 - 1);
    }
  });
  return samples;
}
const steady = (bpm, first, length) => Array.from({ length: Math.floor((length - first) * bpm / 60) }, (_, i) => first + i * 60 / bpm);

// The distances from each true beat to the nearest one found, in seconds, with their sign.
const errors = (truth, found) => truth.map((time) => found.reduce((best, beat) => (Math.abs(beat - time) < Math.abs(best) ? beat - time : best), Infinity));
const middle = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];

for (const bpm of [80, 95, 110, 124, 128.5, 140, 150]) {
  test(`finds the beat at ${bpm} beats a minute`, () => {
    const truth = steady(bpm, 0.73, 40);
    const song = finish(analyseSong(drums(truth, 40)));
    assert.ok(Math.abs(song.bpm - bpm) < 0.7, `found ${song.bpm}`);
    const off = errors(truth.slice(4, -4), song.beats);
    assert.ok(Math.abs(middle(off)) < 0.01, `usually off by ${middle(off)}`);
    assert.ok(Math.max(...off.map(Math.abs)) < 0.025, `at most off by ${Math.max(...off.map(Math.abs))}`);
  });
}

test('follows a band that speeds up', () => {
  const truth = [0.5];
  while (truth[truth.length - 1] < 58) truth.push(truth[truth.length - 1] + 60 / (110 + truth[truth.length - 1] / 6));
  const song = finish(analyseSong(drums(truth, 60)));
  const off = errors(truth.slice(4, -4), song.beats).map(Math.abs);
  assert.ok(off.filter((x) => x < 0.04).length > off.length * 0.95, `off by ${Math.max(...off)}`);
});

test('hears a waltz as three beats to the bar', () => {
  const beat = 60 / 150;
  const samples = new Float32Array(30 * ANALYSIS_RATE);
  const tone = (time, length, hz, volume) => {
    for (let i = 0; i < length * ANALYSIS_RATE; i++) {
      const at = Math.round(time * ANALYSIS_RATE) + i;
      if (at < samples.length) samples[at] += volume * Math.exp(-i / ANALYSIS_RATE * 6) * Math.sin(2 * Math.PI * hz * i / ANALYSIS_RATE);
    }
  };
  const chords = [[440, 554, 659], [494, 587, 740], [415, 494, 659], [440, 554, 659]];
  for (let k = 0; k * beat < 29; k++) {
    if (k % 3 === 0) tone(0.5 + k * beat, beat, 70, 0.5);
    for (const hz of chords[Math.floor(k / 3) % 4]) tone(0.5 + k * beat, beat, hz, 0.12);
  }
  const song = finish(analyseSong(samples));
  assert.equal(song.meter, 3);
  const bars = (song.beats[song.bar] - 0.5) / (3 * beat);
  assert.ok(Math.abs(bars - Math.round(bars)) < 0.05, `the bar starts ${bars} bars in`);
});

test('puts blocks on the sound when the players do not keep an even beat', () => {
  const random = createRandom(5);
  const truth = [0.5];
  while (truth[truth.length - 1] < 58) truth.push(truth[truth.length - 1] + 60 / (112 + 14 * Math.sin(truth[truth.length - 1] / 5)) + 0.03 * (random() - 0.5));
  const song = finish(analyseSong(drums(truth, 60)));
  assert.equal(song.steady, false);
  const off = makeLevel(song, 'easy').blocks.map((block) => Math.min(...truth.map((time) => Math.abs(time - block.time))));
  assert.ok(off.filter((x) => x < 0.02).length > off.length * 0.9, `${off.filter((x) => x < 0.02).length} of ${off.length} on a sound`);
});

const demo = finish(analyseSong(finish(createDemoSong(ANALYSIS_RATE))));

test('finds the beat and the bars of the song that comes with the game', () => {
  assert.ok(Math.abs(demo.bpm - DEMO_BPM) < 0.5, `found ${demo.bpm}`);
  const truth = Array.from({ length: 120 }, (_, i) => DEMO_START + i * 60 / DEMO_BPM);
  const off = errors(truth, demo.beats);
  assert.ok(Math.max(...off.map(Math.abs)) < 0.025, `at most off by ${Math.max(...off.map(Math.abs))}`);
  const bar = demo.beats[demo.bar] - DEMO_START;
  const bars = bar / (240 / DEMO_BPM);
  assert.ok(Math.abs(bars - Math.round(bars)) < 0.05, `the bar starts ${bars} bars in`);
});

const songs = [demo];
for (let seed = 1; seed <= 12; seed++) {
  const random = createRandom(seed);
  const truth = steady(75 + random() * 100, 0.5, 30).flatMap((time) => (random() < 0.4 ? [time, time + 0.21] : random() < 0.1 ? [] : [time]));
  songs.push(finish(analyseSong(drums(truth, 30, seed))));
}

for (const [name, level] of Object.entries(LEVELS)) {
  test(`${name} levels can be played`, () => {
    for (const song of songs) {
      const { blocks, bombs, walls } = makeLevel(song, name);
      assert.ok(blocks.length > 10, `only ${blocks.length} blocks`);
      // Every swing starts where the last one of that arm ended, in time, and never through the other arm.
      let arms = [0, 1].map(() => ({ time: -10, angle: 180, end: { x: 0, y: 0 } }));
      const times = [...new Set(blocks.map(({ time }) => time))];
      times.forEach((time, i) => {
        const step = blocks.filter((block) => block.time === time).map((block) => createMove(block.hand, block.column, block.row, block.angle));
        assert.ok(canSwing(step, time, arms, level), `no arm can do ${JSON.stringify(blocks.filter((block) => block.time === time))}`);
        if (i) assert.ok(time - times[i - 1] >= level.quick - 1e-9, 'time between two blocks');
        arms = swing(step, time, arms);
      });
      for (const block of blocks) {
        if (name === 'easy') assert.ok(block.angle % 180 === 0 && (block.hand === 0 ? block.column < 2 : block.column > 1), 'easy is up and down, each hand on its side');
        assert.ok(block.row !== 1 || block.column === 0 || block.column === 3, 'nothing blocks the view');
        assert.ok(block.time >= 1.5 && block.time < song.duration);
        const wall = walls.find(({ from, to }) => block.time > from - 0.3 && block.time < to + 0.3);
        if (wall && wall.kind === 'high') assert.ok(block.row < 2, 'no block inside a high wall');
        else if (wall) assert.ok(wall.kind === 'left' ? block.hand === 1 && block.column > 1 : block.hand === 0 && block.column < 2, 'no block inside a wall');
      }
      walls.forEach((wall, i) => {
        assert.ok(wall.from < wall.to);
        if (i) assert.ok(wall.from - walls[i - 1].to >= 1.9, 'time to move back');
      });
      for (const bomb of bombs) {
        assert.ok(!walls.some(({ from, to }) => bomb.time > from - 0.3 && bomb.time < to + 0.3), 'no bomb at a wall');
        for (const block of blocks) {
          if ((block.column < 2) === (bomb.column < 2)) assert.ok(Math.abs(block.time - bomb.time) >= 0.3, 'room to swing');
        }
      }
    }
  });
}

test('harder levels have more blocks, and the same song gives the same level', () => {
  const count = (name) => makeLevel(demo, name).blocks.length;
  assert.ok(count('easy') < count('medium') && count('medium') < count('hard'));
  assert.deepEqual(makeLevel(demo, 'hard'), makeLevel(demo, 'hard'));
});

test('silence and very short sounds give no blocks and no errors', () => {
  for (const seconds of [0, 0.01, 0.5, 20]) {
    const song = finish(analyseSong(new Float32Array(seconds * ANALYSIS_RATE)));
    for (const name of Object.keys(LEVELS)) assert.deepEqual(makeLevel(song, name), { blocks: [], bombs: [], walls: [] });
  }
});

test('a perfect round scores 100 percent, and a miss ends the streak', () => {
  const score = createScore(50);
  for (let i = 0; i < 50; i++) score.hit(1);
  assert.equal(score.share(), 1);
  assert.equal(score.stars(), 3);
  score.fail('missed');
  assert.deepEqual([score.combo, score.longest, score.missed], [0, 50, 1]);
});

test('changing the difficulty in the middle of a song keeps the score fair', () => {
  const score = createScore(100, LEVELS.hard);
  for (let i = 0; i < 40; i++) score.hit(1);
  score.change(60, LEVELS.easy);     // 20 more blocks on easy
  for (let i = 0; i < 20; i++) score.hit(1);
  assert.equal(score.share(), 1);
  const { energy } = score;
  score.fail('missed');
  assert.ok(Math.abs(energy - score.energy - LEVELS.easy.lose) < 1e-9);
});

test('energy only runs out when failing is allowed', () => {
  const safe = createScore(50);
  const risky = createScore(50, LEVELS.hard);
  for (let i = 0; i < 20; i++) { safe.fail('missed'); risky.fail('bombs'); }
  risky.hit(1);
  assert.deepEqual([safe.over, risky.over], [false, true]);
  const saved = createScore(50, LEVELS.easy);
  for (let i = 0; i < 100; i++) { saved.fail('missed'); saved.hit(1); saved.hit(1); }
  assert.equal(saved.over, false);
});

test('the included song has walls and bombs', () => {
  for (const name of ['medium', 'hard']) {
    const { bombs, walls } = makeLevel(demo, name);
    assert.ok(bombs.length > 1 && walls.length > 1, `${bombs.length} bombs, ${walls.length} walls`);
  }
});

test('levels are more than the main beat', () => {
  for (const name of ['easy', 'medium', 'hard']) {
    const { blocks } = makeLevel(demo, name);
    const between = blocks.filter(({ time }) => Math.min(...demo.beats.map((beat) => Math.abs(beat - time))) > 0.05);
    assert.ok(between.length > blocks.length * 0.2, `${between.length} of ${blocks.length} between the beats`);
    const times = [...new Set(blocks.map(({ time }) => time))];
    const quick = times.filter((time, i) => i > 1 && time - times[i - 2] < 0.55);
    if (name !== 'easy') assert.ok(quick.length > 3, `${quick.length} times three in quick succession`);
  }
});

test('triplets are heard as thirds of a beat', () => {
  const truth = Array.from({ length: 200 }, (_, i) => 0.5 + i * 0.2);
  const samples = drums(truth, 41);
  // Every third one is much stronger, so that the beat is 0.6 s.
  truth.forEach((time, i) => { if (i % 3) return; for (let k = 0; k < 4000; k++) { const at = Math.round(time * ANALYSIS_RATE) + k; if (at < samples.length) samples[at] += 1.2 * Math.exp(-k / 1500) * Math.sin(k * 0.02); } });
  const song = finish(analyseSong(samples));
  const { blocks } = makeLevel(song, 'medium');
  const off = blocks.map((block) => Math.min(...truth.map((time) => Math.abs(time - block.time))));
  assert.ok(off.filter((x) => x < 0.03).length > off.length * 0.95, `${off.filter((x) => x < 0.03).length} of ${off.length} on a sound`);
});

test('the page asks for the files of this version', () => {
  const read = (name) => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', name), 'utf8');
  const [, version] = read('game.js').match(/const VERSION = '([\d.]+)'/);
  for (const name of ['moves', 'beats', 'demo', 'songs', 'sky', 'game']) assert.ok(read('index.html').includes(`src="${name}.js?v=${version}"`), name);
});

test('intensity is low in the calm part of the included song, and high in the full parts', () => {
  const intensity = songIntensity(demo);
  const at = (bar) => intensity[Math.round((DEMO_START + bar * 240 / DEMO_BPM) * 10)];
  assert.ok(intensity.every((value) => value >= 0 && value <= 1));
  assert.ok(at(18) < 0.3 && at(12) > 0.6 && at(26) > 0.6, `${at(18)}, ${at(12)}, ${at(26)}`);
  assert.deepEqual([...songIntensity(finish(analyseSong(new Float32Array(100))))], [0]);
});

test('every sequence flows, also around and in a mirror', () => {
  for (const { name, steps, loop } of SEQUENCES) {
    for (const mirror of [false, true]) {
      const once = readSteps(steps, mirror);
      let arms = [0, 1].map(() => ({ time: -10, angle: 180, end: { x: 0, y: 0 } }));
      (loop ? [...once, ...once] : once).forEach((step, i) => {
        assert.ok(canSwing(step, i * 0.4, arms, LEVELS.hard), `${name} stops at step ${i}`);
        for (const { row, column } of step) assert.ok(row !== 1 || column % 3 === 0, `${name} blocks the view`);
        arms = swing(step, i * 0.4, arms);
      });
    }
  }
  const crossed = readSteps('L1l2+R0l2', false)[0];
  assert.ok(!canSwing(crossed, 0, [0, 1].map(() => ({ time: -RELAX })), LEVELS.hard), 'arms at the same height never cross');
});

test('levels chain many sequences, and harder ones reach to the other side', () => {
  const reaching = (name) => makeLevel(demo, name).blocks.filter(({ hand, column }) => (hand ? column < 2 : column > 1)).length;
  assert.equal(reaching('easy'), 0);
  assert.ok(reaching('hard') > 20 && reaching('hard') > 2 * reaching('medium'), `${reaching('medium')}, ${reaching('hard')}`);
  for (const name of Object.keys(LEVELS)) {
    const { blocks } = makeLevel(demo, name);
    assert.ok(new Set(blocks.map((block) => block.name)).size > (name === 'easy' ? 5 : 7));
    assert.ok(blocks.filter((block) => block.name === 'single').length < blocks.length * 0.12);
  }
});
