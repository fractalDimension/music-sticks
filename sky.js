'use strict';
/* global THREE */
// The far background: a sky with northern lights, stars, and hills on both sides of the track. How
// intense the song is decides how bright the sky is, and the hills ahead are the next seconds of the
// song: they are high where it will be intense. Few shapes and simple shaders, so it stays cheap.

const HILLS = {
  rows: 42, columns: 9,              // corners along the track, and away from it
  step: 1.3, edge: 1.05, near: 4.6, wide: 28, // metres; flat ground from the edge of the track to where they start
  behind: 9,                         // metres of hills behind the player
  speed: 4,                          // metres per second; calmer than the blocks, for a steady stomach
};
// Shared by both shaders, so that the hills vanish into the sky. No orange, light blue or pink: those mean something.
const SKY_COLORS = `
  uniform float power;
  vec3 horizon() { return mix(vec3(0.012, 0.018, 0.05), vec3(0.04, 0.02, 0.105), power); }`;

function createSky(scene) {
  const uniforms = {
    power: { value: 0.2 }, clock: { value: 0 }, glow: { value: 0 }, wave: { value: 9 },
    slide: { value: 0 }, first: { value: 0 }, heights: { value: new Float32Array(HILLS.rows) },
  };

  // All colours are worked out at the corners of the dome, and only blended in between.
  const dome = new THREE.Mesh(new THREE.SphereGeometry(57, 72, 40, 0, Math.PI * 2, 0, Math.PI * 0.56), new THREE.ShaderMaterial({
    uniforms, side: THREE.BackSide, depthTest: false, depthWrite: false,
    vertexShader: `${SKY_COLORS}
      uniform float clock, glow, wave;
      varying vec3 shade;
      void main() {
        vec3 way = normalize(position);
        float up = max(way.y, 0.0);
        float around = atan(way.x, -way.z);
        vec3 color = mix(horizon(), vec3(0.003, 0.004, 0.012), smoothstep(0.0, 0.55, up));
        // Two curtains of light that drift slowly.
        for (int i = 0; i < 2; i++) {
          float k = float(i);
          float sway = 0.07 * sin(around * 2.0 + clock * 0.13 + k * 2.1) + 0.04 * sin(around * 5.0 - clock * 0.21 + k);
          float height = up - (0.27 + 0.17 * k + sway);
          float curtain = exp(-height * height * (height > 0.0 ? 45.0 : 260.0));
          float folds = 0.55 + 0.45 * sin(around * (9.0 + 4.0 * k) + 2.0 * sin(clock * 0.17 + around * 3.0) + clock * 0.3);
          vec3 light = mix(vec3(0.0, 0.10, 0.09), vec3(0.09, 0.045, 0.27), clamp(power * 1.2 - 0.3 * k, 0.0, 1.0));
          color += light * curtain * folds * (0.14 + 0.6 * power + 0.12 * glow * power);
        }
        // At the start of a bar in a strong part, a faint ring rises from the horizon.
        float ring = (up - wave * 0.55) * 9.0;
        color += vec3(0.05, 0.03, 0.13) * exp(-ring * ring) * power * power * max(0.0, 1.0 - wave);
        shade = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying vec3 shade;
      void main() {
        gl_FragColor = vec4(shade, 1.0);
        #include <colorspace_fragment>
        // A little noise hides the steps between dark colours.
        gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
      }`,
  }));
  dome.renderOrder = -3;
  dome.frustumCulled = false;

  const places = [];
  for (let i = 0; i < 420; i++) {
    const around = Math.random() * Math.PI * 2;
    const up = 0.05 + Math.random() ** 1.5 * 1.3;
    places.push(55 * Math.sin(around) * Math.cos(up), 55 * Math.sin(up), -55 * Math.cos(around) * Math.cos(up));
  }
  const stars = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(places, 3)),
    new THREE.PointsMaterial({ size: 2, sizeAttenuation: false, fog: false, depthTest: false, depthWrite: false }));
  stars.renderOrder = -2;
  stars.frustumCulled = false;

  // position holds: metres from the middle of the track, the row, and how far out from 0 to 1.
  const corners = [];
  const index = [];
  for (const side of [-1, 1]) {
    const start = corners.length / 3;
    for (let row = 0; row < HILLS.rows; row++) {
      for (let column = 0; column < HILLS.columns; column++) {
        const out = Math.max(0, column - 1) / (HILLS.columns - 2);
        corners.push(side * (column ? HILLS.near + HILLS.wide * out ** 1.4 : HILLS.edge), row, column ? out : -0.1);
        if (!row || !column) continue;
        const d = start + row * HILLS.columns + column;
        const [a, b, c] = [d - HILLS.columns - 1, d - HILLS.columns, d - 1];
        index.push(a, b, c, b, d, c);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
  geometry.setIndex(index);
  const hills = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms, side: THREE.DoubleSide,
    vertexShader: `${SKY_COLORS}
      uniform float slide, first, glow;
      uniform float heights[${HILLS.rows}];
      varying vec2 grid;
      varying float rise;
      varying vec3 ground, line;
      float chance(vec2 at) { return fract(sin(dot(at, vec2(41.3, 289.1))) * 9438.17); }
      void main() {
        float out_ = position.z;
        float id = mod(first + position.y, 512.0);       // stays with a corner while it comes closer
        float strength = heights[int(position.y)];
        float height = smoothstep(0.0, 0.45, out_) * (0.35 + 5.2 * strength) * (0.35 + 0.65 * chance(vec2(id, position.x)));
        float z = ${HILLS.behind.toFixed(1)} - position.y * ${HILLS.step.toFixed(1)} + slide;
        grid = vec2(out_ * ${(HILLS.columns - 2).toFixed(1)}, position.y);
        rise = out_;
        float far = smoothstep(-10.0, ${(HILLS.behind - (HILLS.rows - 2) * HILLS.step).toFixed(1)}, z);
        ground = mix(vec3(0.006, 0.008, 0.022) + vec3(0.012, 0.008, 0.035) * height * 0.4, horizon(), far);
        line = mix(vec3(0.05, 0.035, 0.16) * (0.5 + 1.3 * strength + 0.5 * glow * strength), horizon(), far);
        gl_Position = projectionMatrix * viewMatrix * vec4(position.x, height - 0.05, z, 1.0);
      }`,
    fragmentShader: `
      varying vec2 grid;
      varying float rise;
      varying vec3 ground, line;
      void main() {
        // No lines on the flat ground: they would rush past at the edge of the view.
        vec2 width = fwidth(grid) * 1.3;
        vec2 off = abs(fract(grid - 0.5) - 0.5);         // from the nearest line
        vec2 near = 1.0 - smoothstep(vec2(0.0), width, off);
        vec2 fine = 1.0 - smoothstep(vec2(0.15), vec2(0.5), width); // too close together to tell apart
        gl_FragColor = vec4(mix(ground, line, max(near.x * fine.x, near.y * fine.y) * step(-0.002, rise)),
          1.0);
        #include <colorspace_fragment>
      }`,
  }));
  hills.frustumCulled = false;
  scene.add(dome, stars, hills);

  let grown = 0;                     // the hills rise slowly when a song starts
  let idle = 0;
  const REST = 0.15;
  return {
    // Seconds since the last frame, and while a song is played: its intensity as made by
    // songIntensity, the moment, and how much the beat glows now, from 0 to 1.
    update(dt, song = null) {
      const at = (time) => (song ? song.intensity[Math.max(0, Math.min(song.intensity.length - 1, Math.round(time * 10)))] || 0 : REST);
      const power = uniforms.power;
      power.value += (at(song ? song.time : 0) - power.value) * (1 - Math.exp(-dt * 1.6));
      uniforms.clock.value += dt * (0.6 + 1.2 * power.value);
      uniforms.glow.value = song ? song.glow : 0;
      uniforms.wave.value = Math.min(9, song && song.bar ? 0 : uniforms.wave.value + dt * 0.8);
      stars.material.color.setRGB(0.45, 0.5, 0.75).multiplyScalar(0.45 + 0.65 * power.value + 0.2 * uniforms.glow.value * power.value);
      stars.rotation.y += dt * 0.004;

      grown += ((song ? 1 : 0) - grown) * (1 - Math.exp(-dt * 1.2));
      idle += dt;
      const way = (song ? Math.max(0, song.time + 10) : idle * 0.3) * HILLS.speed;
      uniforms.first.value = Math.floor(way / HILLS.step) % 512;
      uniforms.slide.value = way % HILLS.step;
      for (let row = 0; row < HILLS.rows; row++) {
        const ahead = row * HILLS.step - HILLS.behind - uniforms.slide.value;
        uniforms.heights.value[row] = REST + (at((song ? song.time : 0) + ahead / HILLS.speed) - REST) * grown;
      }
    },
  };
}
