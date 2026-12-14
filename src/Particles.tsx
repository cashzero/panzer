import { useRef, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGameStore, Particle } from './store';
import * as THREE from 'three';
import { GAME_CONFIG } from './config';
import { createNoise2D } from 'simplex-noise';
import { sampleGroundSurface } from './groundSurface';
import { createStreakPool, flushStreaks } from './rendering/streaks';
import { getTerrainHeight, getTerrainMeshHeight } from './Terrain';
import { queueFlashLight } from './rendering/FlashLights';
import { queueImpactDecal } from './rendering/ImpactDecals';
import { queueShockwave } from './rendering/shockwaves';
import { SUN_DIRECTION } from './rendering/BattlefieldLighting';
import { AERIAL_PERSPECTIVE_GLSL } from './rendering/aerialPerspective';

// --- Textures ---
const createDustTexture = () => {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
  gradient.addColorStop(0.3, 'rgba(255, 255, 255, 0.8)');
  gradient.addColorStop(0.6, 'rgba(255, 255, 255, 0.3)');
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
};
const dustTexture = createDustTexture();

function seededRandom(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

// Bake turbulence once, so even large clouds need just one texture lookup per pixel.
// R contains fine curls for shading, G the billow density, A the eroded silhouette.
function createPuffAtlas() {
  const cell = 128;
  const side = cell * 2;
  const data = new Uint8Array(side * side * 4);
  const noise = createNoise2D(seededRandom(73));
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const u = (x + 0.5) / cell, v = (y + 0.5) / cell;
      const r = Math.hypot(u % 1 - 0.5, v % 1 - 0.5) * 2;
      const curl = noise(8 * u, 8 * v) * 0.5 + noise(17 * u, 17 * v) * 0.27
        + noise(36 * u, 36 * v) * 0.15 + noise(73 * u, 73 * v) * 0.08;
      const density = 1 - r + 0.24 * noise(3.7 * u, 3.7 * v) + 0.37 * curl;
      const idx = 4 * (y * side + x);
      data[idx] = (0.5 + 0.5 * curl) * 255;
      data[idx + 1] = THREE.MathUtils.clamp(density, 0, 1) * 255;
      data[idx + 3] = 255 * THREE.MathUtils.smoothstep(density, 0.04, 0.68)
        * (1 - THREE.MathUtils.smoothstep(r, 0.68, 0.99));
    }
  }
  const texture = new THREE.DataTexture(data, side, side);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
const puffAtlas = createPuffAtlas();

// Hot core with short irregular rays: a gun flash rather than a round glow.
const createFlashTexture = () => {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const random = seededRandom(5);
  ctx.globalCompositeOperation = 'lighter';
  ctx.filter = 'blur(2px)';
  for (let ray = 0; ray < 7; ray++) {
    const angle = (ray / 7) * Math.PI * 2 + random() * 0.5;
    const length = size * (0.28 + random() * 0.2);
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.rotate(angle);
    const gradient = ctx.createLinearGradient(0, 0, length, 0);
    gradient.addColorStop(0, 'rgba(255,255,255,0.55)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.05);
    ctx.lineTo(length, 0);
    ctx.lineTo(0, size * 0.05);
    ctx.fill();
    ctx.restore();
  }
  ctx.filter = 'none';
  const core = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size * 0.3);
  core.addColorStop(0, 'rgba(255,255,255,1)');
  core.addColorStop(0.35, 'rgba(255,255,255,0.7)');
  core.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
};
const flashTexture = createFlashTexture();

// Shared by every sprite pool; refreshed once per frame.
const spriteUniforms = {
  uSunView: { value: new THREE.Vector3(0, 1, 0) },
  uLightColor: { value: new THREE.Color(0.78, 0.7, 0.6) },
  // Slightly warm skylight so brown earth does not turn blue-grey in shade.
  uAmbientColor: { value: new THREE.Color(0.46, 0.44, 0.4) },
  uFogColor: { value: new THREE.Color(0.7, 0.7, 0.66) },
  uFogNear: { value: 100 },
  uFogFar: { value: 3000 },
  /** Drawing-buffer height in pixels, for sprite sizes. */
  uViewHeight: { value: 900 },
};
const WIND = { x: 0.9, z: 0.35 }; // m/s drift for smoke plumes
const SMOKE_DILUTE = new THREE.Color('#77706a');
const DIRT_DILUTE = new THREE.Color('#9c8a6c');

// --- Pool sizes ---
const MAX_ADDITIVE = 384;
const MAX_MUZZLE_ADDITIVE = 160;
const MAX_IMPACT_ADDITIVE = 256;
const MAX_SPARK = 768;
const MAX_PUFFS = 1792; // smoke, dust and flames sorted together
const MAX_DEBRIS = 1024;

// --- Sub-particle state ---
interface SubState {
  particleId: string;
  type: 'flash' | 'smoke' | 'dirt' | 'fireball' | 'debris' | 'leaf' | 'spark' | 'muzzleFlash' | 'muzzleFireball' | 'muzzleSmoke' | 'impactFlash' | 'impactSpark' | 'ember' | 'plume' | 'wreckFire' | 'blastFire';
  px: number; py: number; pz: number;
  vx: number; vy: number; vz: number;
  baseScale: number;
  r: number; g: number; b: number;
  lifeMultiplier: number;
  rotSpeed: number;
  rotation: number;
  createdAt: number;
  lifetime: number;
  /** Smoke atlas cell, 0-3. */
  variant: number;
  /** Colour a plume dilutes toward as it rises. */
  r2: number; g2: number; b2: number;
  /** Age in ms when a clod came to rest on the ground. */
  landedAt?: number;
}

// --- Shaders for Points ---
const spriteVertexShader = /* glsl */ `
attribute float aSize;
attribute float aOpacity;
attribute float aRotation;
attribute float aVariant;
attribute vec4 aColor; // rgb tint, w = heat (zero for a non-emissive puff)
uniform float uMinSize;
uniform float uReadability;
uniform float uViewHeight;
varying float vOpacity;
varying float vRotation;
varying float vVariant;
varying vec3 vFogPosition;
varying vec4 vColor;

void main() {
  vOpacity = aOpacity;
  vRotation = aRotation;
  vVariant = aVariant;
  vColor = aColor;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vFogPosition = mvPosition.xyz;
  // Pixels per metre at this depth from the real projection, so sprites keep
  // their size relative to the scene at gunner zoom and at any resolution
  // (the factor matches the old fixed 520 at 60 degrees and 900 px).
  float pixelScale = 0.667 * projectionMatrix[1][1] * 0.5 * uViewHeight;
  float naturalSize = aSize * pixelScale / -mvPosition.z;
  // Fire and flashes a few hundred metres out cover only a handful of pixels
  // and vanish against the landscape. Sprites a few pixels across are drawn
  // up to 3.5 times larger; the gain falls away as they grow (monotonic, so
  // puffs keep their order), leaving near effects at their true size. The
  // enlarged flash dims a little.
  float sizeRatio = naturalSize / 12.0;
  float readable = naturalSize * (1.0 + max(uReadability, step(0.001, aColor.w)) * 2.5 / (1.0 + sizeRatio * sizeRatio));
  if (readable > 0.0) vOpacity *= min(1.0, naturalSize / readable + 0.6);
  // A floor in pixels keeps distant hits visible; the sprite dims as it is
  // enlarged, so a far flash stays a point of light instead of a blob.
  gl_PointSize = clamp(max(readable, uMinSize), 0.0, 512.0);
  if (readable > 0.0) vOpacity *= min(1.0, readable / gl_PointSize + 0.35);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const spriteFragmentShader = /* glsl */ `
uniform sampler2D uMap;
uniform float uAtlas, uAdditive;
uniform vec3 uSunView, uLightColor, uAmbientColor, uFogColor;
uniform float uFogNear, uFogFar;
varying float vOpacity;
varying float vRotation;
varying float vVariant;
varying vec3 vFogPosition;
varying vec4 vColor;
${AERIAL_PERSPECTIVE_GLSL}

