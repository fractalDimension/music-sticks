'use strict';
// How the arms move: a list of short sequences that feel good one after the other, and the choice of
// the ones that fit a song. A sequence says nothing about time. It goes on whatever sounds come next,
// as long as arms can do it that fast, so that all of them work in any song.

// Metres at the place where blocks are cut. game.js puts the blocks there, too.
const COLUMN_WIDTH = 0.5;
const ROW_HEIGHT = 0.38;
const FOLLOW = 0.35;                 // how far a swing starts before a block and goes on after it
const RELAX = 1.2;                   // seconds after which an arm can start anywhere again

// One word for each block: the hand, the column from 0 to 3, the row (high, middle or low), and the way
// of the swing as on a number pad (2 is down, 9 is up and to the right). A + joins blocks cut at once.
// Every sequence is also used in a mirror. Loops go around, so they can start at any of their steps.
// more: how much likelier one is, because arms can do it only where there is time.
// Kind 1 stays on each hand's own side, 2 leans and sways, and 3 reaches far over to the other side.
const SEQUENCES = [
  // Kind 1: down and up
  { name: 'march', kind: 1, loop: true, steps: 'R2l2 L1l2 R2h8 L1h8' },
  { name: 'wide march', kind: 1, loop: true, steps: 'R3m2 L0m2 R3h8 L0h8' },
  { name: 'step out', kind: 1, loop: true, steps: 'R2l2 L1l2 R3h8 L0h8' },
  { name: 'question and answer', kind: 1, loop: true, steps: 'R3l2 R2h8 L0l2 L1h8' },
  { name: 'pump', kind: 1, loop: true, steps: 'R3l2 R3h8' },
  { name: 'jump', kind: 1, loop: true, steps: 'L1l2+R2l2 L0h8+R3h8' },
  { name: 'land and wave', kind: 1, loop: true, steps: 'L0l2+R3l2 R2h8 L1h8' },
  { name: 'seesaw', kind: 1, loop: true, steps: 'R3l2 L0h8 R3m8 L0m2' },
  // Kind 2: slanted and level swings, both arms to one side, and small reaches
  { name: 'paddle', kind: 2, loop: true, steps: 'R3l3 L0l1 R3h7 L0h9' },
  { name: 'weave', kind: 2, loop: true, steps: 'R2l1 L1l3 R3h9 L0h7' },
  { name: 'sway', kind: 2, loop: true, steps: 'R3l3 L1l3 R2h7 L0h7' },
  { name: 'tide', kind: 2, loop: true, steps: 'L0l1+R1l1 L2h9+R3h9' },
  { name: 'flower', kind: 2, loop: true, steps: 'L1l1+R2l3 L0h9+R3h7' },
  { name: 'clap', kind: 2, loop: true, steps: 'L0m6+R3m4 L0m4+R3m6' },
  { name: 'figure eight', kind: 2, loop: true, steps: 'R3l3 R3h8 R2l1 R2h8' },
  { name: 'curtains', kind: 2, loop: true, steps: 'R3m6 L0m4 R3m4 L0m6' },
  { name: 'reach under', kind: 2, more: 0.7, loop: true, steps: 'L0h8 R1l1 R2h9 L0l2' },
  { name: 'reach over', kind: 2, more: 0.7, loop: true, steps: 'L0l2 R1h1 R3h9 L0m8' },
  { name: 'tower', kind: 2, steps: 'R3m2+R3l2 L0l2 R3m8+R3h8 L0h8' },
  { name: 'slash', kind: 2, steps: 'R2h3+R3m3 L1l3 R3h7 L0h7' },
  // Kind 3: far reaches, always with the other arm out of the way, high or low
  { name: 'wave', kind: 3, loop: true, steps: 'R3l3 L2l3 R1h7 L0h7' },
  { name: 'scissors', kind: 3, loop: true, steps: 'L2l3 R1h1 R3h9 L0h7' },
  { name: 'far under', kind: 3, more: 0.6, loop: true, steps: 'L0h8 R0l1 R2h9 L0l2' },
  { name: 'far over', kind: 3, more: 0.6, loop: true, steps: 'L0l2 R0h4 R2h6 L0m8' },
  { name: 'broom', kind: 3, steps: 'L0l2 R2h4+R1h4 R1h6+R2h6 L0h8' },
  { name: 'circle', kind: 3, more: 0.4, loop: true, steps: 'R2h4 R1l2 R2l6 R3m8' },
  { name: 'big tide', kind: 3, loop: true, steps: 'L0l1+R1l1 L0h9 R3h9 L2l3+R3l3 R3h7 L0h7' },
  { name: 'lunge', kind: 3, steps: 'L0h8 R2l1+R1l1 R2h9 L1l3 L0h7' },
  // Beside or under a wall
  { name: 'one arm', kind: 1, wall: true, loop: true, steps: 'R2l2 R3m8' },
  { name: 'one arm out', kind: 2, wall: true, loop: true, steps: 'R3l3 R3m7' },
  { name: 'one arm level', kind: 2, wall: true, loop: true, steps: 'R3m6 R3m4' },
  { name: 'crouch', kind: 1, wall: true, loop: true, steps: 'R2l2 L1l2 R3m8 L0m8' },
  { name: 'low paddle', kind: 2, wall: true, loop: true, steps: 'R3l3 L0l1 R3m7 L0m9' },
];
const ANGLES = { 1: 315, 2: 0, 3: 45, 4: 270, 6: 90, 7: 225, 8: 180, 9: 135 };
const MIRRORED = { 1: 3, 2: 2, 3: 1, 4: 6, 6: 4, 7: 9, 8: 8, 9: 7 };

