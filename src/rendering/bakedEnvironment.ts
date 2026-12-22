import * as THREE from 'three';

/** The parts of PMREMGenerator that its public methods run back to back. */
interface GeneratorSteps {
  _setSize?: (cubeSize: number) => void;
  _allocateTargets?: () => THREE.WebGLRenderTarget;
  _blurMaterial?: THREE.Material;
  _ggxMaterial?: THREE.Material;
  _backgroundBox?: THREE.Mesh<THREE.BufferGeometry, THREE.Material> | null;
}

const CUBE_SIZE = 256;

/**
 * PMREMGenerator.fromScene in two steps. Its roughness filter takes about
 * half a second to compile, and fromScene draws with it at once, which froze
 * the page for that long. Here the first step submits the programs and hands
 * out the finished texture object, so materials can already compile against
 * it; `fill` draws into it once the programs have linked.
 */
export function createEnvironment(gl: THREE.WebGLRenderer, source: THREE.Scene, sigma: number, near = 0.1, far = 100) {
  const generator = new THREE.PMREMGenerator(gl);
  const steps = generator as unknown as GeneratorSteps;
  let target: THREE.WebGLRenderTarget;
  let filled = false;
  if (steps._setSize && steps._allocateTargets) {
    steps._setSize(CUBE_SIZE);
    target = steps._allocateTargets();
    target.depthBuffer = true;
    const previous = gl.getRenderTarget();
    const camera = new THREE.PerspectiveCamera(90, 1, near, far);
    const nothing = new THREE.BufferGeometry();
    // The generator would create this backdrop, and wait for it, on first use.
    const backdrop = new THREE.MeshBasicMaterial({ name: 'PMREM.Background', side: THREE.BackSide, depthWrite: false, depthTest: false });
    steps._backgroundBox = new THREE.Mesh(new THREE.BoxGeometry(), backdrop);
    try {
      gl.setRenderTarget(target);
      gl.compile(source, camera);
      for (const material of [steps._blurMaterial, steps._ggxMaterial, backdrop]) {
        if (material) gl.compile(new THREE.Mesh(nothing, material), camera);
      }
    } finally {
      gl.setRenderTarget(previous);
    }
    steps._allocateTargets = () => target;
  } else {
    // A Three.js upgrade renamed the steps: bake in one go.
    target = generator.fromScene(source, sigma, near, far, { size: CUBE_SIZE });
    generator.dispose();
    filled = true;
  }
  return {
    texture: target.texture,
    /** Draw the environment. Waits for its programs if they are still linking. */
    fill() {
      if (filled) return;
      filled = true;
      generator.fromScene(source, sigma, near, far, { size: CUBE_SIZE });
      generator.dispose();
    },
    dispose() {
      if (!filled) generator.dispose();
      filled = true;
      target.dispose();
    },
  };
}
