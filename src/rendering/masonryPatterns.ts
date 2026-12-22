import type { MeshStandardMaterial } from 'three';
import { masonryWeathering } from './surfaceWeathering';

/**
 * Procedural coursing for building materials that have no UVs: brickwork,
 * ashlar and rubble walls, clay tile, slate and thatch roofs.
 *
 * The frame comes from the world-space surface: u runs horizontally along the
 * surface, v up the wall or up the roof slope, so coursing stays level on
 * walls and runs across the slope on roofs. Mortar joints are box-filtered
 * over the pixel footprint, so a thin joint greys into its average share of
 * the wall instead of beating against the pixel grid (the concentric arcs a
 * point-sampled brick wall shows at 20-60 m). Each pattern still fades to its
 * average colour once its courses shrink to a few pixels.
 */

export type MasonryPattern = 'brick' | 'ashlar' | 'rubble' | 'tile' | 'slate' | 'thatch';

const PATTERN_ID: Record<MasonryPattern, number> = { brick: 1, ashlar: 2, rubble: 3, tile: 4, slate: 5, thatch: 6 };

const patternGlsl = /* glsl */ `
  uniform int masonryPattern;
  varying vec3 vPatternNormal;
  float patternHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  vec2 patternHash2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
  /** 1 while a period of the coordinate still spans a few pixels, 0 once it would alias. */
  float patternDetail(float coordinate, float period) {
    float footprint = length(vec2(dFdx(coordinate), dFdy(coordinate)));
    return 1.0 - smoothstep(0.18, 0.45, footprint / period);
  }
  /** World-space size of one pixel along each pattern axis. */
  vec2 patternFootprint(vec2 uv) {
    return vec2(length(vec2(dFdx(uv.x), dFdy(uv.x))), length(vec2(dFdx(uv.y), dFdy(uv.y))));
  }
  /**
   * Mortar joint coverage for a running-bond cell grid of size (w, h), rows
   * offset by half. Joints of width \`joint\` sit on the cell edges; their
   * coverage is integrated over the pixel footprint \`fp\` (the box-filtered
   * pulse train from Inigo Quilez's filtered grid). cellDetail drops to 0 as
   * rows approach two pixels, where the per-row offset and per-cell tones can
   * no longer be resolved; head joints then settle to their average share.
   */
  float bondJoint(vec2 uv, vec2 size, float joint, vec2 fp, out vec2 cell, out float cellDetail) {
    float row = floor(uv.y / size.y);
    float shifted = uv.x / size.x + mod(row, 2.0) * 0.5;
    cell = vec2(floor(shifted), row);
    vec2 n = size / joint;
    vec2 w = max(fp / size, vec2(1e-4));
    vec2 p = vec2(shifted, uv.y / size.y) + 0.5 / n;
    vec2 a = p + 0.5 * w, b = p - 0.5 * w;
    vec2 cover = (floor(a) + min(fract(a) * n, 1.0) - floor(b) - min(fract(b) * n, 1.0)) / (n * w);
    cellDetail = 1.0 - smoothstep(0.2, 0.5, w.y);
    float head = mix(1.0 / n.x, cover.x, cellDetail);
    return 1.0 - (1.0 - cover.y) * (1.0 - head);
  }
  /** Average joint share of a bond, the colour a wall settles to at range. */
  float bondShare(vec2 size, float joint) {
    vec2 f = joint / size;
    return 1.0 - (1.0 - f.x) * (1.0 - f.y);
  }
`;

