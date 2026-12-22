import * as THREE from 'three';
import { SUN_COLOR, SUN_DIRECTION, SUN_INTENSITY } from './sunDirection';

/**
 * Foliage built from many small camera-facing leaf cards with crown normals.
 *
 * A few large crossed planes read as flat cards with a seam down the middle,
 * and fixed cards seen edge-on break the silhouette into shards. Here every
 * card turns to face the viewer around its own centre (spherical for
 * broadleaf crowns and scrub, upright for spruce), while its normal comes from
 * one enclosing crown shape. The mass lights like one body of leaves: a sunlit
 * side, a shaded side and a darker interior.
 *
 * Each vertex stores its card centre as `position` and its corner offset in
 * metres as `cardOffset`. Materials need `patchFoliageMaterial` (colour
 * material) and a matching depth material for shadows, `foliageDepthMaterial`.
 * Geometry carries crown occlusion as vertex colour (`vertexColors: true`).
 */

export interface CrownLobe {
  center: [number, number, number];
  radii: [number, number, number];
  cards: number;
  /** Card edge length range in metres. */
  size: [number, number];
}

function seeded(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

interface Builder {
  positions: number[];
  offsets: number[];
  normals: number[];
  colors: number[];
  uvs: number[];
  indices: number[];
  maxHalfSize: number;
}

function newBuilder(): Builder {
  return { positions: [], offsets: [], normals: [], colors: [], uvs: [], indices: [], maxHalfSize: 0 };
}

type Shade = (point: THREE.Vector3) => { normal: THREE.Vector3; occlusion: number };

/**
 * One card. `tangent`/`bitangent` only spread the shading sample points across
 * the crown, so neighbouring corners pick up slightly different light.
 */
function pushCard(
  builder: Builder, center: THREE.Vector3, width: number, height: number, roll: number,
  tangent: THREE.Vector3, bitangent: THREE.Vector3, shade: Shade,
) {
  const base = builder.positions.length / 3;
  const sample = new THREE.Vector3();
  const cos = Math.cos(roll), sin = Math.sin(roll);
  for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const ox = (u - 0.5) * width, oy = (v - 0.5) * height;
    sample.copy(center).addScaledVector(tangent, ox).addScaledVector(bitangent, oy);
    const { normal, occlusion } = shade(sample);
    builder.positions.push(center.x, center.y, center.z);
    builder.offsets.push(ox * cos - oy * sin, ox * sin + oy * cos);
    builder.normals.push(normal.x, normal.y, normal.z);
    builder.colors.push(occlusion, occlusion, occlusion);
    builder.uvs.push(u, v);
  }
  builder.maxHalfSize = Math.max(builder.maxHalfSize, Math.hypot(width, height) / 2);
  builder.indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
}

function finish(builder: Builder) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(builder.positions, 3));
  geometry.setAttribute('cardOffset', new THREE.Float32BufferAttribute(builder.offsets, 2));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(builder.normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(builder.colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(builder.uvs, 2));
  geometry.setIndex(builder.indices);
  // Positions are card centres; the cards themselves reach further out.
  geometry.computeBoundingSphere();
  geometry.boundingSphere!.radius += builder.maxHalfSize;
  geometry.computeBoundingBox();
  geometry.boundingBox!.expandByScalar(builder.maxHalfSize);
  return geometry;
}

/** Furthest an instanced crown's own bend moves a card, in model units (see `billboardVertex`). */
const CROWN_BEND = 0.65;
/** Share of a card's normal that follows its own lobe rather than the whole crown. */
const LOBE_RELIEF = 0.45;

/**
 * Broadleaf crown: cards spread over the lobes. `shape` is the enclosing
 * ellipsoid. It gives the crown one sunlit and one shaded side; each lobe then
 * turns the light its own way and darkens underneath, so the crown reads as
 * boughs with gaps between them and not as a ball.
 */