// Where a block is, and where its swing begins and ends.
function createMove(hand, column, row, angle) {
  const [x, y] = [(column - 1.5) * COLUMN_WIDTH, row * ROW_HEIGHT];
  const [dx, dy] = [Math.sin(angle * Math.PI / 180) * FOLLOW, -Math.cos(angle * Math.PI / 180) * FOLLOW];
  return { hand, column, row, angle, x, y, start: { x: x - dx, y: y - dy }, end: { x: x + dx, y: y + dy } };
}
// The steps of a sequence, each a list of moves.
function readSteps(steps, mirror) {
  return steps.split(' ').map((step) => step.split('+').map((word) => {
    const [side, column, row, way] = word;
    const hand = (side === 'R') !== mirror ? 1 : 0;
    return createMove(hand, mirror ? 3 - column : Number(column), 'lmh'.indexOf(row), ANGLES[mirror ? MIRRORED[way] : way]);
  }));
}
const isBoth = (step) => step.some(({ hand }) => hand !== step[0].hand);

const VARIANTS = SEQUENCES.flatMap((sequence) => [false, true].flatMap((mirror) => {
  const steps = readSteps(sequence.steps, mirror);
  // A loop goes around twice, so that it is felt before something else comes.
  const turns = sequence.loop ? steps.map((_, i) => [...steps.slice(i), ...steps, ...steps.slice(0, i)]) : [steps];
  return turns.map((turned, shift) => ({ ...sequence, mirror, shift, length: steps.length, steps: turned }));
}));
// Single swings, for sounds that no sequence fits.
const SINGLES = [0, 1].flatMap((hand) => (hand ? [2, 3] : [0, 1]).flatMap((column) => [0, 1, 2]
  .filter((row) => row !== 1 || column % 3 === 0)
  .flatMap((row) => [0, 180, 45, 315, 135, 225].map((angle) => ({ name: 'single', kind: angle % 180 ? 2 : 1, length: 1, steps: [[createMove(hand, column, row, angle)]] })))));

const turnBetween = (a, b) => Math.abs((a - b + 540) % 360 - 180);

// Can the arms do this step now? arms holds the last swing of each: { time, angle, end }.
function canSwing(step, time, arms, level) {
  for (const hand of [0, 1]) {
    const mine = step.filter((move) => move.hand === hand);
    if (!mine.length) continue;
    const [first, last] = [mine[0], mine[mine.length - 1]];
    const arm = arms[hand];
    const pause = time - arm.time;
    if (pause < level.handGap) return false;
    if (pause < RELAX) {
      // A swing goes back about the way that the last one came.
      if (turnBetween(first.angle, arm.angle + 180) > (pause < 0.3 ? 50 : 95)) return false;
      const way = Math.hypot(first.start.x - arm.end.x, first.start.y - arm.end.y) + Math.hypot(last.end.x - first.start.x, last.end.y - first.start.y);
      if (way > level.reach * pause) return false;
    }
    // Arms may only cross with one of them well above the other.
    const theirs = step.find((move) => move.hand !== hand);
    const other = theirs || (time - arms[1 - hand].time < RELAX ? arms[1 - hand].end : null);
    if (!other) continue;
    for (const move of mine) {
      const apart = hand ? move.x - other.x : other.x - move.x;
      if (apart < 0.2 && Math.abs(move.y - other.y) < 0.45) return false;
    }
  }
  return true;
}
function swing(step, time, arms) {
  const after = [...arms];
  for (const move of step) after[move.hand] = { time, angle: move.angle, end: move.end };
  return after;
}

