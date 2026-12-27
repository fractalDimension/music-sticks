'use strict';
/* global THREE, LEVELS, makeLevel, createScore, multiplierFor */
/* global songs, loadSongs, loadSong, addSong, removeSong, startAudio, player, playEffect, audio */

const VERSION = '0.5.0';              // the same as in index.html
const EYE_HEIGHT = 1.6;              // metres, laptop only; the headset knows the real height
const VR_LIFT = 0.15;                // metres added to the real height in a headset
const HIT_Z = -1.25;                 // where a block is on its beat: at the outer part of a held-out saber
const GONE_Z = 0.35;                 // where a block counts as missed
const COLUMN_WIDTH = 0.42;
const ROW_BELOW_EYES = [0.82, 0.5, 0.18]; // metres, so nobody has to look up
const BLOCK = 0.36;                  // the size that is seen
const REACH = 0.25;                  // half the size that can be hit, a little more than is seen
const SABER = { from: 0.08, to: 1.05 }; // metres from the hand
const SLOWEST_CUT = 1.2;             // metres per second at the tip; slower touches do nothing
const LEAD_IN = 2.5;                 // seconds before the song starts
const BOMB = 0.13;                   // the radius of a bomb
const WALL = { half: 1.3, middle: 0.1, above: 0.4, high: 0.28 }; // metres: from the middle to the outer edge,
                                     // how far over the middle, how far over the eyes, and how low to duck
const HEAD = 0.06;                   // how near the eyes may come to a wall
const WALL_DRAIN = 2.5;              // how many misses a second in a wall costs
const LEAN = { side: 0.45, down: 0.5, speed: 9 }; // laptop only
const REWIND = 2;                    // seconds that a song goes back after a pause
const HAND_COLORS = [0xff6a22, 0x1fa8ff];

const $ = (id) => document.getElementById(id);
const options = new URLSearchParams(location.search);
$('version').textContent = `v${VERSION}`;

// Browsers may go on using an old copy of the page for a while. This asks the server for the newest one
// and, if it is another version, loads that. Saved songs and scores are kept apart, and stay.
async function loadNewVersion() {
  if (!location.protocol.startsWith('http')) return;
  try {
    const page = await (await fetch(location.pathname, { cache: 'reload' })).text();
    const [, newest] = page.match(/game\.js\?v=([\d.]+)/) || [];
    if (!newest || newest === VERSION || state !== 'menu' || busy || inVr()) return;
    if (sessionStorage.getItem('music-sticks.tried') === newest) return; // once, never in circles
    sessionStorage.setItem('music-sticks.tried', newest);
    location.reload();
  } catch { /* offline: this version works, too */ }
}

// localStorage can be switched off, and then even reading it throws.
const memory = {
  get(key, otherwise) { try { return JSON.parse(localStorage.getItem(`music-sticks.${key}`)) ?? otherwise; } catch { return otherwise; } },
  set(key, value) { try { localStorage.setItem(`music-sticks.${key}`, JSON.stringify(value)); } catch { /* not remembered */ } },
};

// ---------------------------------------------------------------- renderer and stage

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.xr.enabled = true;
const scale = Number(options.get('scale'));
renderer.xr.setFramebufferScaleFactor(scale >= 0.5 && scale <= 2 ? scale : 1.2);
renderer.xr.setFoveation(0.5);
document.body.prepend(renderer.domElement);
const canvas = renderer.domElement;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x080b16);
scene.fog = new THREE.Fog(0x080b16, 14, 34);
scene.add(new THREE.HemisphereLight(0xffffff, 0x55607a, 2.6));
const lamp = new THREE.DirectionalLight(0xffffff, 1.4);
lamp.position.set(0.5, 1, 1.5);
scene.add(lamp);
const rig = new THREE.Group();       // the player's body; the camera and controllers are its children
const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 60);
rig.add(camera);
scene.add(rig);

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

function createTexture(width, height, paint) {
  const picture = document.createElement('canvas');
  picture.width = width;
  picture.height = height;
  const ctx = picture.getContext('2d');
  const texture = new THREE.CanvasTexture(picture);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.repaint = (draw) => { ctx.clearRect(0, 0, width, height); draw(ctx); texture.needsUpdate = true; };
  texture.repaint(paint);
  return texture;
}

// The stage: a track with a line for each beat, posts that rise with the loudness, and a far sun
// that glows on the beat. All violet, because orange and blue mean blocks, and nothing block-shaped.
const DIM = new THREE.Color(0x3a2d70);
const BRIGHT = new THREE.Color(0xa58bff);
const POSTS = 14;
const LINES = 32;
const box = new THREE.BoxGeometry(1, 1, 1);
const pulse = new THREE.MeshBasicMaterial({ color: DIM });
const addStage = (geometry, material, count) => {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.frustumCulled = false;
  scene.add(mesh);
  return mesh;
};
const edges = addStage(box, pulse, 2);
[-1.07, 1.07].forEach((x, i) => edges.setMatrixAt(i, tmpM.makeScale(0.05, 0.04, 40).setPosition(x, 0.02, -19)));
const posts = addStage(box, pulse, POSTS);
const beatLines = addStage(box, new THREE.MeshBasicMaterial({ color: 0x5a48a8 }), LINES);
beatLines.count = 0;
const sun = new THREE.Mesh(new THREE.CircleGeometry(9, 48), new THREE.MeshBasicMaterial({
  fog: false, transparent: true, depthWrite: false,
  map: createTexture(256, 256, (ctx) => {
    const shade = ctx.createLinearGradient(0, 0, 0, 256);
    shade.addColorStop(0, '#b9a4ff');
    shade.addColorStop(0.45, '#6a4fc0');
    shade.addColorStop(0.75, '#1c1738');
    shade.addColorStop(1, '#080b16');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#080b16';
    for (let i = 0; i < 6; i++) ctx.fillRect(0, 120 + i * 17, 256, 2 + i * 1.6);
  }),
}));
sun.position.set(0, 4.5, -50);
sun.renderOrder = -1;                // behind everything
scene.add(sun);
{
  const track = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 40).rotateX(-Math.PI / 2).translate(0, 0, -19), new THREE.MeshBasicMaterial({ color: 0x10162a }));
  const places = [];
  for (let i = 0; i < 260; i++) {
    const side = Math.random() * Math.PI - Math.PI / 2;
    const up = Math.random() ** 1.5 * 1.2;
    places.push(55 * Math.sin(side) * Math.cos(up), 1.5 + 55 * Math.sin(up), -55 * Math.cos(side) * Math.cos(up));
  }
  const stars = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(places, 3)),
    new THREE.PointsMaterial({ color: 0x8f9ac4, size: 2, sizeAttenuation: false, fog: false }));
  stars.renderOrder = -2;
  scene.add(track, stars);
}

const postHeights = new Float32Array(POSTS).fill(0.6);
function placePosts() {
  for (let i = 0; i < POSTS; i++) {
    const height = postHeights[i];
    posts.setMatrixAt(i, tmpM.makeScale(0.07, height, 0.07).setPosition(i % 2 ? 3.2 : -3.2, height / 2, -4 - (i >> 1) * 4.5));
  }
  posts.instanceMatrix.needsUpdate = true;
}
function calmStage() {
  pulse.color.copy(DIM);
  sun.material.color.setScalar(0.6);
  beatLines.count = 0;
  postHeights.fill(0.6);
  placePosts();
}
calmStage();

