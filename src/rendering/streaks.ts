import * as THREE from 'three';

// Screen-space capsule between tail and head. Width never drops below a pixel
// minimum so shells stay traceable at long range and when flying away from the camera.
const tracerVertexShader = /* glsl */ `
uniform vec2 uResolution;
uniform float uMinPixelWidth;
attribute vec3 aHead;
attribute vec3 aTail;
attribute vec3 aColor;
attribute float aOpacity;
attribute float aWidth;
varying vec3 vColor;
varying float vOpacity;
// Multiplied by clip w and divided back in the fragment shader: screen-linear interpolation.
varying vec4 vShape;   // along px, across [-1,1], quad extent px, core radius px
varying float vLenPx;
varying float vW;

const float NEAR_CLIP = 0.1;
const float EXTENT = 3.0;

void main() {
  vec3 tailV = (modelViewMatrix * vec4(aTail, 1.0)).xyz;
  vec3 headV = (modelViewMatrix * vec4(aHead, 1.0)).xyz;

  if (tailV.z > -NEAR_CLIP && headV.z > -NEAR_CLIP) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  if (tailV.z > -NEAR_CLIP) tailV = mix(tailV, headV, (-NEAR_CLIP - tailV.z) / (headV.z - tailV.z));
  if (headV.z > -NEAR_CLIP) headV = mix(headV, tailV, (-NEAR_CLIP - headV.z) / (tailV.z - headV.z));

  vec4 tailC = projectionMatrix * vec4(tailV, 1.0);
  vec4 headC = projectionMatrix * vec4(headV, 1.0);
  vec2 halfRes = uResolution * 0.5;
  vec2 tailS = tailC.xy / tailC.w * halfRes;
  vec2 headS = headC.xy / headC.w * halfRes;

  vec2 axis = headS - tailS;
  float lenPx = length(axis);
  vec2 dir = lenPx > 1e-3 ? axis / lenPx : vec2(1.0, 0.0);
  vec2 perp = vec2(-dir.y, dir.x);

  bool isHead = position.x > 0.5;
  vec4 endC = isHead ? headC : tailC;
  vec2 endS = isHead ? headS : tailS;
  float depth = isHead ? -headV.z : -tailV.z;

  float worldPerPixel = 2.0 * depth / (projectionMatrix[1][1] * uResolution.y);
  float projected = aWidth * 0.5 / worldPerPixel;
  float radiusPx = max(projected, uMinPixelWidth * 0.5);
  #ifdef SPARK
    // Subpixel sparks dim at range so a whole fan doesn't merge into a white disc.
    radiusPx = min(radiusPx, 3.0);
    vOpacity = aOpacity * clamp(projected / radiusPx + 0.16, 0.0, 1.0);
  #else
    // Keep a near-camera tail from covering the sight at high magnification.
    radiusPx = min(radiusPx, 2.25 * uMinPixelWidth);
    vOpacity = aOpacity;
  #endif
  float extentPx = radiusPx * EXTENT;

  float capSign = isHead ? 1.0 : -1.0;
  vec2 screen = endS + dir * capSign * extentPx + perp * position.y * extentPx;
  gl_Position = vec4(screen / halfRes * endC.w, endC.z, endC.w);

  float alongPx = isHead ? lenPx + extentPx : -extentPx;
  float w = endC.w;
  vShape = vec4(alongPx, position.y, extentPx, radiusPx) * w;
  vLenPx = lenPx * w;
  vW = w;
  vColor = aColor;
}
`;

const tracerFragmentShader = /* glsl */ `
uniform float uIntensity;
varying vec3 vColor;
varying float vOpacity;
varying vec4 vShape;
varying float vLenPx;
varying float vW;

void main() {
  vec4 shape = vShape / vW;
  float lenPx = vLenPx / vW;
  float alongPx = shape.x;
  float dAlong = alongPx < 0.0 ? -alongPx : max(alongPx - lenPx, 0.0);
  float dAcross = abs(shape.y) * shape.z;
  float d = length(vec2(dAlong, dAcross)) / shape.w;

  float core = exp(-d * d * 1.4);
  // Window the halo so it reaches zero before the quad edge (EXTENT = 3 radii).
  float glow = exp(-d * d * 0.32) * (1.0 - smoothstep(2.0, 3.0, d));
  #ifdef SPARK
  // A thin trailing filament, warm halo and a much hotter leading tip.
  float head = clamp((alongPx + shape.w) / (lenPx + shape.w), 0.0, 1.0);
  float taper = mix(0.12, 1.0, head);
  vec3 rgb = vColor * (glow * 0.24 + core * (0.65 + head * head)) * taper * uIntensity * vOpacity;
  #else
  // Burning base of the shell sits at the head; the streak cools toward the tail.
  float head = clamp(alongPx / max(lenPx, 1.0), 0.0, 1.0);
  float trail = mix(0.16, 1.0, head * head);

  vec3 hot = vec3(1.0, 0.86, 0.66);
  vec3 rgb = (vColor * glow * 0.3 + hot * core) * trail * uIntensity * vOpacity;
  #endif
  if (max(rgb.r, max(rgb.g, rgb.b)) < 0.002) discard;
  gl_FragColor = vec4(rgb, 1.0);
}
`;

// Shells and sparks use the same depth-tested screen-space geometry.
export function createStreakPool(capacity: number, minWidth: number, intensity: number, sparks = false) {
  const geo = new THREE.InstancedBufferGeometry();
  // x: 0 = tail, 1 = head; y: side across the streak.
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    0, -1, 0,  0, 1, 0,  1, -1, 0,  1, 1, 0,
  ]), 3));
  geo.setIndex([0, 2, 1, 1, 2, 3]);
  const head = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  const tail = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  const color = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  const opacity = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
  const width = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
  for (const attr of [head, tail, color, opacity, width]) attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aHead', head);
  geo.setAttribute('aTail', tail);
  geo.setAttribute('aColor', color);
  geo.setAttribute('aOpacity', opacity);
  geo.setAttribute('aWidth', width);
  geo.instanceCount = 0;

  const mat = new THREE.ShaderMaterial({
    defines: sparks ? { SPARK: 1 } : {},
    uniforms: {
      uResolution: { value: new THREE.Vector2(1, 1) },
      uMinPixelWidth: { value: minWidth },
      uIntensity: { value: intensity },
    },
    vertexShader: tracerVertexShader,
    fragmentShader: tracerFragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  return { geometry: geo, material: mat, attrs: { head, tail, color, opacity, width } };
}

export function flushStreaks(pool: ReturnType<typeof createStreakPool>, count: number, gl: THREE.WebGLRenderer) {
  pool.geometry.instanceCount = count;
  if (!count) return;
  gl.getDrawingBufferSize(pool.material.uniforms.uResolution.value);
  for (const attr of Object.values(pool.attrs)) {
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, count * attr.itemSize);
    attr.needsUpdate = true;
  }
}