// Gives each time its blocks. times: { time, beat, place, part, accent, double }, in order.
// wallAt(time) says which kind of wall is there, if any.
function placeBlocks(times, level, random, wallAt) {
  const blocks = [];
  let arms = [0, 1].map(() => ({ time: -10, angle: 180, end: { x: 0, y: 0 } }));
  const recent = [];                 // the last sequences, the newest first
  const known = new Map();           // what a rhythm got when it was heard before
  const rhythm = (i) => {
    let key = `${times[i].place}`;
    for (let k = i; k < Math.min(times.length, i + 5); k++) key += ` ${Math.round((times[k].beat - times[i].beat + times[k].part) * 12)}`;
    return key;
  };
  const allowed = (step, kind) => step.every((move) => {
    if (!kind) return true;
    if (kind === 'high') return move.row < 2;
    return kind === 'left' ? move.hand === 1 && move.column > 1 : move.hand === 0 && move.column < 2;
  });

  // How many steps of a sequence fit from here on, and how well.
  const tryOut = (variant, i) => {
    let now = arms;
    let match = 0;
    let count = 0;
    while (count < variant.steps.length && i + count < times.length) {
      const slot = times[i + count];
      const step = variant.steps[count];
      const both = isBoth(step);
      // Strong sounds are for both hands. A weak one gets both only within a sequence that does so.
      if (both && !slot.double && slot.accent < 0.9) break;
      if (slot.double && !both && count > 0) break; // a new sequence can start with both
      const kind = wallAt(slot.time);
      if (!allowed(step, kind) || Boolean(variant.wall) !== Boolean(kind) && variant.name !== 'single') break;
      if (!canSwing(step, slot.time, now, level)) break;
      match += slot.double ? (both ? 1.5 : -1.5) : both ? level.doubles - 0.7 : step.length > 1 ? (slot.accent > 1.1 ? 0.6 : -0.6) : 0;
      now = swing(step, slot.time, now);
      count += 1;
    }
    return { count, match, now };
  };

  let i = 0;
  while (i < times.length) {
    const key = rhythm(i);
    const before = known.get(key);
    let best = null;
    const consider = (variant) => {
      const weight = level.kinds[variant.kind - 1];
      if (!weight) return;
      const { count, match, now } = tryOut(variant, i);
      if (!count || (variant.length > 1 && count < Math.min(3, variant.length))) return;
      let score = (variant.more || 0) + weight + 0.22 * Math.min(count, 8) + match + 1.6 * random();
      if (count >= variant.length) score += 0.5;
      const next = times[i + count];
      if (!next || next.place === 0 && next.part === 0) score += 0.4; // ends with the bar
      if (before && before.name === variant.name) score += before.shift === variant.shift && before.mirror === variant.mirror ? 2 : 1;
      const [last] = recent;
      // The other arm answers once, and then something else comes.
      if (last && last.name === variant.name) score += last.mirror !== variant.mirror && !(recent[1] && recent[1].name === last.name) ? 0.9 : -2.5;
      else if (recent.slice(1, 5).some((other) => other.name === variant.name)) score -= 0.9;
      if (!best || score > best.score) best = { score, variant, count, now };
    };
    for (const variant of VARIANTS) consider(variant);
    if (!best) for (const variant of SINGLES) consider(variant);
    if (!best) { i += 1; continue; }  // no arm would make it in time

    const { variant, count, now } = best;
    for (let k = 0; k < count; k++) {
      const step = variant.steps[k];
      const both = isBoth(step);
      for (const { hand, column, row, angle } of step) {
        blocks.push({ time: times[i + k].time, hand, column, row, angle, double: both, stack: !both && step.length > 1, name: variant.name });
      }
    }
    arms = now;
    if (variant.length > 1) {
      recent.unshift(variant);
      recent.length = Math.min(recent.length, 6);
      if (!before || before.uses >= 3) known.set(key, { name: variant.name, shift: variant.shift, mirror: variant.mirror, uses: 1 }); // new after a while
      else before.uses += 1;
    }
    i += count;
  }
  return blocks;
}

if (typeof module !== 'undefined') {
  module.exports = { COLUMN_WIDTH, ROW_HEIGHT, RELAX, SEQUENCES, readSteps, createMove, canSwing, swing, placeBlocks };
}