function updateStage(time, dt) {
  const { beats, bar, meter, loudness, duration } = round.song.analysis;
  let i = round.beat || 0;
  if (i && beats[i] > time) i = 0;
  while (i < beats.length - 1 && beats[i + 1] <= time) i += 1;
  round.beat = i;
  const isFirst = (beat) => (beat - bar + meter) % meter === 0;
  const since = time - beats[i];
  const light = since < 0 ? 0 : Math.exp(-since * 6) * (isFirst(i) ? 1 : 0.5);
  pulse.color.lerpColors(DIM, BRIGHT, light);
  sun.material.color.setScalar(0.6 + 0.3 * light);

  // The lines come with the blocks, so you can see where the next beats are.
  let shown = 0;
  for (let k = Math.max(0, i - 1); k < beats.length && shown < LINES; k++) {
    const z = blockZ({ time: beats[k] }, time);
    if (z < -34) break;
    if (z < 0.8) beatLines.setMatrixAt(shown++, tmpM.makeScale(2.1, 0.008, isFirst(k) ? 0.07 : 0.025).setPosition(0, 0.006, z));
  }
  beatLines.count = shown;
  beatLines.instanceMatrix.needsUpdate = true;

  // Loudness runs away from the player along the posts.
  for (let k = 0; k < POSTS; k++) {
    const at = Math.floor((time - (k >> 1) * 0.06) / duration * loudness.length);
    const height = 0.4 + 0.8 * Math.min(2.2, loudness[at] || 0);
    postHeights[k] += (height - postHeights[k]) * Math.min(1, dt * (height > postHeights[k] ? 25 : 6));
  }
  placePosts();
}

// ---------------------------------------------------------------- blocks

const MAX_BLOCKS = 48;
const blockTexture = createTexture(128, 128, (ctx) => {
  ctx.fillStyle = '#777777';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(7, 7, 114, 114);
});
const blockMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(BLOCK, BLOCK, BLOCK),
  new THREE.MeshLambertMaterial({ map: blockTexture }), MAX_BLOCKS);
// A triangle at the edge where the saber should come in, pointing the way of the swing.
const arrowShape = new THREE.Shape([[-0.13, 0.13], [0.13, 0.13], [0, -0.03]].map(([x, y]) => new THREE.Vector2(x, y)));
const arrowMesh = new THREE.InstancedMesh(new THREE.ShapeGeometry(arrowShape).translate(0, 0, BLOCK / 2 + 0.004),
  new THREE.MeshBasicMaterial({ color: 0xffffff }), MAX_BLOCKS);
const colors = HAND_COLORS.map((hex) => new THREE.Color(hex));
for (const mesh of [blockMesh, arrowMesh]) { mesh.frustumCulled = false; mesh.count = 0; scene.add(mesh); }
for (let i = 0; i < MAX_BLOCKS; i++) blockMesh.setColorAt(i, colors[0]);

// Bombs and walls are both pink, a colour that nothing else has: keep away.
const DANGER = 0xff3d9a;
const bombMesh = (() => {
  // A dark ball with spikes, in one shape, so that all bombs take one draw call.
  const places = [];
  const shades = [];
  const add = (geometry, hex) => {
    const plain = geometry.index ? geometry.toNonIndexed() : geometry;
    const color = new THREE.Color(hex);
    places.push(...plain.attributes.position.array);
    for (let i = 0; i < plain.attributes.position.count; i++) shades.push(color.r, color.g, color.b);
  };
  add(new THREE.IcosahedronGeometry(BOMB * 0.72, 1), 0x39415c);
  const corners = new THREE.IcosahedronGeometry(1, 0).attributes.position;
  const seen = new Set();
  for (let i = 0; i < corners.count; i++) {
    const way = new THREE.Vector3().fromBufferAttribute(corners, i);
    const key = way.toArray().map((v) => v.toFixed(2)).join();
    if (seen.has(key)) continue;
    seen.add(key);
    add(new THREE.ConeGeometry(0.03, 0.1, 5).translate(0, BOMB * 0.72 + 0.035, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way)), DANGER);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(places, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
  geometry.computeVertexNormals();
  return addStage(geometry, new THREE.MeshLambertMaterial({ vertexColors: true }), 16);
})();
// Walls are only lines, so the gaps cost nothing to draw and you can see what comes behind.
const wallMesh = addStage(box, new THREE.MeshBasicMaterial({ color: DANGER }), 96);
function hideDangers() { bombMesh.count = wallMesh.count = 0; }
hideDangers();

// Cut blocks fall apart in two halves.
const MAX_HALVES = 24;
const halves = Array.from({ length: MAX_HALVES }, () => ({ life: 0, position: new THREE.Vector3(), speed: new THREE.Vector3(), turn: new THREE.Quaternion(), spin: new THREE.Vector3() }));
const halfMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(BLOCK / 2, BLOCK, BLOCK), new THREE.MeshLambertMaterial({ color: 0xffffff }), MAX_HALVES);
halfMesh.frustumCulled = false;
for (let i = 0; i < MAX_HALVES; i++) { halfMesh.setMatrixAt(i, HIDDEN); halfMesh.setColorAt(i, colors[0]); }
scene.add(halfMesh);
let nextHalf = 0;
let halvesFlying = false;

function throwHalves(position, color, direction, speed) {
  const turn = new THREE.Quaternion().setFromAxisAngle(Z_AXIS, Math.atan2(direction.x, -direction.y));
  for (const side of [-1, 1]) {
    const half = halves[nextHalf];
    const across = new THREE.Vector3(side, 0, 0).applyQuaternion(turn);
    half.life = 0.7;
    half.position.copy(position).addScaledVector(across, BLOCK / 4 + 0.02);
    half.speed.copy(across).multiplyScalar(1.3).addScaledVector(direction, Math.min(2.5, speed * 0.25));
    half.speed.z += 1.5;
    half.turn.copy(turn);
    half.spin.set(-2, 0, side * -3);
    halfMesh.setColorAt(nextHalf, color);
    nextHalf = (nextHalf + 1) % MAX_HALVES;
  }
  halfMesh.instanceColor.needsUpdate = true;
  halvesFlying = true;
}

function updateHalves(dt) {
  if (!halvesFlying) return;
  halvesFlying = false;
  halves.forEach((half, i) => {
    if (half.life <= 0) return;
    half.life -= dt;
    halvesFlying = true;
    if (half.life <= 0) { halfMesh.setMatrixAt(i, HIDDEN); return; }
    half.speed.y -= 7 * dt;
    half.position.addScaledVector(half.speed, dt);
    const angle = half.spin.length() * dt;
    half.turn.multiply(tmpQ.setFromAxisAngle(tmpV.copy(half.spin).normalize(), angle));
    const size = Math.min(1, half.life / 0.35);
    halfMesh.setMatrixAt(i, tmpM.compose(half.position, half.turn, tmpV.setScalar(size)));
  });
  halfMesh.instanceMatrix.needsUpdate = true;
}

