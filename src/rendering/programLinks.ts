import * as THREE from 'three';

/**
 * Shader programs link on the driver's own threads as long as nobody asks for
 * the result. The first draw that uses an unfinished one freezes the page
 * until it is done, so everything here submits programs early, together, and
 * then waits by polling.
 */

const kept = new WeakSet<object>();

/**
 * Hold on to every program for as long as its WebGL context lives. Three
 * deletes one with its last material, so replacing the map threw away what
 * the next map was about to ask for, and could delete a program while its
 * completion was still being polled, which the driver reports as an error.
 * The game only has some eighty of them.
 */
function keepPrograms(gl: THREE.WebGLRenderer) {
  for (const program of gl.info.programs ?? []) {
    if (kept.has(program)) continue;
    kept.add(program);
    program.usedTimes++;
  }
}

/** Three keys a program on its output: the composer's linear HDR targets, or the canvas. */
function withOutput(gl: THREE.WebGLRenderer, toCanvas: boolean, work: () => void) {
  const previous = gl.getRenderTarget();
  const target = toCanvas ? null : new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  try {
    gl.setRenderTarget(target);
    work();
    keepPrograms(gl);
  } finally {
    gl.setRenderTarget(previous);
    target?.dispose();
  }
}

// WebGLShadowMap swaps the drawn side unless the material says otherwise.
const SHADOW_SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };
const depthStandIns = new WeakMap<THREE.WebGLRenderer, Map<string, THREE.MeshDepthMaterial>>();

/** What the shadow pass will draw `mesh` with. Its stock depth material is
 * private, but an equal one resolves to the same program. */
function shadowMaterial(gl: THREE.WebGLRenderer, mesh: THREE.Mesh, material: THREE.MeshStandardMaterial) {
  const look = {
    side: material.shadowSide ?? SHADOW_SIDE[material.side],
    map: material.map ?? null,
    alphaMap: material.alphaMap ?? null,
    alphaTest: material.alphaToCoverage ? 0.5 : material.alphaTest,
    wireframe: material.wireframe ?? false,
  };
  if (mesh.customDepthMaterial) return Object.assign(mesh.customDepthMaterial, look);
  let standIns = depthStandIns.get(gl);
  if (!standIns) depthStandIns.set(gl, standIns = new Map());
  const key = [look.side, look.map?.uuid, look.alphaMap?.uuid, look.alphaTest, look.wireframe].join('|');
  let standIn = standIns.get(key);
  if (!standIn) standIns.set(key, standIn = new THREE.MeshDepthMaterial(look));
  return standIn;
}

function linkShadowPrograms(gl: THREE.WebGLRenderer, root: THREE.Object3D, camera: THREE.Camera, scene: THREE.Scene) {
  const drawn: [THREE.Mesh, THREE.Mesh['material']][] = [];
  const fog = scene.fog;
  try {
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.material) return;
      const material = mesh.material;
      drawn.push([mesh, material]);
      // Without a material the compile below passes an object over.
      mesh.material = (mesh.castShadow && !Array.isArray(material)
        ? shadowMaterial(gl, mesh, material as THREE.MeshStandardMaterial) : undefined) as THREE.Material;
    });
    // The shadow pass draws without a scene, hence without its fog.
    scene.fog = null;
    gl.compile(root, camera, scene);
  } finally {
    scene.fog = fog;
    for (const [mesh, material] of drawn) mesh.material = material;
  }
}

/** Submit every program `root` needs for its colour and shadow passes.
 * `scene` supplies lights, fog and environment. */
export function linkPrograms(gl: THREE.WebGLRenderer, root: THREE.Object3D, camera: THREE.Camera, scene: THREE.Scene, toCanvas = false) {
  withOutput(gl, toCanvas, () => { gl.compile(root, camera, scene); });
  withOutput(gl, false, () => { linkShadowPrograms(gl, root, camera, scene); });
}

const fullScreen = new THREE.BufferGeometry();

/** Submit the materials of a post-processing pass, wherever the pass keeps them. */
export function linkPass(gl: THREE.WebGLRenderer, pass: object, toCanvas = false) {
  const camera = new THREE.OrthographicCamera();
  withOutput(gl, toCanvas, () => {
    for (const owned of Object.values(pass).flat()) {
      const material: unknown = owned?.isMaterial ? owned : owned?.material;
      if ((material as THREE.Material)?.isMaterial) gl.compile(new THREE.Mesh(fullScreen, material as THREE.Material), camera);
    }
  });
}

/** Call back once every program submitted so far can be used without a wait.
 * Returns a cancel function. Never calls back in the current task. */
export function onProgramsLinked(gl: THREE.WebGLRenderer, done: () => void) {
  const context = gl.getContext();
  const parallel = context.getExtension('KHR_parallel_shader_compile');
  keepPrograms(gl);
  const pending = new Set(parallel ? gl.info.programs : []);
  const check = () => {
    if (!context.isContextLost()) {
      for (const entry of pending) {
        if (!context.getProgramParameter(entry.program as WebGLProgram, parallel!.COMPLETION_STATUS_KHR)) {
          frame = requestAnimationFrame(check);
          return;
        }
        pending.delete(entry);
      }
    }
    done();
  };
  let frame = requestAnimationFrame(check);
  return () => cancelAnimationFrame(frame);
}
