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

// A small repeating lattice. The GPU interpolates eight corners per lookup.
// Only the sky samples this texture. Ground shadows keep the two broad octaves.
const LATTICE_SIZE = 64;
export function createCloudNoise() {
  let seed = 7117;
  const data = new Uint8Array(LATTICE_SIZE ** 3);
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 16807) % 2147483647;
    data[i] = seed >>> 23;
  }
  const texture = new THREE.Data3DTexture(data, LATTICE_SIZE, LATTICE_SIZE, LATTICE_SIZE);
  texture.format = THREE.RedFormat;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** Integrate a layer of cumulus front to back, in linear light before bloom. */
export const CLOUD_SKY_GLSL = /* glsl */ `
  uniform highp sampler3D cloudNoiseVolume;
  uniform float cloudDrift;
  ${CLOUD_FIELD_GLSL}

  float billow(vec3 p) {
    return textureLod(cloudNoiseVolume, p / ${LATTICE_SIZE.toFixed(1)}, 0.0).r - 0.5;
  }

  vec3 cloudSky(vec3 sky, vec3 ray, vec3 sun, float toward) {
    if (ray.y < 0.06 || cloudDrift <= 0.0) return sky;
    const float altitude = ${CLOUD_ALTITUDE.toFixed(1)};
    const float scale = ${CLOUD_SCALE.toFixed(1)};
    const float depth = 435.0;
    const int steps = 26;
    // Stagger ray starts with a fixed subpixel pattern. Locking the samples
    // to identical heights produces horizontal shelves at grazing angles.
    float jitter = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float reach = (altitude - cameraPosition.y) / ray.y;
    if (reach <= 0.0) return sky;
    // Centre the volume over its projected shadow. Looking toward the sun
    // from a patch of land passes through that same patch of the field.
    vec2 origin = sunCloudPoint(cameraPosition.xz - sun.xz * (altitude / sun.y), cloudDrift);
    float stride = depth / (ray.y * float(steps));
    float air = smoothstep(0.06, 0.245, ray.y) * exp(-reach / 18400.0);
    float forwardLight = pow(max(toward, 0.0), 10.0);
    float transmission = 1.0;
    vec3 sum = vec3(0.0);
    for (int i = 0; i < steps; i++) {
      float h = (float(i) + jitter) / float(steps);
      vec2 p = origin + ray.xz * (reach + (h - 0.5) * depth / ray.y) / scale;
      float field = sunCloudField(p);
      // A relatively level base and a crown that rises only in dense cells.
      float profile = (1.0 - smoothstep(0.0, 0.17, h)) * 0.24 + h * h * 0.32;
      float base = field - ${CLOUD_EDGE[0].toFixed(3)} - profile;
      if (base < -0.28) continue;
      vec3 q = vec3(p.x, h * depth / scale, p.y) * 7.4;
      // Round the lobes and break up the lattice at their rim.
      q += billow(q * 0.75 + 4.37) * vec3(0.86, 0.64, -0.97);
      float detail = billow(q) * 0.255 + billow(q * 2.37) * 0.135 + billow(q * 6.19) * 0.062;
      float density = smoothstep(-0.046, 0.18, base + detail);
      if (density < 0.001) continue;
      // A second sample along the light ray darkens the underside and
      // picks out the sunlit edges of each billow.
      float ahead = sunCloudField(p + sun.xz * 0.095) + billow(q + sun * 0.70) * 0.255;
      float light = smoothstep(-0.22, 0.21, field + detail - ahead + (h - 0.45) * 0.48);
      vec3 source = mix(vec3(0.095, 0.145, 0.23), vec3(1.10, 1.055, 0.99), light);
      source += vec3(1.0, 0.84, 0.6) * forwardLight * (1.0 - density) * 1.05;
      float opacity = 1.0 - exp(-density * stride * 0.011);
      sum += transmission * opacity * source;
      transmission *= 1.0 - opacity;
      if (transmission < 0.012) break;
    }
    // Extinguish the small HDR sun disc even where the far cloud colour
    // has faded into the haze, so it cannot shine through dense overcast.
    vec3 haze = min(sky, vec3(0.83));
    return sky * transmission + sum * air + haze * ((1.0 - transmission) * (1.0 - air));
  }
`;