// ---------------------------------------------------------------- sabers

const TRAIL = 9;
const sabers = [0, 1].map((hand) => {
  const group = new THREE.Group();
  const length = SABER.to - SABER.from;
  const rod = (radius, size, material) => new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, size, 10).rotateX(Math.PI / 2), material);
  const handle = rod(0.018, 0.2, new THREE.MeshLambertMaterial({ color: 0x59627a }));
  const core = rod(0.011, length, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }));
  const glow = rod(0.022, length + 0.02, new THREE.MeshBasicMaterial({ color: HAND_COLORS[hand], transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  handle.position.z = -0.01;
  core.position.z = glow.position.z = -(SABER.from + SABER.to) / 2;
  group.add(handle, core, glow);
  group.visible = false;
  scene.add(group);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
  const fade = new Float32Array(TRAIL * 2 * 3);
  const index = [];
  for (let i = 0; i < TRAIL; i++) {
    const bright = 0.45 * (1 - i / (TRAIL - 1)) ** 1.5;
    colors[hand].toArray(fade, i * 6 + 3);            // only the tip's side shines
    for (let k = 3; k < 6; k++) fade[i * 6 + k] *= bright;
    if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(fade, 3));
  geometry.setIndex(index);
  const trail = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  trail.frustumCulled = false;
  trail.visible = false;
  scene.add(trail);
  // past holds where the blade was in the last frames, the newest first.
  return { hand, group, trail, base: new THREE.Vector3(), tip: new THREE.Vector3(), past: [], velocity: new THREE.Vector3(), active: true };
});

function hideSaber(saber) {
  saber.group.visible = saber.trail.visible = false;
  saber.past.length = 0;
}

// Puts a saber in a hand's place, in the world, and works out how fast its tip moves.
function moveSaber(saber, position, quaternion, now) {
  const { group, base, tip, past, trail, velocity } = saber;
  group.position.copy(position);
  group.quaternion.copy(quaternion);
  group.visible = trail.visible = true;
  base.set(0, 0, -SABER.from).applyQuaternion(quaternion).add(position);
  tip.set(0, 0, -SABER.to).applyQuaternion(quaternion).add(position);
  // Tracking was lost, or the page stood still: don't draw or cut a line across the gap.
  if (past.length && now - past[0].now > 0.25) past.length = 0;
  const reused = past.length >= TRAIL ? past.pop() : { base: new THREE.Vector3(), tip: new THREE.Vector3() };
  reused.now = now;
  reused.base.copy(base);
  reused.tip.copy(tip);
  past.unshift(reused);
  const before = past.find((pose) => now - pose.now >= 0.03) || past[past.length - 1];
  velocity.set(0, 0, 0);
  if (now > before.now) velocity.copy(tip).sub(before.tip).divideScalar(now - before.now);
  const places = trail.geometry.attributes.position;
  for (let i = 0; i < TRAIL; i++) {
    const pose = past[Math.min(i, past.length - 1)];
    pose.base.toArray(places.array, i * 6);
    pose.tip.toArray(places.array, i * 6 + 3);
  }
  places.needsUpdate = true;
}

// Did the blade pass through this box since the last frame? Both the saber and the box moved, so
// it looks at places in between, close enough that even a fast swing can't jump over the box.
const from = new THREE.Vector3();
const to = new THREE.Vector3();
function crosses(saber, x, y, z, zBefore, reach) {
  if (saber.past.length < 2) return false;
  const [now, before] = saber.past;
  const steps = Math.max(1, Math.ceil(now.tip.distanceTo(before.tip) / 0.08));
  for (let step = 0; step <= steps; step++) {
    const share = step / steps;
    from.lerpVectors(before.base, now.base, share);
    to.lerpVectors(before.tip, now.tip, share);
    const middle = [x, y, zBefore + (z - zBefore) * share];
    let enter = 0;
    let leave = 1;
    for (let axis = 0; axis < 3; axis++) {
      const start = from.getComponent(axis) - middle[axis];
      const along = to.getComponent(axis) - from.getComponent(axis);
      if (Math.abs(along) < 1e-6) {
        if (Math.abs(start) > reach) leave = -1;
        continue;
      }
      const a = (-reach - start) / along;
      const b = (reach - start) / along;
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
    }
    if (enter <= leave) return true;
  }
  return false;
}

// ---------------------------------------------------------------- pictures

const font = (size, weight = 700) => `${weight} ${size}px system-ui, sans-serif`;
const PLAY = 'M28 14L86 50L28 86Z';
const HOUSE = 'M50 12L92 50H80V86H59V62H41V86H20V50H8Z';
const HEART = 'M50 88L14 50C-2 30 14 10 32 12C41 13 47 19 50 26C53 19 59 13 68 12C86 10 102 30 86 50Z';
const PAUSE = 'M18 8H42V92H18ZM58 8H82V92H58Z';
function drawPath(ctx, path, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 100, size / 100);
  ctx.fillStyle = color;
  ctx.fill(new Path2D(path));
  ctx.restore();
}
function drawStar(ctx, x, y, radius, color) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? radius * 0.42 : radius;
    ctx.lineTo(x + r * Math.sin(i * Math.PI / 5), y - r * Math.cos(i * Math.PI / 5));
  }
  ctx.fillStyle = color;
  ctx.fill();
}
// A right controller, seen from above, with the stick lit and an arrow for pushing it in.
function drawController(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 100, size / 100);
  const dot = (cx, cy, radius, color) => { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(cx, cy, radius, 0, 7); ctx.fill(); };
  ctx.fillStyle = '#77809a';
  ctx.fill(new Path2D('M25 20Q25 2 40 2H60Q75 2 75 20Q50 13 25 20Z'));
  ctx.fillStyle = '#2b3145';
  ctx.fill(new Path2D('M17 57A33 33 0 1 1 74 80L76 99H50L49 90A33 33 0 0 1 17 57Z'));
  dot(39, 42, 8, '#77809a');
  dot(55, 66, 8, '#77809a');
  dot(70, 42, 17, '#ffffff');
  ctx.translate(70, 42);
  ctx.fillStyle = '#0d1222';
  ctx.fill(new Path2D('M-4 -11H4V0H11L0 12L-11 0H-4Z'));
  ctx.restore();
}

function createPanel(width, height, pixels) {
  const texture = createTexture(pixels, Math.round(pixels * height / width), () => {});
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: texture, transparent: true, fog: false }));
  mesh.visible = false;
  scene.add(mesh);
  return { mesh, texture };
}