void main() {
  vec2 p = gl_PointCoord - 0.5;
  float c = cos(vRotation);
  float s = sin(vRotation);
  vec2 uv = vec2(p.x * c - p.y * s, p.x * s + p.y * c) + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;
  if (uAtlas > 0.5) uv = (uv + vec2(mod(vVariant, 2.0), floor(vVariant * 0.5))) * 0.5;
  vec4 tex = texture2D(uMap, uv);
  float alpha = tex.a * vOpacity;
  if (alpha < 0.002) discard;
  vec3 color = vColor.rgb;
  if (vColor.w > 0.0) {
    // Hot folds survive longest. Cooler edges break up and turn to soot first.
    float heat = vColor.w + 0.64 * (tex.r - 0.5) + 0.45 * (tex.g - 0.65);
    vec3 flame = mix(vec3(0.06, 0.015, 0.006), vec3(1.6, 0.11, 0.004), smoothstep(0.14, 0.54, heat));
    flame = mix(flame, vec3(4.5, 1.18, 0.08), smoothstep(0.48, 0.9, heat));
    flame += vec3(2.2, 3.5, 2.8) * smoothstep(0.88, 1.17, heat);
    color = flame * vColor.rgb;
    alpha *= smoothstep(0.01, 0.38, heat);
  } else if (uAtlas > 0.5) {
    // Shade each puff as a sphere in view space: sunlit top, dark underside.
    vec2 q = vec2(p.x, -p.y) * 2.0;
    vec3 normal = normalize(vec3(q, sqrt(max(0.0, 1.0 - dot(q, q))) + 0.35));
    float sun = clamp(dot(normal, uSunView) * 0.6 + 0.4, 0.0, 1.0);
    color *= (uAmbientColor + uLightColor * sun) * (0.62 + 0.76 * tex.r);
  }
  float fog = aerialAmount(vFogPosition, uFogNear, uFogFar);
  color = uAdditive > 0.5 ? color * (1.0 - fog) : mix(color, aerialInscatter(vFogPosition, uFogColor), fog);
  gl_FragColor = vec4(color, alpha);
}
`;

// --- Debris: lit, opaque clods and fragments ---
/** A lumpy, flat-shaded clod. Shared corners move together, so it stays closed. */
function createClodGeometry() {
  const geometry = new THREE.IcosahedronGeometry(0.5, 0);
  const position = geometry.attributes.position;
  const corner = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    corner.fromBufferAttribute(position, i);
    const h = Math.sin(corner.x * 12.9898 + corner.y * 78.233 + corner.z * 37.719) * 43758.5453;
    const jitter = 0.65 + 0.6 * (h - Math.floor(h));
    position.setXYZ(i, corner.x * jitter, corner.y * jitter, corner.z * jitter);
  }
  geometry.computeVertexNormals();
  return geometry;
}

// --- Pool creation helpers ---
function createPointPool(
  maxCount: number,
  texture: THREE.Texture,
  blending: THREE.Blending,
  options?: { atlas?: boolean; minSize?: number; readable?: boolean }
) {
  const positionAttr = new THREE.BufferAttribute(new Float32Array(maxCount * 3), 3);
  const sizeAttr = new THREE.BufferAttribute(new Float32Array(maxCount), 1);
  const opacityAttr = new THREE.BufferAttribute(new Float32Array(maxCount), 1);
  const rotationAttr = new THREE.BufferAttribute(new Float32Array(maxCount), 1);
  const variantAttr = new THREE.BufferAttribute(new Float32Array(maxCount), 1);
  const colorAttr = new THREE.BufferAttribute(new Float32Array(maxCount * 4), 4);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', positionAttr);
  geometry.setAttribute('aSize', sizeAttr);
  geometry.setAttribute('aOpacity', opacityAttr);
  geometry.setAttribute('aRotation', rotationAttr);
  geometry.setAttribute('aVariant', variantAttr);
  geometry.setAttribute('aColor', colorAttr);
  geometry.setDrawRange(0, 0);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      ...spriteUniforms,
      uMap: { value: texture },
      uAtlas: { value: options?.atlas ? 1 : 0 },
      uAdditive: { value: blending === THREE.AdditiveBlending ? 1 : 0 },
      uMinSize: { value: options?.minSize ?? 0 },
      uReadability: { value: options?.readable ? 1 : 0 },
    },
    vertexShader: spriteVertexShader,
    fragmentShader: spriteFragmentShader,
    transparent: true,
    depthWrite: false,
    blending,
  });

  return {
    geometry,
    material,
    positions: positionAttr.array as Float32Array,
    sizes: sizeAttr.array as Float32Array,
    opacities: opacityAttr.array as Float32Array,
    rotations: rotationAttr.array as Float32Array,
    variants: variantAttr.array as Float32Array,
    colors: colorAttr.array as Float32Array,
  };
}

type PointPool = ReturnType<typeof createPointPool>;

function writeSprite(pool: PointPool, index: number, sub: SubState, size: number, opacity: number, r = sub.r, g = sub.g, b = sub.b, heat = 0) {
  pool.positions[index * 3] = sub.px;
  pool.positions[index * 3 + 1] = sub.py;
  pool.positions[index * 3 + 2] = sub.pz;
  pool.sizes[index] = size;
  pool.opacities[index] = opacity;
  pool.rotations[index] = sub.rotation;
  pool.variants[index] = sub.variant;
  pool.colors[index * 4] = r;
  pool.colors[index * 4 + 1] = g;
  pool.colors[index * 4 + 2] = b;
  pool.colors[index * 4 + 3] = heat;
}

function flagPool(pool: PointPool, count: number) {
  pool.geometry.setDrawRange(0, count);
  if (count === 0) return;
  for (const name of ['position', 'aSize', 'aOpacity', 'aRotation', 'aVariant', 'aColor']) {
    const attr = pool.geometry.attributes[name] as THREE.BufferAttribute;
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, count * attr.itemSize);
    attr.needsUpdate = true;
  }
}

// --- Particle spawning logic ---
const _tmpColor = new THREE.Color();

function getConfig(type: Particle['type']) {
  switch (type) {
    case 'fire': return GAME_CONFIG.particles.fire;
    case 'hit_penetrate': return GAME_CONFIG.particles.hit_penetrate;
    case 'hit_bounce': return GAME_CONFIG.particles.hit_bounce;
    case 'non_pen_impact': return GAME_CONFIG.particles.non_pen_impact;
    case 'ricochet_impact': return GAME_CONFIG.particles.ricochet_impact;
    case 'hit_ground': return GAME_CONFIG.particles.hit_ground;
    case 'he_hit_ground': return GAME_CONFIG.particles.he_hit_ground;
    case 'he_hit_penetrate': return GAME_CONFIG.particles.he_hit_penetrate;
    case 'tank_explosion': return GAME_CONFIG.particles.tank_explosion;
    case 'dust': return GAME_CONFIG.particles.dust;
    case 'dust_low': return GAME_CONFIG.particles.dust_low;
    case 'track_grass': return GAME_CONFIG.particles.track_grass;
    case 'track_mud': return GAME_CONFIG.particles.track_mud;
    case 'burning_smoke': return GAME_CONFIG.particles.burning_smoke;
    case 'wreck_fire': return GAME_CONFIG.particles.wreck_fire;
    case 'tree_hit': return GAME_CONFIG.particles.tree_hit;
    case 'hedge_crush': return GAME_CONFIG.particles.hedge_crush;
    case 'building_scrape': return GAME_CONFIG.particles.building_scrape;
    default: return GAME_CONFIG.particles.default;
  }
}

function pushSub(
  subs: SubState[],
  particleId: string,
  type: SubState['type'],
  basePos: { x: number; y: number; z: number },
  offX: number, offY: number, offZ: number,
  vx: number, vy: number, vz: number,
  scale: number,
  color: string,
  life: number,
  rotSpeed: number,
  createdAt: number,
  lifetime: number
) {
  _tmpColor.set(color);
  subs.push({
    particleId, type,
    px: basePos.x + offX, py: basePos.y + offY, pz: basePos.z + offZ,
    vx, vy, vz,
    baseScale: scale,
    r: _tmpColor.r, g: _tmpColor.g, b: _tmpColor.b,
    r2: _tmpColor.r, g2: _tmpColor.g, b2: _tmpColor.b,
    lifeMultiplier: life,
    rotSpeed,
    rotation: Math.random() * Math.PI * 2,
    createdAt,
    lifetime,
    variant: Math.floor(Math.random() * 4),
  });
}

const IMPACT_MATERIALS = {
  grass: { clods: ['#484527', '#443623', '#555527'], dust: ['#907855', '#786642'], lift: 1 },
  mud: { clods: ['#36291b', '#4c3724', '#271f19'], dust: ['#675137', '#59432f'], lift: 0.84 },
  road: { clods: ['#6c5d4a', '#897861', '#484032'], dust: ['#c1ac88', '#ad9878'], lift: 0.73 },
  building: { clods: ['#865842', '#6e6254', '#aea28b'], dust: ['#b5ab9e', '#9a897a'], lift: 0.55 },
};

function spawnSubParticles(p: Particle, subs: SubState[]) {
  const { type, position: pos, normal, scale: effectScale = 1, createdAt } = p;
  const config = getConfig(type);
  const lifetime = config.lifetime;
  const s = effectScale;
  const sc = (count: number) => Math.max(1, Math.floor(count * s));
  const sv = Math.sqrt(s);

  const n = normal
    ? new THREE.Vector3(normal.x, normal.y, normal.z).normalize()
    : new THREE.Vector3(0, 1, 0);

  // Tangent basis around the surface normal, shared by all jets and rings.
  const t1 = new THREE.Vector3().crossVectors(n, Math.abs(n.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize();
  const t2 = new THREE.Vector3().crossVectors(n, t1).normalize();

  const randomConeVector = (spread: number) => {
    const angle = Math.random() * Math.PI * 2;
    const radius = Math.random() * spread;
    return n.clone().addScaledVector(t1, Math.cos(angle) * radius)
      .addScaledVector(t2, Math.sin(angle) * radius).normalize();
  };

  const add = (type: SubState['type'], ox: number, oy: number, oz: number, vx: number, vy: number, vz: number, scale: number, color: string, life: number, rot: number) =>
    pushSub(subs, p.id, type, pos, ox, oy, oz, vx, vy, vz, scale, color, life, rot, createdAt, lifetime);

  const cone = (type: SubState['type'], spread: number, speed: number, scale: number, color: string, life: number, rot: number) => {
    const v = randomConeVector(spread).multiplyScalar(speed);
    add(type, 0, 0, 0, v.x, v.y, v.z, scale, color, life, rot);
  };

  const jet = (type: SubState['type'], distance: number, spread: number, speed: number, scale: number, color: string, life: number, rot: number) => {
    const v = randomConeVector(spread);
    add(
      type,
      v.x * distance,
      v.y * distance,
      v.z * distance,
      v.x * speed,
      v.y * speed,
      v.z * speed,
      scale,
      color,
      life,
      rot,
    );
  };

  // Material pushed outward along the surface.
  const ring = (type: SubState['type'], count: number, speedMin: number, speedMax: number, lift: number, scaleMin: number, scaleMax: number, colors: string[], lifeMin: number, lifeMax: number) => {
    const total = sc(count);
    for (let i = 0; i < total; i++) {
      const angle = (i / total) * Math.PI * 2 + Math.random() * 0.6;
      const speed = (speedMin + Math.random() * (speedMax - speedMin)) * sv;
      const c = Math.cos(angle);
      const sn = Math.sin(angle);
      const dx = t1.x * c + t2.x * sn;
      const dy = t1.y * c + t2.y * sn;
      const dz = t1.z * c + t2.z * sn;
      add(
        type,
        dx * 0.4 * s + n.x * 0.2 * s, dy * 0.4 * s + n.y * 0.2 * s, dz * 0.4 * s + n.z * 0.2 * s,
        dx * speed + n.x * lift * sv, dy * speed + n.y * lift * sv, dz * speed + n.z * lift * sv,
        (scaleMin + Math.random() * (scaleMax - scaleMin)) * s,
        colors[i % colors.length],
        lifeMin + Math.random() * (lifeMax - lifeMin),
        (Math.random() - 0.5) * 1.6,
      );
    }
  };

  if (type === 'hit_ground' || type === 'he_hit_ground') {
    const blast = type === 'he_hit_ground';
    const world = useGameStore.getState();
    const surface = p.impact?.building ? 'building'
      : sampleGroundSurface(pos.x, pos.z, world.roadNetwork, world.farmlands, world.buildings, world.yards).kind;
    const { dust, clods, lift } = IMPACT_MATERIALS[surface];
    const force = blast ? 1.4 : 1;
    const drift = p.impact?.direction?.clone().projectOnPlane(n) ?? new THREE.Vector3();
    if (surface === 'building') drift.set(0, 0, 0);

    if (blast) {
      add('flash', n.x * 0.45, n.y * 0.45, n.z * 0.45, 0, 0, 0, 7.4 * s, '#ffcd81', 0.085, 0);
      for (let i = 0; i < sc(8); i++) cone('fireball', 1.35, (4 + Math.random() * 6) * sv,
        (3.1 + Math.random() * 2) * s, i % 3 ? '#ff871f' : '#ffd390', 0.17 + Math.random() * 0.11, 1.4);
      ring('spark', 16, 7, 18, 6, 0.18, 0.31, ['#ffbf51', '#ff8030'], 0.1, 0.26);
    }
    // A handful of continuous jets with narrow tips. The lower, slower puffs
    // fill in behind the crest so the strike stays connected to its crater.
    for (let i = 0; i < sc(blast ? 7 : 5); i++) {
      const dir = randomConeVector(i === 0 ? 0.1 : 0.82);
      const speed = (i === 0 ? 18 : 9 + Math.random() * 8) * sv * force * lift;
      dir.addScaledVector(drift, blast ? 0.12 : 0.36).multiplyScalar(speed);
      for (let j = 1; j <= 5; j++) {
        const t = j / 5;
        add('dirt', 0, 0, 0, dir.x * t, dir.y * t, dir.z * t,
          (3.1 - 1.55 * t + Math.random() * 0.6) * s * force, clods[i % clods.length],
          0.86 - t * 0.24 + Math.random() * 0.25, (Math.random() - 0.5) * 2.4);
      }
    }
    ring('dirt', 10, 3 * force, 7 * force, 1.5, 1.6 * force, 2.5 * force, dust, 0.48, 0.77);
    for (let i = 0; i < sc(blast ? 10 : 6); i++) {
      cone('smoke', 1.6, (1.4 + Math.random() * 3) * sv, (2.3 + Math.random() * 1.5) * s * force,
        dust[i % dust.length], 1.15 + Math.random() * 0.65, (Math.random() - 0.5) * 1.4);
      subs[subs.length - 1].createdAt += 50 + i * 24;
    }
    for (let i = 0; i < sc(blast ? 30 : 20); i++) {
      const v = randomConeVector(1.45).addScaledVector(drift, 0.25).multiplyScalar((6 + Math.random() * 10) * sv * force);
      add('debris', 0, 0, 0, v.x, v.y, v.z, (0.055 + Math.random() * 0.15) * s * force,
        clods[i % clods.length], 1.2 + Math.random() * 0.4, 0);
    }
  } else if (type === 'hit_penetrate') {
    const ox = n.x * 0.18 * s;
    const oy = n.y * 0.18 * s;
    const oz = n.z * 0.18 * s;
    add('impactFlash', ox, oy, oz, 0, 0, 0, 2.6 * s, '#fffaf0', 0.05, 0);
    add('impactFlash', ox, oy, oz, 0, 0, 0, 1.8 * s, '#ff9136', 0.1, 0);
    // Short tongue of flame blown back out of the breach.
    for (let i = 0; i < sc(3); i++) jet('fireball', 0.2 * s, 0.42, (3 + Math.random() * 3) * sv,
      (0.8 + Math.random() * 0.65) * s, i === 0 ? '#ffd08a' : '#ff6a1a', 0.095 + Math.random() * 0.045, (Math.random() - 0.5) * 2);
    // Molten spall and burning fragments thrown back out of the breach.
    for (let i = 0; i < sc(26); i++) {
      cone('impactSpark', 1.3, (10 + Math.random() * 16) * sv, (0.26 + Math.random() * 0.16) * s, i < 8 ? '#fff4c8' : (i < 18 ? '#ffc04a' : '#ff7a14'), 0.12 + Math.random() * 0.18, 0);
    }
    for (let i = 0; i < sc(10); i++) cone('spark', 0.9, (5 + Math.random() * 6) * sv, 0.34 * s, '#ff9a2a', 0.3 + Math.random() * 0.25, 0);
    // Glowing hole that cools from yellow to dull red.
    add('ember', n.x * 0.05 * s, n.y * 0.05 * s, n.z * 0.05 * s, 0, 0, 0, 0.64 * s, '#ff8528', 0.55, 0);
    // Smoke leaking out of the breach.
    for (let i = 0; i < sc(7); i++) {
      cone('smoke', 0.75, (1.1 + Math.random() * 2.1) * sv, (1.2 + Math.random() * 0.9) * s,
        i < 4 ? '#201d19' : '#3d342d', 0.7 + Math.random() * 0.5, (Math.random() - 0.5) * 2);
      subs[subs.length - 1].createdAt += 65 + i * 38;
    }
  } else if (type === 'ricochet_impact' || type === 'hit_bounce') {
    // Comb the sparks along the departing tracer. A few short chips break away.
    const out = p.impact?.direction ?? t1;
    const side = new THREE.Vector3().crossVectors(out, n).normalize();
    add('impactFlash', n.x * 0.18, n.y * 0.18, n.z * 0.18, 0, 0, 0, 2.5 * s, '#fff7db', 0.14, 0);
    for (let i = 0; i < sc(32); i++) {
      const spread = i % 4 === 0 ? 0.85 : 0.22;
      const v = out.clone().addScaledVector(side, (Math.random() - 0.5) * spread * 2)
        .addScaledVector(n, Math.random() * spread).normalize().multiplyScalar((14 + Math.random() * 29) * sv);
      add('impactSpark', n.x * 0.1, n.y * 0.1, n.z * 0.1, v.x, v.y, v.z, (0.18 + Math.random() * 0.27) * s,
        i % 3 ? '#fff5ce' : '#ffad38', 0.18 + Math.random() * 0.26, 0);
    }
    const wisps = sc(5);
    for (let i = 0; i < wisps; i++) {
      const d = i * 0.27 * s;
      add('smoke', out.x * d, out.y * d, out.z * d, out.x * 3, out.y * 3, out.z * 3,
        (0.7 - i / wisps * 0.4) * s, '#a1998d', 0.66 - i / wisps * 0.3, 1);
    }
  } else if (type === 'non_pen_impact') {
    // A stopped round throws a flat fan across the plate and leaves a pale puff.
    add('impactFlash', n.x * 0.2, n.y * 0.2, n.z * 0.2, 0, 0, 0, 2.8 * s, '#fff4dc', 0.17, 0);
    ring('impactSpark', 32, 5, 23, 2.8, 0.14, 0.37, ['#ffe18a', '#fff9dc', '#ff9428'], 0.19, 0.42);
    for (let i = 0; i < sc(7); i++) cone('spark', 1.2, (4 + Math.random() * 7) * sv, 0.28 * s, '#ffe9ac', 0.32, 0);
    for (let i = 0; i < sc(4); i++) cone('smoke', 1.1, (1.5 + Math.random() * 2) * sv,
      (1.1 + Math.random() * 0.7) * s, i % 2 ? '#89857c' : '#b4ac9f', 0.76 + Math.random() * 0.32, 1.2);
    if (p.impact?.blast) {
      for (let i = 0; i < sc(6); i++) cone('fireball', 1.6, (3 + Math.random() * 5) * sv,
        (1.8 + Math.random()) * s, '#ff8b42', 0.36 + Math.random() * 0.22, 1.6);
    }
  } else if (type === 'he_hit_penetrate') {
    const ox = n.x * 0.25 * s;
    const oy = n.y * 0.25 * s;
    const oz = n.z * 0.25 * s;
    add('impactFlash', ox, oy, oz, 0, 0, 0, 3.4 * s, '#fff4e0', 0.05, 0);
    add('impactFlash', ox, oy, oz, 0, 0, 0, 2.4 * s, '#ffb060', 0.09, 0);
    for (let i = 0; i < sc(4); i++) cone('fireball', 1.0, (2.5 + Math.random() * 3) * sv, (1.8 + Math.random() * 1.5) * s, i < 2 ? '#ffd08a' : '#ff5a14', 0.14 + Math.random() * 0.1, (Math.random() - 0.5) * 2);
    for (let i = 0; i < sc(20); i++) cone('impactSpark', 1.5, (12 + Math.random() * 14) * sv, (0.28 + Math.random() * 0.14) * s, i < 8 ? '#fff0b8' : '#ffa030', 0.14 + Math.random() * 0.16, 0);
    add('ember', n.x * 0.05 * s, n.y * 0.05 * s, n.z * 0.05 * s, 0, 0, 0, 0.8 * s, '#ff9a40', 0.5, 0);
    for (let i = 0; i < sc(8); i++) cone('smoke', 1.0, (1 + Math.random() * 2) * sv, (2.0 + Math.random() * 2) * s, i < 4 ? '#221f1c' : '#3a3632', 0.7 + Math.random() * 0.3, (Math.random() - 0.5) * 2);
  } else if (type === 'tank_explosion') {
    // Staggered bursts around the wreck share one flash and pressure wave.
    const radialBurst = (
      subType: SubState['type'],
      count: number,
      radius: number,
      lateralSpeedMin: number,
      lateralSpeedMax: number,
      upSpeedMin: number,
      upSpeedMax: number,
      scaleMin: number,
      scaleMax: number,
      colorA: string,
      colorB: string,
      lifeMin: number,
      lifeMax: number,
      rotScale: number,
    ) => {
      for (let i = 0; i < sc(count); i++) {
        const angle = Math.random() * Math.PI * 2;
        const radiusJitter = radius * (0.35 + Math.random() * 0.65);
        const ox = Math.cos(angle) * radiusJitter * s;
        const oz = Math.sin(angle) * radiusJitter * s;
        const oy = Math.random() * 0.9 * s;
        const lateralSpeed = (lateralSpeedMin + Math.random() * (lateralSpeedMax - lateralSpeedMin)) * sv;
        const upSpeed = (upSpeedMin + Math.random() * (upSpeedMax - upSpeedMin)) * sv;
        add(
          subType,
          ox,
          oy,
          oz,
          Math.cos(angle) * lateralSpeed,
          upSpeed,
          Math.sin(angle) * lateralSpeed,
          (scaleMin + Math.random() * (scaleMax - scaleMin)) * s,
          i % 2 ? colorA : colorB,
          lifeMin + Math.random() * (lifeMax - lifeMin),
          (Math.random() - 0.5) * rotScale,
        );
      }
    };

    // Life multipliers are fractions of the 2200 ms lifetime.
    const delayed = (ms: number) => { subs[subs.length - 1].createdAt += ms; };
    add('flash', 0, 0.6 * s, 0, 0, 0, 0, 10.0 * s, '#fff2cb', 0.055, 0);
    add('flash', 0, 0.8 * s, 0, 0, 0, 0, 7.5 * s, '#ffa743', 0.1, 0);
    // Rolling fireball: a knot of hot gas that billows up and outward over
    // about a second, ten metres and more across as the ammunition goes up.
    for (let i = 0; i < sc(14); i++) {
      const angle = Math.random() * Math.PI * 2;
      const out = 0.6 + Math.random() * 1.6;
      add('blastFire', Math.cos(angle) * out * 0.5 * s, (0.4 + Math.random() * 1.2) * s, Math.sin(angle) * out * 0.5 * s,
        Math.cos(angle) * out * 2.2 * sv, (3.5 + Math.random() * 4.5) * sv, Math.sin(angle) * out * 2.2 * sv,
        (4.2 + Math.random() * 3.4) * s, i < 5 ? '#fff0c8' : '#ffb35a', 0.45 + Math.random() * 0.25, (Math.random() - 0.5) * 1.4);
      delayed(i < 5 ? Math.random() * 45 : 75 + Math.random() * 200);
    }
    radialBurst('fireball', 10, 1.4, 2.5, 5.5, 2.5, 6.5, 2.6, 4.4, '#ffe0b0', '#ff9f3c', 0.12, 0.24, 2.0);
    // Black smoke boils out of the fire and climbs into a leaning column.
    radialBurst('smoke', 22, 2.3, 2.3, 5.5, 5.5, 10.0, 2.8, 4.6, '#141414', '#2e2822', 1.4, 2.0, 1.2);
    for (let i = subs.length - sc(22); i < subs.length; i++) subs[i].createdAt += 110 + Math.random() * 350;
    // The column: dense puffs released in a stream, each rising and swelling.
    for (let i = 0; i < sc(14); i++) {
      add('plume', (Math.random() - 0.5) * 2.0 * s, (1.2 + Math.random()) * s, (Math.random() - 0.5) * 2.0 * s,
        (Math.random() - 0.5) * 1.4, (5.5 + Math.random() * 3.5) * sv, (Math.random() - 0.5) * 1.4,
        (3.6 + Math.random() * 2.2) * s, i % 2 ? '#141210' : '#201d1a', 2.8 + Math.random() * 1.2, (Math.random() - 0.5) * 0.5);
      const plume = subs[subs.length - 1];
      _tmpColor.set('#57534d');
      plume.r2 = _tmpColor.r; plume.g2 = _tmpColor.g; plume.b2 = _tmpColor.b;
      delayed(250 + i * 90);
    }
    radialBurst('smoke', 12, 2.6, 5.0, 8.0, 0.6, 1.8, 2.4, 3.6, '#2b2620', '#4a4034', 1.0, 1.4, 1.6);
    radialBurst('impactSpark', 48, 1.4, 7, 19, 2, 16, 0.22, 0.46, '#ffe197', '#ff801a', 0.28, 0.59, 0);
    // A fast, low dust front at the foot of the blast.
    const baseY = getTerrainMeshHeight(pos.x, pos.z) - pos.y + 0.32;
    const count = sc(18);
    for (let i = 0; i < count; i++) {
      const a = (i + Math.random() * 0.7) * 2 * Math.PI / count;
      const speed = (11 + Math.random() * 9) * sv;
      add('smoke', Math.cos(a) * 2, baseY, Math.sin(a) * 2, Math.cos(a) * speed, 0.9, Math.sin(a) * speed,
        (1.7 + Math.random()) * s, '#9a896a', 0.54 + Math.random() * 0.38, 0.8);
      delayed(65 + Math.random() * 90);
    }
    // Torn metal and stowage, lit and heavy.
    radialBurst('debris', 16, 1.5, 6.0, 12.0, 4.0, 11.0, 0.12, 0.32, '#2e2a26', '#141312', 1.1, 1.5, 0);
  } else if (type === 'fire') {
    // Tight white ignition, then an expanding tongue that breaks into orange lobes.
    add('muzzleFlash', n.x * 0.46 * s, n.y * 0.46 * s, n.z * 0.46 * s, 0, 0, 0, 5.1 * s, '#ffe2ab', 0.076, 0);
    add('muzzleFlash', n.x * 1.2 * s, n.y * 1.2 * s, n.z * 1.2 * s, 0, 0, 0, 3.6 * s, '#ff992e', 0.098, 0);
    const lobes = Math.max(4, sc(11));
    for (let i = 0; i < lobes; i++) {
      const reach = (i + Math.random() * 0.6) / lobes;
      const width = 0.85 + 1.35 * Math.sin(Math.PI * Math.sqrt(reach));
      jet('muzzleFireball', (0.25 + 3.4 * reach) * s, 0.18, (2 + 15 * reach) * sv,
        width * s, reach < 0.45 ? '#ffdd89' : '#ff7a20', 0.105 + Math.random() * 0.035, (Math.random() - 0.5) * 3);
    }
    // Split the smoke to either side and leave a thinner wisp at the muzzle.
    for (let i = 0; i < sc(12); i++) {
      const sign = i % 2 ? 1 : -1;
      const v = randomConeVector(0.38).multiplyScalar((3 + Math.random() * 5) * sv)
        .addScaledVector(t1, sign * (2 + Math.random() * 4) * sv);
      const d = (0.42 + Math.random() * 1.4) * s;
      add('muzzleSmoke', n.x * d, n.y * d, n.z * d, v.x, v.y + 0.8, v.z,
        (1.4 + Math.random() * 1.25) * s, i % 3 ? '#d8d0c3' : '#918e88',
        0.65 + Math.random() * 0.65, sign * (0.5 + Math.random() * 1.6));
      subs[subs.length - 1].createdAt += 36 + Math.random() * 90;
    }
    for (let i = 0; i < sc(4); i++) {
      jet('muzzleSmoke', 0.1 * s, 0.54, (1.4 + Math.random() * 2) * sv, (0.8 + Math.random() * 0.7) * s,
        '#c6c0b5', 1.4 + Math.random() * 0.85, (Math.random() - 0.5) * 1.4);
      subs[subs.length - 1].createdAt += 100 + i * 65;
    }

    // Muzzle blast lifts a ring of dust off the ground beneath and ahead of the barrel.
    const blastX = pos.x + n.x * 1.5 * s;
    const blastZ = pos.z + n.z * 1.5 * s;
    const groundY = getTerrainHeight(blastX, blastZ);
    const clearance = pos.y + n.y * 1.5 * s - groundY;
    const blastReach = 5.0 * sv;
    if (clearance < blastReach && clearance > -0.5) {
      const strength = 1 - Math.max(0, clearance) / blastReach;
      const horiz = Math.hypot(n.x, n.z) || 1;
      const fx = n.x / horiz;
      const fz = n.z / horiz;
      const count = sc(Math.round(16 * strength) + 4);
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2 + Math.random() * 0.5;
        // Bias the ring forward along the line of fire.
        const rx = Math.cos(angle) + fx * 0.8;
        const rz = Math.sin(angle) + fz * 0.8;
        const rl = Math.hypot(rx, rz) || 1;
        const speed = (7 + Math.random() * 8) * sv * (0.5 + strength * 0.5);
        add(
          'muzzleSmoke',
          blastX - pos.x + (rx / rl) * 0.5 * s, groundY - pos.y + 0.35 * s, blastZ - pos.z + (rz / rl) * 0.5 * s,
          (rx / rl) * speed, 0.6 + Math.random() * 0.8, (rz / rl) * speed,
          (1.4 + Math.random() * 1.2) * s,
          i % 2 ? '#b8a582' : '#a39070',
          0.6 + Math.random() * 0.3,
          (Math.random() - 0.5) * 1.6,
        );
      }
    }
  } else if (type === 'burning_smoke') {
    // Wreck plume: dense dark puffs off the engine deck that rise, swell,
    // drift downwind and dilute toward grey. Scale is the current density.
    const puffs = Math.random() < s ? 2 : 1;
    for (let i = 0; i < puffs; i++) {
      add('plume',
        (Math.random() - 0.5) * 1.6, Math.random() * 0.4, (Math.random() - 0.5) * 1.6,
        (Math.random() - 0.5) * 0.9, 3.0 + Math.random() * 1.6, (Math.random() - 0.5) * 0.9,
        (2.1 + Math.random() * 1.3) * (0.6 + 0.4 * s), i === 0 ? '#141210' : '#221f1c',
        0.8 + Math.random() * 0.2, (Math.random() - 0.5) * 0.4);
      const sub = subs[subs.length - 1];
      _tmpColor.set(Math.random() < 0.5 ? '#5d5953' : '#6f6a63');
      sub.r2 = _tmpColor.r; sub.g2 = _tmpColor.g; sub.b2 = _tmpColor.b;
    }
  } else if (type === 'wreck_fire') {
    // Flames licking out of hatches and the engine deck at the plume's base.
    for (let i = 0; i < 2; i++) {
      add('wreckFire',
        (Math.random() - 0.5) * 1.1, Math.random() * 0.3, (Math.random() - 0.5) * 1.1,
        (Math.random() - 0.5) * 0.3, 1.2 + Math.random() * 1.2, (Math.random() - 0.5) * 0.3,
        (1.1 + Math.random() * 0.9) * s, Math.random() < 0.35 ? '#ffc46a' : '#ff6a1c',
        0.55 + Math.random() * 0.45, (Math.random() - 0.5) * 3);
    }
  } else if (type === 'tree_hit') {
    add('flash', 0, 0, 0, 0, 0, 0, 2.0 * s, '#ffcc66', 0.15, 0);
    for (let i = 0; i < sc(10); i++) cone('debris', 2.0, (6 + Math.random() * 6) * sv, (0.12 + Math.random() * 0.16) * s, i < 5 ? '#8b6914' : '#5c3a1e', 1.8 + Math.random() * 0.6, 0);
    for (let i = 0; i < sc(4); i++) cone('smoke', 1.0, (1 + Math.random() * 2) * sv, (1.5 + Math.random()) * s, '#2d5a1e', 0.8, (Math.random() - 0.5) * 2);
  } else if (type === 'hedge_crush') {
    // A tank bursting through a hedge or bush: a wide spray of fluttering leaves
    // thrown clear of the fenders, snapped twigs, and disturbed bank dust.
    const LEAVES = ['#3d5e24', '#56752e', '#2e4a1b', '#6d7d34', '#736034'];
    const TWIGS = ['#4e3d28', '#655033', '#3b2e1e'];
    const leafCount = sc(24);
    for (let i = 0; i < leafCount; i++) {
      const angle = (i / leafCount) * Math.PI * 2 + Math.random() * 0.5;
      const radial = 0.5 + Math.random() * 1.1;
      const lateral = (2.6 + Math.random() * 3.8) * sv;
      const lift = (4.2 + Math.random() * 4.2) * sv;
      add('leaf',
        Math.cos(angle) * radial, Math.random() * 0.65, Math.sin(angle) * radial,
        Math.cos(angle) * lateral + n.x * 2.2 * sv,
        lift,
        Math.sin(angle) * lateral + n.z * 2.2 * sv,
        (0.22 + Math.random() * 0.22) * (0.75 + 0.25 * s),
        LEAVES[i % LEAVES.length],
        0.78 + Math.random() * 0.45,
        (Math.random() - 0.5) * 6,
      );
    }
    for (let i = 0; i < sc(8); i++) {
      cone('debris', 1.8, (4.2 + Math.random() * 3.8) * sv, (0.09 + Math.random() * 0.11) * (0.75 + 0.25 * s), TWIGS[i % TWIGS.length], 0.75 + Math.random() * 0.35, 0);
    }
    for (let i = 0; i < sc(4); i++) {
      cone('dirt', 1.5, (1.6 + Math.random() * 1.8) * sv, (0.75 + Math.random() * 0.55) * s, i % 2 ? '#5a5234' : '#6f6448', 0.45 + Math.random() * 0.25, (Math.random() - 0.5) * 2);
    }
    for (let i = 0; i < sc(3); i++) {
      cone('smoke', 1.4, (0.9 + Math.random() * 1.2) * sv, (1.5 + Math.random() * 0.9) * s, '#7d7356', 0.55 + Math.random() * 0.25, (Math.random() - 0.5) * 2);
    }
  } else if (type === 'building_scrape') {
    // Hull slamming or scraping against masonry: chipped stone/brick and plaster dust, no flash.
    const MASONRY = ['#8c7a65', '#6e6254', '#a69882', '#7d503e'];
    for (let i = 0; i < sc(12); i++) {
      cone('debris', 1.6, (2.4 + Math.random() * 3.8) * sv, (0.08 + Math.random() * 0.12) * s, MASONRY[i % MASONRY.length], 0.8 + Math.random() * 0.4, 0);
    }
    for (let i = 0; i < sc(4); i++) {
      cone('dirt', 1.3, (1.1 + Math.random() * 1.5) * sv, (0.65 + Math.random() * 0.55) * s, i % 2 ? '#9a8e7a' : '#7f7566', 0.5 + Math.random() * 0.25, (Math.random() - 0.5) * 2);
    }
    for (let i = 0; i < sc(3); i++) {
      cone('smoke', 1.2, (0.7 + Math.random() * 1.1) * sv, (1.2 + Math.random() * 0.8) * s, '#b2a896', 0.65 + Math.random() * 0.25, (Math.random() - 0.5) * 2);
    }
  } else if (type === 'dust') {
    add('smoke', 0, 0, 0,
      (Math.random() - 0.5) * 2, Math.random() * 1.5 + 0.5, (Math.random() - 0.5) * 2,
      config.size, config.color, 1, (Math.random() - 0.5) * 2
    );
  } else if (type === 'track_mud') {
    // Normal is the throw direction off the sprocket (behind the track, tilted up).
    // Scale is track-speed intensity, so clod size only grows gently with it.
    const MUD = ['#3a2a18', '#4a3520', '#2e2114', '#55402a'];
    const clod = 0.7 + 0.3 * s;
    for (let i = 0; i < sc(5); i++) cone('debris', 0.55, (2.5 + Math.random() * 4) * sv, (0.06 + Math.random() * 0.09) * clod, MUD[i % MUD.length], 0.55 + Math.random() * 0.35, 0);
    for (let i = 0; i < sc(2); i++) cone('dirt', 0.9, (0.8 + Math.random() * 1.4) * sv, (0.7 + Math.random() * 0.6) * clod, i % 2 ? '#5a4630' : '#6b5538', 0.45 + Math.random() * 0.35, (Math.random() - 0.5) * 1.6);
    add('smoke', 0, 0.1, 0, (Math.random() - 0.5) * 0.6, 0.3 + Math.random() * 0.4, (Math.random() - 0.5) * 0.6, (1.0 + Math.random() * 0.5) * clod, '#7a6446', 0.7 + Math.random() * 0.3, (Math.random() - 0.5) * 1.2);
  } else if (type === 'track_grass') {
    // Torn turf and root soil flicked off the track, with only a faint haze.
    const TURF = ['#343f1e', '#3d4822', '#2f2616', '#44381f'];
    const bit = 0.7 + 0.3 * s;
    for (let i = 0; i < sc(4); i++) cone('debris', 0.7, (2 + Math.random() * 3.5) * sv, (0.035 + Math.random() * 0.045) * bit, TURF[i % TURF.length], 0.5 + Math.random() * 0.3, 0);
    for (let i = 0; i < sc(2); i++) cone('dirt', 0.8, (0.8 + Math.random() * 1.2) * sv, (0.35 + Math.random() * 0.3) * bit, i % 2 ? '#4a4128' : '#5a5033', 0.4 + Math.random() * 0.3, (Math.random() - 0.5) * 1.6);
    if (Math.random() < 0.5 + 0.4 * Math.min(1, s)) {
      add('smoke', 0, 0.15, 0, (Math.random() - 0.5) * 0.5, 0.25 + Math.random() * 0.35, (Math.random() - 0.5) * 0.5, (0.8 + Math.random() * 0.5) * bit, '#8c8a64', 0.55 + Math.random() * 0.25, (Math.random() - 0.5) * 1.2);
    }
  } else if (type === 'dust_low') {
    add('smoke', 0, 0, 0,
      (Math.random() - 0.5) * 1, Math.random() * 0.3 + 0.1, (Math.random() - 0.5) * 1,
      config.size, config.color, 1, (Math.random() - 0.5) * 1
    );
  }
}

// Transient point light plus persistent ground crater for each effect type.
function spawnSecondaryEffects(p: Particle) {
  const { type, position: pos, normal, scale: s = 1 } = p;
  const nx = normal?.x ?? 0;
  const ny = normal?.y ?? 1;
  const nz = normal?.z ?? 0;
  const sv = Math.sqrt(s);
  const light = (offset: number, color: string, intensity: number, range: number, duration: number, flicker = false) =>
    queueFlashLight({
      x: pos.x + nx * offset, y: pos.y + ny * offset, z: pos.z + nz * offset,
      color, intensity, range, duration, flicker,
    });

  const shock = (offset: number, radius: number, duration: number, strength: number) =>
    queueShockwave({
      position: new THREE.Vector3(pos.x + nx * offset, pos.y + ny * offset, pos.z + nz * offset),
      radius, duration, strength,
    });

  switch (type) {
    case 'fire':
      light(1.0 * s, '#ffb866', 60 * Math.pow(s, 1.5), 16 * sv, 90);
      // The refraction pass also crosses the foreground tank. Keep the
      // ripple smaller than the suspension motion so it cannot bend the hull.
      shock(1.2 * s, 14 * sv, 330, 1.35 * sv);
      break;
    case 'hit_penetrate':
      light(1.4, '#ffd49a', 18 * s, 9 * sv, 110);
      break;
    case 'non_pen_impact':
      if (p.impact?.blast) {
        light(1.5, '#ffa050', 70 * s, 15 * sv, 200);
        shock(0.5, 12 * sv, 350, 9 * sv);
      } else light(1.2, '#ffc070', 12 * s, 8 * sv, 80);
      break;
    case 'ricochet_impact':
    case 'hit_bounce':
      light(1.2, '#ffc070', 12 * s, 8 * sv, 80);
      break;
    case 'he_hit_ground':
    case 'he_hit_penetrate':
      light(1.5, '#ffa050', 80 * s, 18 * sv, 220);
      shock(0.5, 16 * sv, 420, 8 * sv);
      break;
    case 'tank_explosion':
      light(3.0, '#ff9040', 450 * s, 40 * sv, 1300, true);
      shock(1.2, 32 * sv, 650, 12 * sv);
      break;
    default:
      break;
  }

  // Craters only on ground-facing surfaces; walls may later collapse or move.
  if (!p.impact?.building && normal && ny > 0.6) {
    if (type === 'hit_ground') {
      queueImpactDecal(pos, normal, (2.4 + Math.random() * 0.6) * s, 'ap');
    } else if (type === 'he_hit_ground') {
      queueImpactDecal(pos, normal, (4.6 + Math.random() * 1.0) * s, 'he');
    }
  }
}

// --- Shared reusable objects ---
const _debrisMat = new THREE.Matrix4();
const _debrisPos = new THREE.Vector3();
const _debrisQuat = new THREE.Quaternion();
const _debrisScale = new THREE.Vector3();
const _debrisEuler = new THREE.Euler();
const debrisGeometry = createClodGeometry();
const debrisMaterial = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, metalness: 0, flatShading: true });
const _viewForward = new THREE.Vector3();

function viewDepth(sub: SubState, camera: THREE.Camera) {
  return (sub.px - camera.position.x) * _viewForward.x
    + (sub.py - camera.position.y) * _viewForward.y + (sub.pz - camera.position.z) * _viewForward.z;
}

export function Particles() {
  const removeParticle = useGameStore((state) => state.removeParticle);

  // Pools (created once)
  // Flashes and flame are drawn readable at range (see the sprite shader).
  const additivePool = useMemo(() => createPointPool(MAX_ADDITIVE, dustTexture, THREE.AdditiveBlending, { readable: true }), []);
  const muzzleAdditivePool = useMemo(
    () => createPointPool(MAX_MUZZLE_ADDITIVE, flashTexture, THREE.AdditiveBlending, { readable: true }),
    []
  );
  // Impact flashes sit just off the armour and respect depth, so they never
  // shine through the hull. A pixel floor keeps hits readable at range.
  const impactAdditivePool = useMemo(
    () => createPointPool(MAX_IMPACT_ADDITIVE, dustTexture, THREE.AdditiveBlending, { minSize: 5, readable: true }),
    []
  );
  const sparks = useMemo(() => createStreakPool(MAX_SPARK, 1.35, 4.5, true), []);
  const puffs = useMemo(() => createPointPool(MAX_PUFFS, puffAtlas, THREE.NormalBlending, { atlas: true }), []);

  // Debris InstancedMesh setup
  const debrisRef = useRef<THREE.InstancedMesh>(null);
  // Allocated up front: setColorAt would add it on the first impact, switching
  // the material to its instance-colour variant and stalling on the compile.
  const debrisColors = useMemo(() => new Float32Array(MAX_DEBRIS * 3), []);

  // State refs
  const subsRef = useRef<SubState[]>([]);
  const processedRef = useRef<Set<string>>(new Set());
  const pendingRemoveRef = useRef<Map<string, number>>(new Map()); // particleId -> removeAt timestamp
  // Keep all alpha-blended puffs in the same depth order, including the hot ones.
  const stage = useMemo(() => ({
    index: new Uint16Array(MAX_PUFFS),
    depth: new Float32Array(MAX_PUFFS),
    size: new Float32Array(MAX_PUFFS),
    opacity: new Float32Array(MAX_PUFFS),
    color: new Float32Array(MAX_PUFFS * 4),
    subs: new Array<SubState>(MAX_PUFFS),
  }), []);

  useFrame(({ camera, scene, gl, size }, frameDelta) => {
    spriteUniforms.uViewHeight.value = size.height * gl.getPixelRatio();
    const state = useGameStore.getState();
    const now = Date.now();
    const subs = subsRef.current;

    // Sun direction in view space and scene fog, shared by every sprite pool.
    spriteUniforms.uSunView.value.copy(SUN_DIRECTION).transformDirection(camera.matrixWorldInverse);
    if (scene.fog instanceof THREE.Fog) {
      spriteUniforms.uFogColor.value.copy(scene.fog.color);
      spriteUniforms.uFogNear.value = scene.fog.near;
      spriteUniforms.uFogFar.value = scene.fog.far;
    }
    camera.getWorldDirection(_viewForward);
    const processed = processedRef.current;
    const pendingRemove = pendingRemoveRef.current;

    // 1. Spawn sub-particles for new effects
    for (const p of state.particles) {
      if (!processed.has(p.id)) {
        processed.add(p.id);
        spawnSubParticles(p, subs);
        spawnSecondaryEffects(p);
        // Schedule store removal based on config lifetime
        const cfg = getConfig(p.type);
        pendingRemove.set(p.id, now + cfg.lifetime + 100); // small buffer
      }
    }

    // 2. Remove expired particles from store
    for (const [id, removeAt] of pendingRemove) {
      if (now >= removeAt) {
        removeParticle(id);
        pendingRemove.delete(id);
      }
    }

    // 3. Clean up processed IDs for particles already gone from store
    const activeIds = state.particles;
    if (processed.size > activeIds.length + pendingRemove.size + 50) {
      const storeIds = new Set(activeIds.map(p => p.id));
      for (const id of processed) {
        if (!storeIds.has(id) && !pendingRemove.has(id)) processed.delete(id);
      }
    }

    // 4. Update physics and populate buffers
    let addIdx = 0;
    let muzzleAddIdx = 0;
    let impactAddIdx = 0;
    let spkIdx = 0;
    let puffCount = 0;
    let debIdx = 0;

    let i = subs.length;
    while (i-- > 0) {
      const sub = subs[i];
      const age = now - sub.createdAt;
      // Delayed subs (a createdAt in the future) wait unseen.
      if (age < 0) continue;
      const progress = Math.min(age / (sub.lifetime * sub.lifeMultiplier), 1);

      if (progress >= 1) {
        // Remove by swap with last
        subs[i] = subs[subs.length - 1];
        subs.pop();
        continue;
      }

      // Do not move a fresh or delayed effect through time before it existed.
      const delta = Math.min(frameDelta, age * 0.001, 0.05);
      if (sub.type === 'debris') {
        if (sub.landedAt === undefined) sub.vy -= 25 * delta;
      } else if (sub.type === 'leaf') {
        // Light torn foliage: strong air drag, gentle gravity and side-to-side flutter.
        if (sub.landedAt === undefined) {
          const drag = Math.max(0, 1 - 2.6 * delta);
          sub.vx = sub.vx * drag + (WIND.x + Math.sin(age * 0.011 + sub.variant * 2.1) * 1.2) * 1.4 * delta;
          sub.vz = sub.vz * drag + (WIND.z + Math.cos(age * 0.013 + sub.variant * 1.7) * 1.2) * 1.4 * delta;
          sub.vy = sub.vy * drag - 5.2 * delta;
        }
      } else if (sub.type === 'spark' || sub.type === 'impactSpark') {
        const drag = 1 - 2.2 * delta;
        sub.vx *= drag;
        sub.vz *= drag;
        sub.vy = sub.vy * drag - 21 * delta;
      } else if (sub.type === 'blastFire') {
        // Hot gas rolls upward fast, then slows and spreads as it cools.
        const drag = 1 - 1.3 * delta;
        sub.vx *= drag;
        sub.vz *= drag;
        sub.vy = sub.vy * drag + 5 * (1 - progress) * delta;
      } else if (sub.type === 'plume') {
        // Buoyancy fades as the puff cools; the wind takes over.
        const drag = 1 - 0.35 * delta;
        sub.vx = sub.vx * drag + WIND.x * 0.35 * delta;
        sub.vz = sub.vz * drag + WIND.z * 0.35 * delta;
        sub.vy = sub.vy * drag + (1 - progress) * 0.6 * delta;
      } else if (sub.type === 'wreckFire') {
        sub.vy += 1.8 * delta;
      } else if (
        sub.type === 'smoke' ||
        sub.type === 'fireball' ||
        sub.type === 'muzzleSmoke' ||
        sub.type === 'muzzleFireball'
      ) {
        const drag = 1 - 2 * delta;
        sub.vx *= drag;
        sub.vy *= drag;
        sub.vz *= drag;
        sub.vy += 1.5 * delta;
      } else if (sub.type === 'dirt') {
        // Thrown earth: heavier than smoke, so the column slows, spreads and sags back.
        const drag = 1 - 1.4 * delta;
        sub.vx *= drag;
        sub.vy *= drag;
        sub.vz *= drag;
        sub.vy -= 7 * delta;
      }

      sub.px += sub.vx * delta;
      sub.py += sub.vy * delta;
      sub.pz += sub.vz * delta;
      sub.rotation += sub.rotSpeed * delta;
      if ((sub.type === 'debris' || sub.type === 'leaf') && sub.landedAt === undefined && sub.vy < 0) {
        // Clods and leaves land on the rendered ground and stay there until they shrink away.
        const rest = getTerrainMeshHeight(sub.px, sub.pz) + sub.baseScale * (sub.type === 'leaf' ? 0.08 : 0.2);
        if (sub.py < rest) {
          sub.py = rest;
          sub.vx = sub.vy = sub.vz = 0;
          sub.landedAt = age;
        }
      }

      // Populate appropriate buffer
      if (sub.type === 'flash') {
        if (addIdx < MAX_ADDITIVE) writeSprite(additivePool, addIdx++, sub, sub.baseScale * (1 + progress * 1.5), 1 - Math.pow(progress, 0.5));
      } else if (sub.type === 'muzzleFlash') {
        if (muzzleAddIdx < MAX_MUZZLE_ADDITIVE) {
          const nearFade = THREE.MathUtils.smoothstep(viewDepth(sub, camera), 0.5, 4);
          writeSprite(muzzleAdditivePool, muzzleAddIdx++, sub, sub.baseScale * (1 + progress * 0.6),
            (1 - progress) ** 2 * 1.8 * nearFade);
        }
      } else if (sub.type === 'impactFlash') {
        if (impactAddIdx < MAX_IMPACT_ADDITIVE) writeSprite(impactAdditivePool, impactAddIdx++, sub, sub.baseScale * (1 + progress * 0.55), (1 - progress) ** 2 * 2.1);
      } else if (sub.type === 'ember') {
        if (impactAddIdx < MAX_IMPACT_ADDITIVE) {
          // Hot metal cools: green and blue drop out first, leaving a dull red glow.
          const cool = 1 - progress;
          writeSprite(impactAdditivePool, impactAddIdx++, sub, sub.baseScale * (1 - progress * 0.45),
            Math.pow(cool, 1.4) * (0.85 + 0.15 * Math.sin(age * 0.04)), sub.r, sub.g * cool, sub.b * cool * cool);
        }
      } else if (sub.type === 'spark' || sub.type === 'impactSpark') {
        if (spkIdx < MAX_SPARK) {
          // Fixed exposure time (independent of frame rate), clipped at the emitter.
          const trail = Math.min(age * 0.001, (sub.type === 'impactSpark' ? 0.032 : 0.018) * (1 - 0.65 * progress));
          const { head, tail, width, color, opacity } = sparks.attrs;
          head.setXYZ(spkIdx, sub.px, sub.py, sub.pz);
          tail.setXYZ(spkIdx, sub.px - sub.vx * trail, sub.py - sub.vy * trail, sub.pz - sub.vz * trail);
          const heat = 1 - progress * progress;
          color.setXYZ(spkIdx, sub.r, sub.g * heat, sub.b * heat * heat);
          width.setX(spkIdx, sub.baseScale * 0.056 * (1 - progress * 0.45));
          opacity.setX(spkIdx, heat);
          spkIdx++;
        }
      } else if (sub.type !== 'debris' && sub.type !== 'leaf') {
        if (puffCount < MAX_PUFFS) {
          const depth = viewDepth(sub, camera);
          let size: number;
          let opacity: number;
          let heat = 0;
          let r = sub.r, g = sub.g, b = sub.b;
          if (sub.type === 'smoke') {
            size = sub.baseScale * (1 + progress * 2);
            opacity = (1 - Math.pow(progress, 1.5)) * 0.6;
            // Smoke thins toward a pale grey as it spreads. A thin veil that stays
            // dark reads blue against the sky.
            const dilute = Math.sqrt(progress) * 0.6;
            r += (SMOKE_DILUTE.r - r) * dilute; g += (SMOKE_DILUTE.g - g) * dilute; b += (SMOKE_DILUTE.b - b) * dilute;
          } else if (sub.type === 'dirt') {
            size = sub.baseScale * (1 + progress * 1.6);
            // Thrown earth is opaque; thin dark puffs over the sky otherwise read blue.
            opacity = (1 - Math.pow(progress, 1.3)) * 0.98;
            const dilute = Math.sqrt(progress) * 0.55;
            r += (DIRT_DILUTE.r - r) * dilute; g += (DIRT_DILUTE.g - g) * dilute; b += (DIRT_DILUTE.b - b) * dilute;
          } else if (sub.type === 'plume') {
            // Swell from a tight dark knot into a broad grey drift.
            size = sub.baseScale * (1 + progress * 4);
            opacity = Math.min(1, progress * 6) * Math.pow(1 - progress, 1.1) * 0.72;
            const dilute = Math.min(1, progress * 1.6);
            r += (sub.r2 - r) * dilute; g += (sub.g2 - g) * dilute; b += (sub.b2 - b) * dilute;
          } else if (sub.type === 'muzzleSmoke') {
            size = sub.baseScale * (1 + progress * 1.9);
            opacity = (1 - progress) * 0.48 * THREE.MathUtils.smoothstep(depth, 0.5, 5);
          } else if (sub.type === 'blastFire') {
            size = sub.baseScale * (0.62 + progress * 1.45);
            opacity = Math.min(1, progress * 14) * (1 - progress ** 3);
            heat = Math.max(0.02, 1.03 - Math.sqrt(progress) * 0.91 + (sub.g - 0.65) * 0.35);
          } else if (sub.type === 'wreckFire') {
            const flicker = Math.sin(age * 0.045 + sub.variant * 1.7);
            size = sub.baseScale * (1.1 - progress * 0.5);
            opacity = Math.min(1, progress * 8) * (1 - progress);
            heat = 0.94 - 0.48 * progress + 0.12 * flicker;
          } else if (sub.type === 'muzzleFireball') {
            size = sub.baseScale * (0.78 + progress * 0.72);
            opacity = (1 - progress ** 1.5) * THREE.MathUtils.smoothstep(depth, 0.8, 6.5);
            heat = 0.9 + 0.25 * sub.g - 0.72 * progress;
          } else {
            // Short flame jets at the point of impact.
            size = sub.baseScale * (0.8 + progress * 1.35);
            opacity = 1 - progress * progress;
            heat = 0.95 + 0.25 * sub.g - 0.8 * progress;
          }
          if (heat > 0) {
            // The temperature ramp supplies the main colour, with a tint per lobe.
            g = 0.72 + 0.28 * g;
            b = 0.6 + 0.4 * b;
          }
          stage.index[puffCount] = puffCount;
          stage.depth[puffCount] = depth;
          stage.subs[puffCount] = sub;
          stage.size[puffCount] = size;
          stage.opacity[puffCount] = opacity;
          stage.color[puffCount * 4] = r;
          stage.color[puffCount * 4 + 1] = g;
          stage.color[puffCount * 4 + 2] = b;
          stage.color[puffCount * 4 + 3] = heat;
          puffCount++;
        }
      } else {
        if (debIdx < MAX_DEBRIS && debrisRef.current) {
          // Tumble in flight, lie still once landed; shrink away instead of fading,
          // because a translucent clod reads as glass against the sky.
          const spin = (sub.landedAt ?? age) * 0.001;
          const isLeaf = sub.type === 'leaf';
          _debrisEuler.set(
            sub.rotation + spin * (isLeaf ? 5.5 : 9),
            sub.rotation * 1.7 + spin * (isLeaf ? 3.8 : 6),
            sub.variant * 0.8 + (isLeaf ? spin * 4.2 : 0),
          );
          _debrisQuat.setFromEuler(_debrisEuler);
          _debrisPos.set(sub.px, sub.py, sub.pz);
          const shrink = progress > 0.75 ? (1 - progress) / 0.25 : 1;
          if (isLeaf) {
            _debrisScale.set(sub.baseScale * 1.25, sub.baseScale * 0.16, sub.baseScale * 0.85).multiplyScalar(shrink);
          } else {
            _debrisScale.set(sub.baseScale, sub.baseScale * 0.6, sub.baseScale * 0.85).multiplyScalar(shrink);
          }
          _debrisMat.compose(_debrisPos, _debrisQuat, _debrisScale);
          debrisRef.current.setMatrixAt(debIdx, _debrisMat);
          debrisRef.current.setColorAt(debIdx, _tmpColor.setRGB(sub.r, sub.g, sub.b));
          debIdx++;
        }
      }
    }

    const order = stage.index.subarray(0, puffCount).sort((a, b) => stage.depth[b] - stage.depth[a]);
    for (let k = 0; k < puffCount; k++) {
      const j = order[k];
      writeSprite(puffs, k, stage.subs[j], stage.size[j], stage.opacity[j],
        stage.color[j * 4], stage.color[j * 4 + 1], stage.color[j * 4 + 2], stage.color[j * 4 + 3]);
    }

    flagPool(additivePool, addIdx);
    flagPool(muzzleAdditivePool, muzzleAddIdx);
    flagPool(impactAdditivePool, impactAddIdx);
    flagPool(puffs, puffCount);
    flushStreaks(sparks, spkIdx, gl);

    // Update debris instanced mesh
    if (debrisRef.current) {
      debrisRef.current.count = debIdx;
      if (debIdx > 0) {
        debrisRef.current.instanceMatrix.needsUpdate = true;
        if (debrisRef.current.instanceColor) debrisRef.current.instanceColor.needsUpdate = true;
      }
    }
  });

  return (
    <group>
      <points geometry={puffs.geometry} material={puffs.material} frustumCulled={false} renderOrder={6} />
      <points geometry={additivePool.geometry} material={additivePool.material} frustumCulled={false} renderOrder={19} />
      <points geometry={muzzleAdditivePool.geometry} material={muzzleAdditivePool.material} frustumCulled={false} renderOrder={20} />
      <points geometry={impactAdditivePool.geometry} material={impactAdditivePool.material} frustumCulled={false} renderOrder={21} />
      <mesh geometry={sparks.geometry} material={sparks.material} frustumCulled={false} renderOrder={22} />
      <instancedMesh
        ref={debrisRef}
        args={[debrisGeometry, debrisMaterial, MAX_DEBRIS]}
        frustumCulled={false}
        castShadow
      >
        <instancedBufferAttribute attach="instanceColor" args={[debrisColors, 3]} />
      </instancedMesh>
    </group>
  );
}