const patternFragment = /* glsl */ `
  float relief = 0.0;
  {
    vec3 pn = normalize(vPatternNormal);
    vec3 pt = abs(pn.y) > 0.97 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), pn));
    vec3 pb = cross(pn, pt);
    vec2 puv = vec2(dot(vSurfacePosition, pt), dot(vSurfacePosition, pb));
    vec2 cell;
    float cellDetail;
    vec2 fp = patternFootprint(puv);
    vec3 base = diffuseColor.rgb;
    if (masonryPattern == 1) {
      // Picard brick: 22 x 6.5 cm bricks, pale lime mortar, the odd overburnt brick.
      float detail = patternDetail(puv.y, 0.12);
      float joint = bondJoint(puv, vec2(0.235, 0.075), 0.016, fp, cell, cellDetail);
      float tone = mix(0.5, patternHash(cell), cellDetail);
      // Firing varies across a wall in patches, which still reads where single bricks do not.
      float batch = surfaceNoise(vec3(puv * vec2(0.9, 2.2), 5.1));
      vec3 wallTone = base * mix(vec3(0.86, 0.9, 0.92), vec3(1.08, 1.0, 0.94), batch);
      vec3 brick = wallTone * (0.84 + tone * 0.3) * mix(vec3(1.0), vec3(0.62, 0.55, 0.55), step(0.9, tone) * cellDetail);
      relief = (tone * 0.009 - joint * 0.006) * detail;
      vec3 mortar = vec3(0.27, 0.235, 0.185);
      vec3 distant = mix(wallTone * 0.99, mortar, bondShare(vec2(0.235, 0.075), 0.016));
      diffuseColor.rgb = mix(distant, mix(brick, mortar, joint), detail);
    } else if (masonryPattern == 2) {
      // Dressed limestone ashlar in 32 cm courses with fine joints.
      float detail = patternDetail(puv.y, 0.32);
      float joint = bondJoint(puv, vec2(0.62, 0.32), 0.018, fp, cell, cellDetail);
      float tone = mix(0.5, patternHash(cell), cellDetail);
      relief = (tone * 0.008 - joint * 0.012) * detail;
      diffuseColor.rgb = mix(base, mix(base * (0.81 + tone * 0.31), base * 0.59, joint), detail);
    } else if (masonryPattern == 3) {
      // Random rubble: irregular stones in a Voronoi cell pattern, darker mortar.
      float detail = patternDetail(puv.y, 0.25);
      vec2 g = puv / vec2(0.34, 0.22);
      vec2 gi = floor(g), gf = fract(g);
      float d1 = 8.0, d2 = 8.0;
      vec2 nearest = gi;
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        vec2 o = vec2(i, j);
        vec2 r = o + patternHash2(gi + o) * 0.85 - gf;
        float d = dot(r, r);
        if (d < d1) { d2 = d1; d1 = d; nearest = gi + o; } else if (d < d2) d2 = d;
      }
      float joint = 1.0 - smoothstep(0.02, 0.09, sqrt(d2) - sqrt(d1));
      float tone = patternHash(nearest);
      relief = (tone * 0.021 - joint * 0.016) * detail;
      vec3 stone = base * (0.8 + tone * 0.38) * mix(vec3(1.0), vec3(1.05, 0.98, 0.88), step(0.7, tone));
      diffuseColor.rgb = mix(base, mix(stone, base * 0.55, joint), detail);
    } else if (masonryPattern == 4) {
      // Flat clay tiles in 24 cm courses: each course throws a shadow line on the one below.
      float detail = patternDetail(puv.y, 0.24);
      float joint = bondJoint(puv, vec2(0.19, 0.24), 0.013, fp, cell, cellDetail);
      float course = fract(puv.y / 0.24);
      float tone = mix(0.5, patternHash(cell), cellDetail);
      relief = (tone * 0.006 - joint * 0.009 - course * 0.018) * detail;
      vec3 tile = base * (0.82 + tone * 0.32) * mix(vec3(1.0), vec3(0.8, 0.86, 0.7), step(0.88, tone));
      tile *= mix(0.62, 1.0, smoothstep(0.0, 0.22, course));
      diffuseColor.rgb = mix(base * 0.9, mix(tile, tile * 0.7, joint), detail);
    } else if (masonryPattern == 5) {
      // Welsh slate in 20 cm courses, staggered, with a sheen varying slate to slate.
      float detail = patternDetail(puv.y, 0.2);
      float joint = bondJoint(puv, vec2(0.3, 0.2), 0.011, fp, cell, cellDetail);
      float course = fract(puv.y / 0.2);
      float tone = mix(0.5, patternHash(cell), cellDetail);
      relief = (tone * 0.005 - joint * 0.006 - course * 0.01) * detail;
      vec3 slate = base * (0.86 + tone * 0.26) * mix(0.7, 1.0, smoothstep(0.0, 0.16, course));
      diffuseColor.rgb = mix(base * 0.92, mix(slate, slate * 0.6, joint), detail);
    } else {
      // Thatch: reed ends combed down the slope, laid in courses, weathered in patches.
      float detail = patternDetail(puv.x, 0.06);
      float reeds = surfaceNoise(vec3(puv.x * 34.0, puv.y * 1.6, 3.7)) * 0.6 + surfaceNoise(vec3(puv.x * 90.0, puv.y * 3.0, 9.1)) * 0.4;
      float course = fract(puv.y / 0.34);
      float streak = mix(0.8, 1.12, reeds) * mix(0.8, 1.0, smoothstep(0.0, 0.3, course));
      float weathered = smoothstep(0.45, 0.8, surfaceNoise(vec3(puv * 0.35, 1.3)));
      relief = (reeds * 0.016 - course * 0.017) * detail;
      vec3 thatch = mix(base, base * vec3(0.78, 0.8, 0.74), weathered) * mix(1.0, streak, detail);
      diffuseColor.rgb = thatch;
    }
  }
`;

/**
 * A draw covers one material, so the pattern branch is uniform across the
 * draw. Share the lighting program across all six wall and roof finishes.
 */
export function createMasonryPattern(pattern: MasonryPattern): MeshStandardMaterial['onBeforeCompile'] {
  return (shader, renderer) => {
    masonryWeathering(shader, renderer);
    shader.uniforms.masonryPattern = { value: PATTERN_ID[pattern] };
    shader.vertexShader = 'varying vec3 vPatternNormal;\n' + shader.vertexShader.replace('#include <beginnormal_vertex>',
      '#include <beginnormal_vertex>\nvPatternNormal = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `${patternGlsl}\nvoid main() {`)
      // Recess the mortar and lift each tile's lip using the same filtered
      // joint widths as the colour pattern. No extra draws or shadow casters.
      .replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
        vec3 r1 = cross(dy, normal), r2 = cross(normal, dx);
        float det = dot(dx, r1);
        vec3 grad = dFdx(relief) * r1 + dFdy(relief) * r2;
        normal = normalize(max(abs(det), 1e-10) * normal - sign(det) * grad);
      `)
      // Coursing sets the base tones; the weathering that follows sits on top.
      .replace('#include <color_fragment>', `#include <color_fragment>\n${patternFragment}`);
  };
}