// Streak on the left and points on the right, beside the track.
const counters = [-1, 1].map((side) => {
  const { mesh, texture } = createPanel(1.1, 0.55, 256);
  mesh.position.set(side * 2, 1.3, -5);
  mesh.rotation.y = side * -0.3;
  return { mesh, texture, shown: null };
});
function showCounter(counter, big, small) {
  const text = `${big} ${small}`;
  if (counter.shown === text) return;
  counter.shown = text;
  counter.texture.repaint((ctx) => {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = font(70);
    ctx.fillText(big, 128, 66);
    ctx.fillStyle = '#b9c3dc';
    ctx.font = font(34);
    ctx.fillText(small, 128, 110);
  });
}
const energyBar = new THREE.Mesh(new THREE.PlaneGeometry(2, 0.09), new THREE.MeshBasicMaterial({ color: 0x2a3453, fog: false }));
const energyFill = new THREE.Mesh(new THREE.PlaneGeometry(1.96, 0.055), new THREE.MeshBasicMaterial({ fog: false }));
energyFill.position.z = 0.01;
energyBar.add(energyFill);
energyBar.visible = false;
scene.add(energyBar);
function updateCounters() {
  const { score } = round;
  const share = Math.max(0.001, score.energy);
  energyBar.position.set(0, round.eyes + 0.55, -6);
  energyFill.scale.x = share;
  energyFill.position.x = -0.98 * (1 - share);
  energyFill.material.color.setHex(share < 0.25 ? DANGER : 0x59e08a);
  showCounter(counters[0], score.combo, `×${multiplierFor(score.combo)}`);
  showCounter(counters[1], score.points, `${Math.round(100 * score.cut / Math.max(1, score.cut + score.bad + score.missed))}%`);
}

const pauseSign = createPanel(0.7, 0.35, 512);
pauseSign.texture.repaint((ctx) => {
  ctx.fillStyle = '#4d5a80';
  ctx.fillRect(0, 0, 512, 256);
  drawPath(ctx, PAUSE, 30, 53, 150, '#ffd35c');
  drawController(ctx, 270, 38, 180);  // pushing a stick in goes on, too
});

// ---------------------------------------------------------------- choosing in the headset
// White cubes that you cut, so nobody has to take the headset off between two songs.

const menuPanel = createPanel(1.7, 0.85, 1024);
const CUBE = 0.2;
// All in one row: a swing usually comes from above, and must not go through another cube first.
const menuCubes = [
  { x: -0.4, paint: (ctx) => drawDots(ctx, 1), run: () => chooseLevel('easy'), lit: () => difficulty === 'easy' },
  { x: -0.15, paint: (ctx) => drawDots(ctx, 2), run: () => chooseLevel('medium'), lit: () => difficulty === 'medium' },
  { x: 0.1, paint: (ctx) => drawDots(ctx, 3), run: () => chooseLevel('hard'), lit: () => difficulty === 'hard' },
  { x: 0.45, paint: (ctx) => drawPath(ctx, HEART, 8, 8, 84, '#d11f6d'), run: () => allowFailing(!canFail), lit: () => canFail },
  { x: -0.95, paint: (ctx) => { ctx.translate(100, 0); ctx.scale(-1, 1); drawNext(ctx); }, run: () => stepSong(-1), when: () => songs.length > 1 },
  { x: -0.7, paint: drawNext, run: () => stepSong(1), when: () => songs.length > 1 },
  { x: 0.8, paint: (ctx) => drawPath(ctx, PLAY, 5, 5, 90, '#0a8f45'), run: () => startRound() },
];
// While paused: go on, start the level again, or go back to the main menu.
const pauseCubes = [
  { x: -0.4, paint: drawRestart, run: () => restart() },
  { x: 0, paint: (ctx) => drawPath(ctx, PLAY, 5, 5, 90, '#0a8f45'), run: () => resume() },
  { x: 0.4, paint: (ctx) => drawPath(ctx, HOUSE, 8, 8, 84, '#0d1222'), run: () => leaveRound() },
];
const allCubes = [...menuCubes, ...pauseCubes];
function drawRestart(ctx) {          // an arrow that goes around
  ctx.strokeStyle = '#0d1222';
  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.arc(50, 52, 28, -0.6, Math.PI * 1.5);
  ctx.stroke();
  drawPath(ctx, 'M50 4L76 24L50 44Z', 0, 0, 100, '#0d1222');
}
function drawDots(ctx, count) {
  ctx.fillStyle = '#0d1222';
  for (let i = 0; i < count; i++) { ctx.beginPath(); ctx.arc(50 + (i - (count - 1) / 2) * 27, 50, 11, 0, 7); ctx.fill(); }
}
function drawNext(ctx) { drawPath(ctx, 'M34 18L70 50L34 82V62L46 50L34 38Z', 0, 0, 100, '#0d1222'); }
for (const cube of allCubes) {
  const texture = createTexture(128, 128, (ctx) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 128, 128);
    ctx.scale(1.28, 1.28);
    cube.paint(ctx);
  });
  cube.mesh = new THREE.Mesh(new THREE.BoxGeometry(CUBE, CUBE, CUBE), new THREE.MeshLambertMaterial({ map: texture }));
  cube.mesh.visible = false;
  scene.add(cube.mesh);
}
let menuReadyAt = 0;                 // a while after a song or a pause, so that the last swing chooses nothing

function paintMenuPanel() {
  menuPanel.texture.repaint((ctx) => {
    ctx.fillStyle = '#1a2340';
    ctx.fillRect(0, 0, 1024, 512);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = font(64);
    ctx.fillText(shorten(ctx, selected.name, 940), 512, 100);
    if (busy) {
      ctx.fillStyle = '#34406a';
      ctx.fillRect(262, 250, 500, 24);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(262, 250, 500 * busy.progress, 24);
    } else if (lastResult) {
      const { score } = lastResult;
      if (lastResult.failed) {
        drawPath(ctx, HEART, 457, 150, 110, '#8a93ad');
        drawPath(ctx, 'M46 8L58 34L42 48L60 66L50 92L36 66L52 50L34 32Z', 457, 150, 110, '#1a2340'); // a crack
      } else for (let i = 0; i < 3; i++) drawStar(ctx, 392 + i * 120, 205, 50, i < score.stars() ? '#ffd35c' : '#34406a');
      ctx.fillStyle = '#ffffff';
      ctx.font = font(84);
      ctx.fillText(score.points, 512, 360);
      ctx.fillStyle = '#b9c3dc';
      ctx.font = font(40, 500);
      ctx.fillText(`${score.cut} of ${lastResult.blocks} cut, longest streak ${score.longest}`, 512, 420);
      ctx.fillText(describeHits(score), 512, 475);
    } else {
      const best = bestScore(selected, difficulty);
      ctx.fillStyle = '#b9c3dc';
      ctx.font = font(46, 500);
      if (menuNote) ctx.fillText(menuNote, 512, 280);
      else if (best) ctx.fillText(`Best: ${best}`, 512, 280);
    }
  });
}
function describeHits({ bombs, walls }) {
  const count = (number, what) => number && `${number} ${what}${number > 1 ? 's' : ''}`;
  const hits = [count(bombs, 'bomb'), count(walls, 'wall')].filter(Boolean);
  return hits.length ? `Hit ${hits.join(' and ')}` : '';
}
function shorten(ctx, text, width) {
  if (ctx.measureText(text).width <= width) return text;
  let end = text.length;
  while (end && ctx.measureText(`${text.slice(0, end)}…`).width > width) end -= 1;
  return `${text.slice(0, end)}…`;
}

