import * as THREE from 'three';

/**
 * One field of fair-weather cumulus, read twice: by the light chunk as the
 * shadow on the ground (`sunCascades.ts`) and by the sky as the clouds
 * themselves (`BattlefieldLighting.tsx`). The sky looks up the ground point
 * each piece of cloud shades, so when a shadow crosses the field there is a
 * cloud between that field and the sun, and the land darkens as the sun goes
 * in.
 *
 * The field is two octaves of value noise over world XZ, drifting with the
 * wind. The hash has no sine, so it gives the same pattern on every GPU.
 */

/** Size of the largest cloud features (m). */
export const CLOUD_SCALE = 1450;
/** Drift speed (m/s). */
export const CLOUD_DRIFT_SPEED = 7;
/** Unit drift direction over world XZ. */
export const CLOUD_DRIFT = new THREE.Vector2(0.93, 0.37).normalize();
/** Height of the cloud deck above the ground (m). */
export const CLOUD_ALTITUDE = 1100;
/** Field values where cloud begins and where it is fully thick. */
export const CLOUD_EDGE = [0.51, 0.69] as const;
/** Share of direct sun the thickest cloud takes away on the ground. */
export const CLOUD_SHADE_DEPTH = 0.58;

/** GLSL: `sunCloudShade(worldXZ, driftMetres)` gives the fraction of sun left. */
export const CLOUD_FIELD_GLSL = /* glsl */ `
float sunCloudHash( vec2 p ) {
	vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.x + p3.y ) * p3.z );
}
float sunCloudNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( sunCloudHash( i ), sunCloudHash( i + vec2( 1.0, 0.0 ) ), f.x ),
		mix( sunCloudHash( i + vec2( 0.0, 1.0 ) ), sunCloudHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
// Field coordinates of a ground position: one unit is one large cloud.
vec2 sunCloudPoint( vec2 world, float drift ) {
	return ( world - vec2( ${CLOUD_DRIFT.x.toFixed(4)}, ${CLOUD_DRIFT.y.toFixed(4)} ) * drift ) / ${CLOUD_SCALE.toFixed(1)} + vec2( 37.2, 11.7 );
}
float sunCloudField( vec2 p ) {
	return sunCloudNoise( p ) * 0.62 + sunCloudNoise( p * 2.7 + 17.3 ) * 0.38;
}
// Share of direct sun left on the ground at a world XZ position.
float sunCloudShade( vec2 world, float drift ) {
	float cover = sunCloudField( sunCloudPoint( world, drift ) );
	return 1.0 - ${CLOUD_SHADE_DEPTH.toFixed(2)} * smoothstep( ${CLOUD_EDGE[0].toFixed(3)}, ${CLOUD_EDGE[1].toFixed(3)}, cover );
}
`;

// Two repeating noises in one volume, interpolated by the GPU. Red is a plain
// lattice, one texel per unit. Green holds rounded cells, eight texels across:
// packed spheres with creases between them, the cauliflower heads of cumulus.
// Only the sky samples this texture. Ground shadows keep the two broad octaves.
const LATTICE_SIZE = 64;
const PUFF_CELL = 8;
export function createCloudNoise() {
  let seed = 7117;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const size = LATTICE_SIZE;
  const data = new Uint8Array(size ** 3 * 2);
  for (let i = 0; i < data.length; i += 2) data[i] = random() * 256;
  const cells = size / PUFF_CELL;
  const points = Float32Array.from({ length: cells ** 3 * 3 }, random);
  const wrap = (i: number) => (i + cells) % cells;
  for (let cz = 0; cz < cells; cz++) for (let cy = 0; cy < cells; cy++) for (let cx = 0; cx < cells; cx++) {
    // The 27 feature points that can be nearest to any texel of this cell.
    const near: number[] = [];
    for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const at = ((wrap(cz + k) * cells + wrap(cy + j)) * cells + wrap(cx + i)) * 3;
      near.push(i + points[at], j + points[at + 1], k + points[at + 2]);
    }
    for (let z = 0; z < PUFF_CELL; z++) for (let y = 0; y < PUFF_CELL; y++) for (let x = 0; x < PUFF_CELL; x++) {
      const px = (x + 0.5) / PUFF_CELL, py = (y + 0.5) / PUFF_CELL, pz = (z + 0.5) / PUFF_CELL;
      let nearest = 4;
      for (let n = 0; n < near.length; n += 3) {
        const dx = near[n] - px, dy = near[n + 1] - py, dz = near[n + 2] - pz;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < nearest) nearest = d;
      }
      const texel = ((cz * PUFF_CELL + z) * size + cy * PUFF_CELL + y) * size + cx * PUFF_CELL + x;
      data[texel * 2 + 1] = 255 * Math.max(0, 1 - Math.sqrt(nearest));
    }
  }
  const texture = new THREE.Data3DTexture(data, size, size, size);
  texture.format = THREE.RGFormat;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** Integrate a layer of cumulus front to back, in linear light before bloom. */