export function buildCrown(lobes: CrownLobe[], shape: { center: [number, number, number]; radii: [number, number, number] }, seed: number) {
  const random = seeded(seed);
  const builder = newBuilder();
  const shapeCenter = new THREE.Vector3(...shape.center);
  const shapeRadii = new THREE.Vector3(...shape.radii);
  const local = new THREE.Vector3();
  const bough = new THREE.Vector3();
  let lobe = lobes[0];
  const shade: Shade = (point) => {
    local.subVectors(point, shapeCenter).divide(shapeRadii);
    const depth = Math.min(1, local.length());
    const normal = new THREE.Vector3(local.x / shapeRadii.x, local.y / shapeRadii.y, local.z / shapeRadii.z).normalize();
    // Interior and underside leaves sit in the crown's own shade.
    const height = THREE.MathUtils.clamp(local.y * 0.5 + 0.5, 0, 1);
    bough.set(
      (point.x - lobe.center[0]) / lobe.radii[0],
      (point.y - lobe.center[1]) / lobe.radii[1],
      (point.z - lobe.center[2]) / lobe.radii[2],
    );
    const underside = THREE.MathUtils.clamp(0.5 - bough.y * 0.6, 0, 1);
    normal.lerp(bough.normalize(), LOBE_RELIEF).normalize();
    return { normal, occlusion: THREE.MathUtils.lerp(0.5, 1, depth * 0.55 + height * 0.45) * (1 - 0.34 * underside) };
  };
  const up = new THREE.Vector3(0, 1, 0);
  const direction = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const bitangent = new THREE.Vector3();
  const center = new THREE.Vector3();
  for (lobe of lobes) {
    for (let i = 0; i < lobe.cards; i++) {
      // Fibonacci sphere with jitter: even coverage without visible rows.
      const t = (i + 0.5) / lobe.cards;
      const polar = Math.acos(1 - 2 * t);
      const azimuth = i * 2.39996 + random() * 0.6;
      direction.set(Math.sin(polar) * Math.cos(azimuth), Math.cos(polar), Math.sin(polar) * Math.sin(azimuth));
      const reach = 0.45 + random() * 0.4;
      center.set(
        lobe.center[0] + direction.x * lobe.radii[0] * reach,
        lobe.center[1] + direction.y * lobe.radii[1] * reach,
        lobe.center[2] + direction.z * lobe.radii[2] * reach,
      );
      tangent.crossVectors(Math.abs(direction.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : up, direction).normalize();
      bitangent.crossVectors(direction, tangent).normalize();
      const size = lobe.size[0] + random() * (lobe.size[1] - lobe.size[0]);
      const stretch = 0.84 + random() * 0.32;
      pushCard(builder, center, size * stretch, size / stretch, random() * Math.PI * 2, tangent, bitangent, shade);
    }
  }
  builder.maxHalfSize += CROWN_BEND;
  return finish(builder);
}

export interface ConiferTier {
  y: number;
  width: number;
  height: number;
  offsetX: number;
  offsetZ: number;
  phase: number;
}

/**
 * Spruce crown: each whorl is a ring of upright cards around the trunk,
 * shaded as a cone so the tree darkens toward its base and core.
 */
export function buildConiferCrown(tiers: ConiferTier[]) {
  const builder = newBuilder();
  const top = tiers[tiers.length - 1].y + tiers[tiers.length - 1].height / 2;
  const bottom = tiers[0].y - tiers[0].height / 2;
  const maxWidth = Math.max(...tiers.map((tier) => tier.width));
  const shade: Shade = (point) => {
    const radial = Math.hypot(point.x, point.z);
    const outward = radial > 1e-3 ? new THREE.Vector3(point.x / radial, 0, point.z / radial) : new THREE.Vector3();
    const normal = outward.multiplyScalar(0.85).add(new THREE.Vector3(0, 0.55, 0)).normalize();
    const height = THREE.MathUtils.clamp((point.y - bottom) / (top - bottom), 0, 1);
    const reach = THREE.MathUtils.clamp(radial / (maxWidth * 0.5), 0, 1);
    return { normal, occlusion: THREE.MathUtils.lerp(0.5, 1, height * 0.55 + reach * 0.45) };
  };
  const up = new THREE.Vector3(0, 1, 0);
  tiers.forEach((tier) => {
    // A central card carries the whorl's silhouette; side cards give it depth.
    const axis = new THREE.Vector3(tier.offsetX, tier.y, tier.offsetZ);
    pushCard(builder, axis, tier.width, tier.height, 0, new THREE.Vector3(1, 0, 0), up, shade);
    for (let k = 0; k < 4; k++) {
      const angle = tier.phase + k * (Math.PI / 2);
      const outward = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
      const center = axis.clone().addScaledVector(outward, tier.width * 0.2).add(new THREE.Vector3(0, -tier.height * 0.08, 0));
      pushCard(builder, center, tier.width * 0.62, tier.height * 0.8, (k % 2 === 0 ? 1 : -1) * 0.06,
        new THREE.Vector3(-outward.z, 0, outward.x), up, shade);
    }
  });
  return finish(builder);
}

// Sunlight passing through leaves, as shares of the direct sun: on the side
// turned from the sun, extra when seen against the sun, and what still gets
// through where the shadow map says shade.
const FOLIAGE_THROUGH = 0.3;
// Kept low enough that a hedge against the sun stays green: brighter, the tone
// mapper turned its sunlit leaf cards cream beside the shaded ones.
const FOLIAGE_GLOW = 0.42;
const FOLIAGE_SHADE_LEAK = 0.6;

/** Seconds of wind, shared by every foliage material; whoever owns the weather advances it. */
export const foliageWind = { value: 0 };

const billboardVertex = /* glsl */ `
  #if defined(USE_INSTANCING) && !defined(FOLIAGE_UPRIGHT)
  {
    // One crown mesh serves every broadleaf. Push its boughs about by a
    // smooth wave that differs from tree to tree, so no two share an outline.
    // Scrub sits below the ramp and keeps its shape.
    float own = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453) * 6.2832;
    transformed += sin(transformed.yzx * vec3(0.7, 0.55, 0.75) + own * vec3(1.0, 2.0, 3.0))
      * vec3(0.6, 0.4, 0.6) * smoothstep(1.8, 4.2, transformed.y);
  }
  #endif
  vec4 cardCenter = vec4(transformed, 1.0);
  float cardScale = 1.0;
  // Metres a card moves in a full gust: crowns swing more toward the top;
  // hedges and scrub, which are not instanced, only stir.
  float swayReach = 0.035;
  #ifdef USE_INSTANCING
    cardCenter = instanceMatrix * cardCenter;
    cardScale = 0.5 * (length(instanceMatrix[0].xyz) + length(instanceMatrix[1].xyz));
    swayReach = 0.02 * max(transformed.y, 0.0) * cardScale;
  #endif
  vec4 worldCenter = modelMatrix * cardCenter;
  {
    // Gusts cross the country with the prevailing wind (the grass and the
    // clouds use the same heading); each card also flutters on its own.
    float gust = sin(foliageWind * 0.9 - worldCenter.x * 0.06 - worldCenter.z * 0.024) * 0.6
      + sin(foliageWind * 1.7 - worldCenter.x * 0.13 + worldCenter.z * 0.09) * 0.4;
    float flutter = sin(foliageWind * 4.1 + dot(transformed, vec3(5.3, 3.7, 4.9)));
    worldCenter.xz += vec2(0.93, 0.37) * (0.35 + 0.65 * gust) * swayReach;
    worldCenter.xyz += vec3(flutter, flutter * 0.6, -flutter) * min(swayReach, 0.05) * 0.3;
  }
  #ifdef FOLIAGE_UPRIGHT
    // Turn about the vertical only, so spruce whorls stay upright.
    vec3 toCamera = cameraPosition - worldCenter.xyz;
    vec3 cardRight = normalize(vec3(toCamera.z, 0.0, -toCamera.x) + vec3(1e-4, 0.0, 0.0));
    vec4 mvPosition = viewMatrix * vec4(worldCenter.xyz + (cardRight * cardOffset.x + vec3(0.0, cardOffset.y, 0.0)) * cardScale, 1.0);
  #else
    vec4 mvPosition = viewMatrix * worldCenter;
    mvPosition.xy += cardOffset * cardScale;
  #endif
  gl_Position = projectionMatrix * mvPosition;
`;

function injectBillboard(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.uniforms.foliageWind = foliageWind;
  shader.vertexShader = 'attribute vec2 cardOffset;\nuniform float foliageWind;\n' + shader.vertexShader
    .replace('#include <project_vertex>', billboardVertex)
    // The depth and colour passes face different cameras. Let the receiver
    // follow the wind but keep its footprint inside the spray of leaves to
    // avoid projecting a sharp card-shaped shadow onto its own surface.
    .replace('#include <worldpos_vertex>', `
      vec3 leafPoint = cameraPosition + (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;
      vec4 worldPosition = vec4(mix(worldCenter.xyz, leafPoint, 0.55), 1.0);
    `);
}

/**
 * Colour pass: billboard the cards and keep the crown normal on both faces;
 * Three.js would flip it on back faces and turn half the cards black.
 */
export function patchFoliageMaterial(material: THREE.MeshStandardMaterial, upright: boolean) {
  material.defines = { ...material.defines, FOLIAGE_CANOPY: 1 };
  if (upright) material.defines.FOLIAGE_UPRIGHT = 1;
  material.onBeforeCompile = (shader) => {
    injectBillboard(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      // Retain the gaps between leaves as the texture shrinks. Averaging
      // alpha too early turns a spray of leaves into a solid round patch.
      diffuseColor *= texture2D(map, vMapUv, -0.53);
    `).replace('#include <color_fragment>', `
      #include <color_fragment>
      // The leaf scan already contains shade. Recover some of its darkest
      // tones before lighting it again, keeping the interior occlusion.
      diffuseColor.rgb = diffuseColor.rgb * vec3(0.79, 0.94, 0.84)
        + sqrt(max(diffuseColor.rgb, vec3(0.0))) * vec3(0.07, 0.086, 0.071);
    `).replace('#include <normal_fragment_begin>', `
      #include <normal_fragment_begin>
      normal = normalize(vNormal);
      nonPerturbedNormal = normal;
    `).replace('#include <lights_fragment_end>', `
      #include <lights_fragment_end>
      reflectedLight.directDiffuse *= 0.8;
      #if NUM_DIR_LIGHTS > 0
      {
        // Leaves pass light. The side of a crown turned from the sun is lit
        // through its leaves, yellower than by reflection, and the leaves
        // glow when the view looks through them toward the sun. Without
        // it, every crown and hedge seen against the light was a black
        // cut-out. The crown shades its own far side in the shadow map, so
        // shadow only dims this light; it does not remove it.
        vec3 foliageSun = normalize((viewMatrix * vec4(${SUN_DIRECTION.x.toFixed(4)}, ${SUN_DIRECTION.y.toFixed(4)}, ${SUN_DIRECTION.z.toFixed(4)}, 0.0)).xyz);
        float foliageBack = clamp(0.3 - dot(normal, foliageSun) * 0.7, 0.0, 1.0);
        float foliageGlow = pow(clamp(dot(geometryViewDir, -foliageSun), 0.0, 1.0), 4.0);
        vec3 foliageSunLight = vec3(${(SUN_COLOR.r * SUN_INTENSITY).toFixed(4)}, ${(SUN_COLOR.g * SUN_INTENSITY).toFixed(4)}, ${(SUN_COLOR.b * SUN_INTENSITY).toFixed(4)}) * mix(${FOLIAGE_SHADE_LEAK.toFixed(2)}, 1.0, sunCascadeShadow);
        reflectedLight.directDiffuse += foliageSunLight * BRDF_Lambert(material.diffuseColor * vec3(1.02, 1.16, 0.38))
          * foliageBack * (${FOLIAGE_THROUGH.toFixed(2)} + ${FOLIAGE_GLOW.toFixed(2)} * foliageGlow);
      }
      #endif
    `);
  };
  material.customProgramCacheKey = () => `foliage-cards-v6-${upright ? 'upright' : 'sphere'}`;
}

/** Shadow pass for billboarded cards; the shadow map copies map and alphaTest in. */
export function foliageDepthMaterial(upright: boolean) {
  const material = new THREE.MeshDepthMaterial();
  if (upright) material.defines = { FOLIAGE_UPRIGHT: '' };
  material.onBeforeCompile = injectBillboard;
  material.customProgramCacheKey = () => `foliage-cards-depth-v3-${upright ? 'upright' : 'sphere'}`;
  return material;
}