// Where the cubes and the panel stand: in front of the player's eyes, whichever way they look when
// the menu opens, and only a little below eye level. They stay there, unless the player turns away.
const spot = { x: 0, z: 0, turn: 0, eyes: EYE_HEIGHT };
function gazeTurn() {
  const ahead = camera.getWorldDirection(new THREE.Vector3());
  return Math.hypot(ahead.x, ahead.z) > 0.3 ? Math.atan2(-ahead.x, -ahead.z) : null; // null: straight up or down
}
function placeMenu() {
  const head = headPosition();
  const turn = gazeTurn();
  Object.assign(spot, { x: head.x, z: head.z, eyes: eyeHeight() });
  if (turn !== null) spot.turn = turn;
}
function putAtSpot(mesh, x, above, away) {
  mesh.position.set(x, 0, -away).applyAxisAngle(UP, spot.turn);
  mesh.position.x += spot.x;
  mesh.position.y = spot.eyes + above;
  mesh.position.z += spot.z;
  mesh.rotation.y = spot.turn;
}

function updateCubes(cubes, now) {
  const turn = gazeTurn();
  const off = turn === null ? 0 : Math.abs(Math.atan2(Math.sin(turn - spot.turn), Math.cos(turn - spot.turn)));
  if (off > 0.9 || Math.hypot(headPosition().x - spot.x, headPosition().z - spot.z) > 0.6) placeMenu();
  putAtSpot(menuPanel.mesh, 0, 0.22, 2.4);
  putAtSpot(pauseSign.mesh, 0, 0.12, 1.5);
  for (const cube of cubes) {
    const { mesh } = cube;
    mesh.visible = !busy && now > menuReadyAt && (!cube.when || cube.when());
    if (!mesh.visible) continue;
    const bright = !cube.lit || cube.lit() ? 1 : 0.35;
    mesh.material.color.setScalar(bright);
    putAtSpot(mesh, cube.x, -0.2, 0.85);
    for (const saber of sabers) {
      if (saber.velocity.length() < SLOWEST_CUT) continue;
      // Only up or down: on the way to a cube at the side, a saber sweeps through its neighbours.
      if (Math.abs(saber.velocity.y) < Math.hypot(saber.velocity.x, saber.velocity.z)) continue;
      if (!crosses(saber, mesh.position.x, mesh.position.y, mesh.position.z, mesh.position.z, CUBE / 2 + 0.03)) continue;
      const direction = saber.velocity.clone().setZ(0).normalize();
      throwHalves(mesh.position, new THREE.Color(0xffffff), direction, saber.velocity.length());
      playEffect('cut');
      vibrate(saber.hand);
      for (const other of cubes) other.mesh.visible = false;
      menuReadyAt = now + 0.5;       // one swing chooses one thing
      cube.run();
      return;
    }
  }
}

// ---------------------------------------------------------------- what is going on

let state = 'menu';                  // 'menu', 'playing' or 'paused'
let selected = songs[0];
let difficulty = LEVELS[memory.get('level')] ? memory.get('level') : 'easy';
let round = null;
let lastResult = null;
let busy = null;                     // { progress } while a song is being read
let menuNote = '';
let offset = Number(memory.get('offset', 0)) || 0; // milliseconds that the player hears the song late
let canFail = memory.get('canFail', false) === true;
let autoplay = options.has('auto');  // plays by itself, to look at and to test

const bestKey = (song, level) => `best.${song.id}.${level}`;
const bestScore = (song, level) => memory.get(bestKey(song, level), 0);
const inVr = () => renderer.xr.isPresenting;
const songTime = () => player.time() - offset / 1000;

function setState(next) {
  state = next;
  const vr = inVr();
  document.body.classList.toggle('playing', state === 'playing' && !vr);
  $('menu').hidden = vr || state !== 'menu';
  $('paused').hidden = vr || state !== 'paused';
  pauseSign.mesh.visible = vr && state === 'paused';
  menuPanel.mesh.visible = vr && state === 'menu';
  for (const cube of allCubes) cube.mesh.visible = false;
  for (const { mesh } of counters) mesh.visible = state !== 'menu';
  energyBar.visible = state !== 'menu' && round.canFail;
  if (vr && state !== 'playing') placeMenu();
  if (state === 'menu') { drawMenu(); paintMenuPanel(); }
}

const columnX = ({ column }) => (column - 1.5) * COLUMN_WIDTH;

// From the start of the song, with a new score.
function beginRound() {
  for (const thing of [...round.blocks, ...round.bombs, ...round.walls]) thing.done = false;
  for (const saber of sabers) saber.past.length = 0;
  Object.assign(round, { score: createScore(round.blocks.length, round.canFail ? round.level : null), first: 0, lastTime: null, beat: 0 });
  if (inVr()) faceTrack(); else resetCamera();
  round.eyes = eyeHeight();
  updateCounters();
  player.play(round.buffer, -LEAD_IN);
  setState('playing');
}

async function startRound() {
  if (busy || state !== 'menu') return;
  startAudio();
  const song = selected;
  lastResult = null;
  menuNote = '';
  busy = { progress: 0 };
  setState('menu');
  let ready = null;
  try {
    ready = await loadSong(song, (share) => {
      busy.progress = share;
      if (performance.now() - (busy.drawn || 0) > 150) { busy.drawn = performance.now(); showProgress(`Listening to “${song.name}”`, share); if (inVr()) paintMenuPanel(); }
    });
  } catch (error) {
    console.warn(error);
    menuNote = 'This song could not be read.';
  }
  busy = null;
  const { blocks, bombs, walls } = ready ? makeLevel(song.analysis, difficulty) : { blocks: [] };
  if (ready && !blocks.length) menuNote = 'No beat found in this song.';
  if (!blocks.length) { say(menuNote); setState('menu'); return; }
  say('');
  round = {
    song, buffer: ready.buffer, level: LEVELS[difficulty], difficulty, canFail,
    end: Math.min(song.analysis.duration + 0.5, blocks[blocks.length - 1].time + 4),
    blocks: blocks.map((block) => ({
      ...block, x: columnX(block),
      // The way of the swing, across the block: down is 0 degrees.
      way: new THREE.Vector3(Math.sin(block.angle * Math.PI / 180), -Math.cos(block.angle * Math.PI / 180), 0),
      turn: new THREE.Quaternion().setFromAxisAngle(Z_AXIS, block.angle * Math.PI / 180),
    })),
    bombs: bombs.map((bomb) => ({ ...bomb, x: columnX(bomb) })),
    walls: walls.map((wall) => ({ ...wall })),
  };
  beginRound();
  if (document.hidden && !inVr()) pause();
}

function finishRound(failed = false) {
  if (failed) player.stop(1.2, 0.3); else player.stop(0.6);
  const { score, song } = round;
  lastResult = { score, failed, blocks: round.blocks.length, record: !failed && score.points > bestScore(song, round.difficulty) };
  if (lastResult.record && !autoplay) memory.set(bestKey(song, round.difficulty), score.points);
  leaveRound();
  $('menu').scrollTop = 0;
}
function leaveRound() {
  player.stop();
  round = null;
  blockMesh.count = arrowMesh.count = 0;
  hideDangers();
  calmStage();
  menuReadyAt = performance.now() / 1000 + 1.2;
  if (!inVr()) { sabers.forEach(hideSaber); resetCamera(); }
  setState('menu');
}

