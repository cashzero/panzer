import { Vector4 } from 'three';

// A small set of oriented footprints shared by turf, crop and bare ground.
// xy = centre, zw = right axis divided by vehicle width. Zero means unused.
const MAX_CONTACTS = 8;
export const groundContacts = {
  value: Array.from({ length: MAX_CONTACTS }, () => new Vector4(0, 0, 0, 0)),
};

export const groundContactGLSL = /* glsl */ `
  uniform vec4 groundContacts[${MAX_CONTACTS}];

  // Distance in vehicle widths to a rounded rectangle. One falloff presses
  // down the vegetation and occludes the ambient light below the same hull.
  float groundContact(vec2 xz, out vec2 outward) {
    float cover = 0.0;
    outward = vec2(1.0, 0.0);
    for (int i = 0; i < ${MAX_CONTACTS}; i++) {
      vec4 footprint = groundContacts[i];
      vec2 right = footprint.zw;
      if (dot(right, right) == 0.0) break;
      vec2 offset = xz - footprint.xy;
      if (dot(offset, offset) > 25.0) continue;
      vec2 forward = vec2(-right.y, right.x);
      vec2 local = vec2(dot(offset, right), dot(offset, forward));
      vec2 d = abs(local) - vec2(0.40, 0.76);
      float edge = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
      float amount = 1.0 - smoothstep(0.02, 0.29, edge);
      if (amount > cover) {
        cover = amount;
        vec2 side = d.x > d.y ? right * sign(local.x) : forward * sign(local.y);
        outward = normalize(side + vec2(1e-5));
      }
    }
    return cover;
  }
`;
