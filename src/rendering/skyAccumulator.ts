import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { linkPass } from './programLinks';

/**
 * Spreads the cloud integration over several frames. Each frame marches one
 * pixel in every 2 x 2 block of the sky image; the resolve puts it in place
 * and fills the other three from the previous image. Clouds are so far off
 * that only the camera's rotation and zoom move them, so the previous image
 * is looked up by view direction and nothing ghosts. Fresh samples blend in
 * with a new ray stagger each time, which averages the stagger away.
 *
 * `texture` always holds the finished image: it is the scene background, and
 * three.js would look its material up again if the object changed.
 */

/** Share of the drawing buffer's resolution the finished sky has. */
const SKY_RESOLUTION = 0.7;
/** Diagonal first, so two frames already cover every row and column. */
const PHASES = [[0, 0], [1, 1], [1, 0], [0, 1]] as const;

const quadVertex = /* glsl */ `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const resolveFragment = /* glsl */ `
  uniform sampler2D marched, previous;
  uniform vec2 size, lens, previousLens;
  uniform ivec2 phase;
  uniform mat3 toPrevious;
  uniform bool hasPrevious;
  void main() {
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    vec3 near = textureLod(marched, (vec2(pixel - phase) * 0.5 + 0.5) / (size * 0.5), 0.0).rgb;
    // This pixel's view ray, turned into the previous frame's camera.
    vec3 ray = toPrevious * vec3((gl_FragCoord.xy / size * 2.0 - 1.0) * lens, -1.0);
    vec2 was = ray.xy / (max(-ray.z, 1e-4) * previousLens) * 0.5 + 0.5;
    bool seen = hasPrevious && ray.z < 0.0 && all(greaterThan(was, vec2(0.0))) && all(lessThan(was, vec2(1.0)));
    bool fresh = all(equal(pixel - (pixel / 2) * 2, phase));
    if (fresh) near = texelFetch(marched, pixel / 2, 0).rgb;
    vec3 color = seen ? mix(textureLod(previous, was, 0.0).rgb, near, fresh ? 0.42 : 0.05) : near;
    gl_FragColor = vec4(color, 1.0);
  }
`;

const copyFragment = /* glsl */ `
  uniform sampler2D source;
  void main() { gl_FragColor = texelFetch(source, ivec2(gl_FragCoord.xy), 0); }
`;

const makeTarget = () => new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false });

export function createSkyAccumulator() {
  const marched = makeTarget();
  const finished = makeTarget();
  const previous = makeTarget();
  const resolve = new THREE.ShaderMaterial({
    name: 'SkyResolve', vertexShader: quadVertex, fragmentShader: resolveFragment, depthTest: false, depthWrite: false,
    uniforms: {
      marched: { value: marched.texture }, previous: { value: previous.texture },
      size: { value: new THREE.Vector2() }, lens: { value: new THREE.Vector2() }, previousLens: { value: new THREE.Vector2() },
      phase: { value: new THREE.Vector2() }, toPrevious: { value: new THREE.Matrix3() }, hasPrevious: { value: false },
    },
  });
  const copy = new THREE.ShaderMaterial({
    name: 'SkyCopy', vertexShader: quadVertex, fragmentShader: copyFragment, depthTest: false, depthWrite: false,
    uniforms: { source: { value: finished.texture } },
  });
  const quad = new FullScreenQuad(resolve);
  const buffer = new THREE.Vector2();
  const turn = new THREE.Matrix4();
  const previousTurn = new THREE.Matrix4();
  let frame = 0;

  return {
    texture: finished.texture,
    /** Submit the two programs ahead of the first frame. */
    link(gl: THREE.WebGLRenderer) { linkPass(gl, { resolve, copy }); },
    /** Forget the previous image, after a stretch in which the sky was not drawn. */
    reset() { resolve.uniforms.hasPrevious.value = false; },
    /** Draw `scene` (the sky alone). `jitter` and `stagger` are the sky material's uniforms. */
    render(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera,
      jitter: { value: THREE.Vector2 }, stagger: { value: number }) {
      gl.getDrawingBufferSize(buffer);
      // Even, so the marched image is exactly half the size.
      const width = Math.max(2, 2 * Math.round(buffer.x * SKY_RESOLUTION / 2));
      const height = Math.max(2, 2 * Math.round(buffer.y * SKY_RESOLUTION / 2));
      const uniforms = resolve.uniforms;
      if (finished.width !== width || finished.height !== height) {
        marched.setSize(width / 2, height / 2);
        finished.setSize(width, height);
        previous.setSize(width, height);
        uniforms.size.value.set(width, height);
        uniforms.hasPrevious.value = false;
      }
      frame = (frame + 1) % 64;
      const [x, y] = PHASES[frame % 4];
      uniforms.phase.value.set(x, y);
      // Move the sky, not the lens: a sample half a pixel to the right sees
      // what the image shifted half a pixel to the left has here.
      jitter.value.set((1 - 2 * x) / width, (1 - 2 * y) / height);
      stagger.value = (Math.floor(frame / 4) * 0.618034) % 1;

      const projection = camera.projectionMatrix.elements;
      uniforms.lens.value.set(1 / projection[0], 1 / projection[5]);
      turn.extractRotation(camera.matrixWorld);
      uniforms.toPrevious.value.setFromMatrix4(previousTurn.transpose().multiply(turn));

      const target = gl.getRenderTarget();
      try {
        gl.setRenderTarget(marched);
        gl.render(scene, camera);
        quad.material = resolve;
        gl.setRenderTarget(finished);
        quad.render(gl);
        quad.material = copy;
        gl.setRenderTarget(previous);
        quad.render(gl);
      } finally {
        gl.setRenderTarget(target);
      }
      previousTurn.copy(turn);
      uniforms.previousLens.value.copy(uniforms.lens.value);
      uniforms.hasPrevious.value = true;
    },
    dispose() {
      for (const target of [marched, finished, previous]) target.dispose();
      resolve.dispose();
      copy.dispose();
      quad.dispose();
    },
  };
}