export const CLOUD_SKY_GLSL = /* glsl */ `
  uniform highp sampler3D cloudNoiseVolume;
  uniform float cloudDrift, cloudStagger;
  ${CLOUD_FIELD_GLSL}

  const float CLOUD_DEPTH = 760.0;
  const float CLOUD_UNIT = ${CLOUD_SCALE.toFixed(1)};

  float billow(vec3 p) {
    return textureLod(cloudNoiseVolume, p / ${LATTICE_SIZE.toFixed(1)}, 0.0).r - 0.5;
  }
  float puff(vec3 p) {
    return textureLod(cloudNoiseVolume, p / ${(LATTICE_SIZE / PUFF_CELL).toFixed(1)}, 0.0).g - 0.46;
  }
  // Signed cover at height h (0 at the base, 1 at the top): a level base, and
  // a crown that rises only where the field is dense.
  float cloudCover(vec2 p, float h) {
    return sunCloudField(p) - ${CLOUD_EDGE[0].toFixed(3)} - (1.0 - smoothstep(0.0, 0.12, h)) * 0.2 - h * h * 0.31;
  }

  vec3 cloudSky(vec3 sky, vec3 ray, vec3 sun, float toward) {
    if (ray.y < 0.05 || cloudDrift <= 0.0) return sky;
    const float altitude = ${CLOUD_ALTITUDE.toFixed(1)};
    // Stagger the ray starts from pixel to pixel and from frame to frame.
    // Samples locked to the same heights make shelves at grazing angles.
    float jitter = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + cloudStagger);
    float reach = (altitude - cameraPosition.y) / ray.y;
    if (reach <= 0.0) return sky;
    // Centre the volume over its projected shadow. Looking toward the sun
    // from a patch of land passes through that same patch of the field.
    vec2 origin = sunCloudPoint(cameraPosition.xz - sun.xz * (altitude / sun.y), cloudDrift);
    float path = CLOUD_DEPTH / ray.y;
    // Step length grows with distance, so it stays about the same on screen.
    float fine = 24.0 + reach * 0.0062;
    float air = smoothstep(0.05, 0.21, ray.y) * exp(-reach / 19500.0);
    float forwardLight = pow(max(toward, 0.0), 10.0);
    float transmission = 1.0;
    vec3 sum = vec3(0.0);
    float along = fine * jitter;
    for (int i = 0; i < 42; i++) {
      if (along > path || transmission < 0.02) break;
      float h = along / path;
      vec2 p = origin + ray.xz * (reach + along - 0.5 * path) / CLOUD_UNIT;
      float cover = cloudCover(p, h);
      // Clear air: the field changes by at most about its own value per
      // half unit, so the ray can cross most of the gap in one stride.
      if (cover < -0.2) {
        along += clamp((-cover - 0.17) * CLOUD_UNIT * 0.55, fine, path * 0.2);
        continue;
      }
      vec3 q = vec3(p.x, h * CLOUD_DEPTH / CLOUD_UNIT, p.y) * 5.2;
      // Bend the cells so their packing never shows.
      q += billow(q * 0.9 + 4.37) * vec3(0.9, 0.5, -0.9);
      float broad = puff(q) * 0.34;
      float rim = puff(q * 2.6 + 1.7) * 0.17 + puff(q * 6.3 + 3.1) * 0.08;
      float density = smoothstep(0.0, 0.12, cover + broad + rim - 0.045);
      if (density > 0.002) {
        // Three samples toward the sun: how much cloud the light crossed.
        // They darken the base and the far side of every head.
        float crossed = 0.0;
        int samples = transmission > 0.4 ? 3 : 2;
        for (int k = 0; k < samples; k++) {
          float d = k == 0 ? 45.0 : k == 1 ? 130.0 : 300.0;
          float high = h + sun.y * d / CLOUD_DEPTH;
          if (high > 1.0) break;
          vec3 lifted = q + sun * d / CLOUD_UNIT * 5.2;
          crossed += clamp(cloudCover(p + sun.xz * d / CLOUD_UNIT, high) + puff(lifted) * 0.34 + 0.02, 0.0, 0.2) * (k == 0 ? 3.0 : k == 1 ? 5.0 : 7.0);
        }
        // Light scattered many times still filters deep into the cloud.
        float light = max(exp(-crossed * 2.6), 0.42 * exp(-crossed * 0.7));
        vec3 source = mix(vec3(0.20, 0.235, 0.30), vec3(0.43, 0.475, 0.545), smoothstep(0.0, 0.75, h));
        source += vec3(0.83, 0.765, 0.68) * light;
        source += vec3(1.0, 0.84, 0.6) * forwardLight * (1.0 - density) * 1.05;
        float opacity = 1.0 - exp(-density * fine * 0.021);
        sum += transmission * opacity * source;
        transmission *= 1.0 - opacity;
      }
      along += fine;
    }
    // Extinguish the small HDR sun disc even where the far cloud colour
    // has faded into the haze, so it cannot shine through dense overcast.
    vec3 haze = min(sky, vec3(0.83));
    return sky * transmission + sum * air + haze * ((1.0 - transmission) * (1.0 - air));
  }
`;