function pause() {
  if (state !== 'playing') return;
  round.pausedAt = songTime();
  player.stop();
  menuReadyAt = performance.now() / 1000 + 0.7;
  keys.clear();
  if (inVr()) { blockMesh.count = arrowMesh.count = 0; hideDangers(); } // they would stand between you and the cubes
  setState('paused');
}
// Goes back a little. Blocks that were cut or missed stay so, and the others come again.
function resume() {
  if (state !== 'paused') return;
  startAudio();
  for (const saber of sabers) saber.past.length = 0;
  round.lastTime = null;
  player.play(round.buffer, Math.max(-LEAD_IN, round.pausedAt + offset / 1000 - REWIND));
  setState('playing');
}
// The same level from its start, with a new score.
function restart() {
  if (state !== 'paused') return;
  startAudio();
  beginRound();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (!inVr()) pause(); } else loadNewVersion();
});

// ---------------------------------------------------------------- a round

const blockZ = (block, time) => HIT_Z - (block.time - time) * round.level.speed;
const blockY = (block) => round.eyes - ROW_BELOW_EYES[block.row];

function updateRound(dt) {
  const { blocks, level, score } = round;
  const time = songTime();
  const before = round.lastTime === null ? time : round.lastTime;
  round.lastTime = time;
  const position = new THREE.Vector3();
  let shown = 0;
  while (round.first < blocks.length && blocks[round.first].done) round.first += 1;
  for (let i = round.first; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.done) continue;
    const z = blockZ(block, time);
    if (z < -34) break;
    position.set(block.x, blockY(block), z);
    if (z > -2.6 && tryToCut(block, position, blockZ(block, before))) continue;
    if (z > GONE_Z) {
      block.done = true;
      score.fail('missed');
      playEffect('missed', block.hand ? 0.4 : -0.4);
      continue;
    }
    if (shown >= MAX_BLOCKS) continue;
    tmpM.compose(position, block.turn, ONE);
    blockMesh.setMatrixAt(shown, tmpM);
    arrowMesh.setMatrixAt(shown, tmpM);
    blockMesh.setColorAt(shown, colors[block.hand]);
    shown += 1;
  }
  blockMesh.count = arrowMesh.count = shown;
  blockMesh.instanceMatrix.needsUpdate = arrowMesh.instanceMatrix.needsUpdate = blockMesh.instanceColor.needsUpdate = true;
  updateBombs(time, before);
  updateWalls(time, dt);
  updateCounters();
  updateStage(time, dt);
  if (round.canFail && score.over) finishRound(true);
  else if (time > round.end) finishRound();
}

function updateBombs(time, before) {
  let shown = 0;
  for (const bomb of round.bombs) {
    if (bomb.done) continue;
    const z = blockZ(bomb, time);
    if (z < -34 || shown >= bombMesh.instanceMatrix.count) break;
    if (z > GONE_Z) { bomb.done = true; continue; }
    const y = blockY(bomb);
    // Any touch counts, however slow.
    const saber = z > -2.6 && sabers.find((other) => other.active && crosses(other, bomb.x, y, z, blockZ(bomb, before), BOMB * 0.75));
    if (saber) {
      bomb.done = true;
      round.score.fail('bombs');
      throwHalves(tmpV.set(bomb.x, y, z).clone(), new THREE.Color(DANGER), new THREE.Vector3(0, 1, 0), 6);
      playEffect('bomb', bomb.x * 0.6);
      vibrate(saber.hand, 1, 200);
      continue;
    }
    bombMesh.setMatrixAt(shown++, tmpM.makeRotationY(time * 1.5).setPosition(bomb.x, y, z));
  }
  bombMesh.count = shown;
  bombMesh.instanceMatrix.needsUpdate = true;
}

function wallShape({ kind }) {
  const { eyes } = round;
  return {
    left: kind === 'right' ? -WALL.middle : -WALL.half, right: kind === 'left' ? WALL.middle : WALL.half,
    bottom: kind === 'high' ? eyes - WALL.high : 0.03, top: eyes + WALL.above,
  };
}
function updateWalls(time, dt) {
  const head = inVr() ? headPosition() : camera.position;
  let shown = 0;
  let inside = false;
  const bar = (x, y, z, sx, sy, sz) => {
    if (shown < wallMesh.instanceMatrix.count) wallMesh.setMatrixAt(shown++, tmpM.makeScale(sx, sy, sz).setPosition(x, y, z));
  };
  for (const wall of round.walls) {
    if (wall.done && time > wall.to + 1) continue;
    const near = blockZ({ time: wall.from }, time);
    const far = Math.max(-36, blockZ({ time: wall.to }, time));
    if (near < -34) break;
    if (far > 0.8) continue;
    const { left, right, bottom, top } = wallShape(wall);
    const thick = 0.03;
    for (const z of [near, far]) {
      for (const y of [bottom, top]) bar((left + right) / 2, y, z, right - left, thick, thick);
      for (const x of [left, right]) bar(x, (bottom + top) / 2, z, thick, top - bottom, thick);
    }
    for (const x of [left, right]) for (const y of [bottom, top]) bar(x, y, (near + far) / 2, thick, thick, near - far);
    for (let k = 1; k < 5; k++) bar(left + (right - left) * k / 5, (bottom + top) / 2, near, 0.015, top - bottom, 0.015);
    if (head.z < near && head.z > far && head.x > left - HEAD && head.x < right + HEAD && head.y > bottom - HEAD) {
      inside = true;
      if (!wall.done) {
        wall.done = true;            // it breaks the streak only once
        round.score.fail('walls');
        playEffect('wall');
        for (const { hand } of sabers) vibrate(hand, 0.8, 150);
      } else round.score.drain(WALL_DRAIN * dt);
    }
  }
  wallMesh.count = shown;
  wallMesh.instanceMatrix.needsUpdate = true;
  wallMesh.material.color.setHex(inside ? 0xffffff : DANGER);
}

function tryToCut(block, position, zBefore) {
  for (const saber of sabers) {
    if (!saber.active && !block.double) continue;
    if (block.double && saber.hand !== block.hand) continue; // side by side, the sabers easily brush the other block
    if (saber.past.length < 2 || !crosses(saber, position.x, position.y, position.z, zBefore, REACH)) continue;
    const across = tmpV.copy(saber.velocity).setZ(0);
    const speed = across.length();
    if (speed < SLOWEST_CUT) continue;
    across.divideScalar(speed);
    const straight = across.dot(block.way);
    // The other saber often brushes a block on its way back. Only a real cut with it is a mistake.
    if (saber.hand !== block.hand && straight < 0.5) continue;
    const good = saber.hand === block.hand && straight >= Math.cos(round.level.angle * Math.PI / 180);
    block.done = true;
    block.cutAt = round.lastTime;
    if (good) round.score.hit(Math.max(0, straight)); else round.score.fail('bad');
    throwHalves(position, good ? colors[block.hand] : new THREE.Color(0x6b7288), across.clone(), speed);
    playEffect(good ? 'cut' : 'bad', position.x * 0.6);
    vibrate(saber.hand, good ? 0.7 : 0.25);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- laptop: the mouse holds both sabers
// The saber on the mouse's side follows it, and the other one does the same in a mirror, for doubles.

const mouse = { x: 0, y: 0 };
canvas.addEventListener('pointermove', (event) => {
  mouse.x = event.clientX / innerWidth * 2 - 1;
  mouse.y = 1 - event.clientY / innerHeight * 2;
});
$('play').addEventListener('click', () => { $('play').blur(); startRound(); });
$('resume').addEventListener('click', resume);
$('restart').addEventListener('click', () => { $('restart').blur(); restart(); });
$('quit').addEventListener('click', () => { if (state === 'paused') leaveRound(); });
document.addEventListener('keydown', (event) => {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.code === 'KeyP' || event.code === 'Escape') { if (state === 'playing') pause(); else if (state === 'paused') resume(); }
});

// Leaning and ducking, away from walls: as long as a key is held down.
const keys = new Set();
document.addEventListener('keydown', (event) => { if (state === 'playing') keys.add(event.code); });
document.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', () => keys.clear());
function leanLaptop(dt) {
  const down = (...codes) => (codes.some((code) => keys.has(code)) ? 1 : 0);
  let side = down('KeyD', 'ArrowRight') - down('KeyA', 'ArrowLeft');
  let duck = down('KeyS', 'ArrowDown');
  if (autoplay) {
    const time = songTime();
    const wall = round.walls.find(({ from, to }) => time > from - 0.35 && time < to + 0.25);
    side = !wall || wall.kind === 'high' ? 0 : wall.kind === 'left' ? 1 : -1;
    duck = wall && wall.kind === 'high' ? 1 : 0;
  }
  const share = 1 - Math.exp(-LEAN.speed * dt);
  camera.position.x += (side * LEAN.side - camera.position.x) * share;
  camera.position.y += (EYE_HEIGHT - duck * LEAN.down - camera.position.y) * share;
  camera.updateMatrixWorld(true);
}

const target = new THREE.Vector3();
const shoulder = new THREE.Vector3();
const lookAt = new THREE.Matrix4();
// Holds a saber so that it goes through a point at the place where blocks are on their beat.
function pointSaber(saber, x, y, now) {
  target.set(x, y, HIT_Z);
  shoulder.set(saber.hand ? 0.2 : -0.2, EYE_HEIGHT - 0.55, 0.15);
  tmpQ.setFromRotationMatrix(lookAt.lookAt(shoulder, target, UP));
  shoulder.sub(target).normalize().multiplyScalar(0.75).add(target);
  moveSaber(saber, shoulder, tmpQ, now);
}
function updateLaptop(now, dt) {
  leanLaptop(dt);
  if (autoplay) { playByItself(now); return; }
  target.set(mouse.x, mouse.y, 0.5).unproject(camera).sub(camera.position);
  const reach = (HIT_Z - camera.position.z) / target.z;
  const x = THREE.MathUtils.clamp(target.x * reach, -1.2, 1.2);
  const y = THREE.MathUtils.clamp(camera.position.y + target.y * reach, 0.3, 1.9);
  for (const saber of sabers) {
    saber.active = (saber.hand === 1) === (x >= 0);
    pointSaber(saber, Math.abs(x) * (saber.hand ? 1 : -1), y, now);
  }
}
function playByItself(now) {
  const time = songTime();
  for (const saber of sabers) {
    const mine = round.blocks.filter((block) => block.hand === saber.hand);
    const k = mine.findIndex((block) => block.time > time - 0.09);
    const next = mine[k < 0 ? mine.length - 1 : k];
    // In a straight line through the block in the 0.18 s around its beat, and there from the last one.
    const place = (block, share) => new THREE.Vector3(block.x, blockY(block), 0).addScaledVector(block.way, share * 0.4);
    const until = next.time - 0.09;
    let point = place(next, Math.min(1, (time - next.time) / 0.09));
    if (time < until) {
      const last = mine[k - 1];
      const start = last ? last.time + 0.09 : until - 1;
      point = (last ? place(last, 1) : place(next, -1)).lerp(place(next, -1), THREE.MathUtils.clamp((time - start) / Math.max(0.01, until - start), 0, 1));
    }
    saber.active = true;
    pointSaber(saber, point.x, point.y, now);
  }
}

// ---------------------------------------------------------------- headset
// button 3 is the stick, pushed in

const hands = [0, 1].map((index) => {
  const space = renderer.xr.getController(index);
  rig.add(space);
  const hand = { space, source: null, stick: false };
  space.addEventListener('connected', (event) => { hand.source = event.data; });
  space.addEventListener('disconnected', () => { hand.source = null; hand.stick = false; });
  return hand;
});
const handOf = (saber) => hands.find(({ source }) => source && source.handedness === (saber.hand ? 'right' : 'left'));
function vibrate(side, strength = 0.5, length = 45) {
  const hand = handOf(sabers[side]);
  const pad = hand && hand.source.gamepad;
  const motor = pad && pad.hapticActuators && pad.hapticActuators[0];
  if (motor && motor.pulse) motor.pulse(strength, length);
}

const headPosition = (place = new THREE.Vector3()) => place.copy(camera.position).applyQuaternion(rig.quaternion).add(rig.position);
// A crouching or seated player gets lower blocks, but never ones in the floor.
const eyeHeight = () => (inVr() ? THREE.MathUtils.clamp(headPosition().y, 1.15, 2) : EYE_HEIGHT);

// Moves the player, not the track: wherever you stand and look when a song starts is the front.
function faceTrack() {
  const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).setY(0);
  if (ahead.lengthSq() < 0.05) return;
  rig.rotation.y = Math.atan2(ahead.x, -ahead.z);
  const head = headPosition();
  rig.position.x -= head.x;
  rig.position.z -= head.z;
  rig.updateMatrixWorld(true);
}

const saberTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (Number(options.get('tilt')) || 0) * Math.PI / 180);
const handPlace = new THREE.Vector3();
const handTurn = new THREE.Quaternion();
function updateHeadset(now) {
  if (!seenHead && camera.position.lengthSq() > 0) { seenHead = true; faceTrack(); placeMenu(); }
  for (const saber of sabers) {
    saber.active = true;
    const hand = handOf(saber);
    if (!hand || !hand.space.visible) { hideSaber(saber); continue; }
    hand.space.updateWorldMatrix(true, false);
    hand.space.matrixWorld.decompose(handPlace, handTurn, tmpV);
    moveSaber(saber, handPlace, handTurn.multiply(saberTilt), now);
  }
  for (const hand of hands) {
    const pad = hand.source && hand.source.gamepad;
    if (!pad) continue;
    const pressed = (i) => Boolean(pad.buttons[i] && pad.buttons[i].pressed);
    const stick = pressed(3);
    if (stick && !hand.stick) { if (state === 'playing') pause(); else if (state === 'paused') resume(); }
    hand.stick = stick;
  }
}

let seenHead = false;
if (!navigator.xr) {
  $('status').textContent = isSecureContext ? 'No VR in this browser. The mouse works here.' : 'VR needs an https address. The mouse works here.';
} else {
  navigator.xr.isSessionSupported('immersive-vr').then((yes) => {
    $('enter-vr').disabled = !yes;
    $('status').textContent = yes ? 'Headset ready.' : 'No headset found. The mouse works here.';
  }).catch((error) => { $('status').textContent = `The headset check failed (${error.name}).`; });
}
$('enter-vr').addEventListener('click', async () => {
  startAudio();
  try {
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] });
    session.addEventListener('visibilitychange', () => { if (session.visibilityState !== 'visible') pause(); });
    await renderer.xr.setSession(session);
  } catch (error) { say(`VR could not start: ${error.message}`); }
});
renderer.xr.addEventListener('sessionstart', () => {
  rig.position.set(0, VR_LIFT, 0);
  seenHead = false;
  menuReadyAt = 0;
  sabers.forEach(hideSaber);
  setState('menu');
});
renderer.xr.addEventListener('sessionend', () => {
  rig.position.set(0, 0, 0);
  rig.rotation.set(0, 0, 0);
  resetCamera();                     // the headset leaves its own position, turn and scale behind
  resize();
  sabers.forEach(hideSaber);
  if (round) leaveRound(); else setState('menu');
});

// ---------------------------------------------------------------- the page's menu

function say(text) {
  $('message').textContent = text;
  $('message').hidden = !text;
}
const showProgress = (what, share) => say(`${what}… ${Math.round(share * 100)}%`);

function drawMenu() {
  const list = $('songs');
  const top = list.scrollTop;
  list.replaceChildren(...songs.map((song) => {
    const item = document.createElement('li');
    const pick = document.createElement('button');
    pick.className = 'pick';
    pick.setAttribute('aria-pressed', song === selected);
    pick.disabled = Boolean(busy);
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = song.name;
    const about = document.createElement('span');
    about.className = 'quiet';
    const best = bestScore(song, difficulty);
    about.textContent = [
      song.demo ? 'Comes with the game' : song.analysis && `${Math.round(song.analysis.bpm)} beats a minute`,
      best && `best ${best}`, song.unsaved && 'not saved, gone when you close the page',
    ].filter(Boolean).join(', ');
    pick.append(name, about);
    pick.addEventListener('click', () => chooseSong(song));
    item.append(pick);
    if (!song.demo) {
      const remove = document.createElement('button');
      remove.className = 'remove';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${song.name}`);
      remove.disabled = Boolean(busy);
      remove.addEventListener('click', async () => {
        if (selected === song) selected = songs[0];
        await removeSong(song);
        drawMenu();
      });
      item.append(remove);
    }
    return item;
  }));
  list.scrollTop = top;
  for (const button of $('levels').children) {
    button.setAttribute('aria-pressed', button.dataset.level === difficulty);
    button.disabled = Boolean(busy);
  }
  $('can-fail').checked = canFail;
  $('can-fail').disabled = Boolean(busy);
  $('play').disabled = $('files').disabled = Boolean(busy);
  $('result').hidden = !lastResult;
  if (lastResult) {
    const { score, blocks, record, failed } = lastResult;
    const stars = failed ? 'Level failed.' : '★'.repeat(score.stars()) + '☆'.repeat(3 - score.stars());
    const hits = describeHits(score);
    $('result').textContent = `${stars}  ${score.points} points${record ? ', your best' : ''}. ${score.cut} of ${blocks} cut, longest streak ${score.longest}.${hits && ` ${hits}.`}`;
  }
}
function chooseSong(song) {
  selected = song;
  lastResult = null;
  menuNote = '';
  memory.set('song', song.id);
  drawMenu();
  paintMenuPanel();
}
const stepSong = (step) => chooseSong(songs[(songs.indexOf(selected) + step + songs.length) % songs.length]);
function chooseLevel(level) {
  difficulty = level;
  lastResult = null;
  memory.set('level', level);
  drawMenu();
  paintMenuPanel();
}
function allowFailing(yes) {
  canFail = yes;
  memory.set('canFail', yes);
  drawMenu();
}
$('can-fail').addEventListener('change', () => allowFailing($('can-fail').checked));
for (const button of $('levels').children) button.addEventListener('click', () => chooseLevel(button.dataset.level));

async function addFiles(files) {
  if (busy || state !== 'menu' || !files.length) return;
  startAudio();
  busy = { progress: 0 };
  drawMenu();
  const problems = [];
  let added = null;
  for (const file of files) {
    showProgress(`Listening to “${file.name}”`, 0);
    try { added = await addSong(file, (share) => showProgress(`Listening to “${file.name}”`, share)); } catch (error) { problems.push(error.message); }
  }
  busy = null;
  if (added) chooseSong(added); else drawMenu();
  if (inVr()) paintMenuPanel();
  say(problems.join(' '));
}
$('files').addEventListener('change', () => { addFiles([...$('files').files]).then(() => { $('files').value = ''; }); });
document.addEventListener('dragover', (event) => { event.preventDefault(); document.body.classList.add('dropping'); });
document.addEventListener('dragleave', (event) => { if (!event.relatedTarget) document.body.classList.remove('dropping'); });
document.addEventListener('drop', (event) => {
  event.preventDefault();
  document.body.classList.remove('dropping');
  addFiles([...event.dataTransfer.files]);
});

function showOffset() { $('offset-value').textContent = offset ? `${Math.abs(offset)} ms ${offset > 0 ? 'later' : 'earlier'}` : 'Not changed'; }
$('offset').value = offset;
$('offset').addEventListener('input', () => { offset = Number($('offset').value); memory.set('offset', offset); showOffset(); });
showOffset();

// ---------------------------------------------------------------- main loop

function resetCamera() {
  camera.position.set(0, EYE_HEIGHT, 0.35);
  camera.rotation.set(-0.14, 0, 0);
  camera.scale.set(1, 1, 1);
  camera.updateMatrixWorld(true);
}
function resize() {
  if (inVr()) return;
  camera.aspect = innerWidth / innerHeight;
  // Narrow windows still have to show all four columns.
  camera.fov = camera.aspect > 1.2 ? 70 : 2 * Math.atan(Math.tan(35 * Math.PI / 180) * 1.2 / camera.aspect) * 180 / Math.PI;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}
window.addEventListener('resize', resize);
resetCamera();
resize();

let last = null;
function frame(milliseconds) {
  const dt = last === null ? 0 : Math.min(0.05, Math.max(0, (milliseconds - last) / 1000));
  last = milliseconds;
  const now = performance.now() / 1000;
  if (inVr()) {
    renderer.xr.updateCamera(camera); // this frame's head position, not the last one's
    updateHeadset(now);
  } else if (state === 'playing') updateLaptop(now, dt);
  if (state === 'playing') updateRound(dt);
  else if (inVr()) updateCubes(state === 'menu' ? menuCubes : pauseCubes, now);
  updateHalves(dt);
  renderer.render(scene, camera);
}

setState('menu');
renderer.setAnimationLoop(frame);
loadNewVersion();
loadSongs().then(() => {
  if (state === 'menu' && !busy) selected = songs.find((song) => song.id === memory.get('song')) || selected;
  drawMenu();
  paintMenuPanel();
});
