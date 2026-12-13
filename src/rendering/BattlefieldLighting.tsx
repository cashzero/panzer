import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Sky as SkyMesh } from 'three/addons/objects/Sky.js';
import * as THREE from 'three';
import { installAerialPerspective } from './aerialPerspective';
import { SUN_COLOR, SUN_DIRECTION, SUN_INTENSITY } from './sunDirection';
import { createSunCascades, installSunCascades, setCloudDrift, updateSunCascades } from './sunCascades';
import { foliageWind } from './foliageCards';
import { CLOUD_DRIFT_SPEED, CLOUD_SKY_GLSL, createCloudNoise } from './cloudField';

export { SUN_DIRECTION };

// Before any battlefield material compiles its fog and lights.
installAerialPerspective();
installSunCascades();

const SUN = SUN_DIRECTION;
// The land is exposed up from where the sky was tuned; the sky and the haze
// are scaled back by the same factor, so they keep their place on screen.
export const BATTLEFIELD_EXPOSURE = 1.42;
const SKY_EXPOSURE = 1.15 / BATTLEFIELD_EXPOSURE;
// Cool, pale summer haze shared by the background and distance fog.
const HAZE = new THREE.Color('#b2bbc4').multiplyScalar(SKY_EXPOSURE);

export function BattlefieldLighting({ mapMode }: { mapMode: boolean }) {
  const { gl, scene, camera } = useThree();
  // The sun lights; the cascades only carry its shadow maps (see sunCascades.ts).
  const sun = useMemo(() => {
    const light = new THREE.DirectionalLight(SUN_COLOR, SUN_INTENSITY);
    light.position.copy(SUN);
    return light;
  }, []);
  const cascades = useMemo(createSunCascades, []);
  const frame = useRef(0);
  const refit = useRef(true);
  const reducedMotion = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)'), []);
  // One fog for the battle: a new fog object makes every material look up its
  // program again. Map mode only pushes its range out of the way.
  const fog = useMemo(() => new THREE.Fog(HAZE, 30, 3200), []);
  useEffect(() => {
    // Zoomed out over a 4 km map the camera looks down from about 11 km: keep the haze off it.
    fog.near = mapMode ? 30000 : 30;
    fog.far = mapMode ? 60000 : 3200;
  }, [fog, mapMode]);
  const sky = useMemo(() => {
    const mesh = new SkyMesh();
    mesh.scale.setScalar(50000);
    // Isolate the sun so the sky shoulder also works at the edge of the
    // disc. Limit the energy scattered by bloom as a narrow lens enlarges it.
    mesh.material.fragmentShader = mesh.material.fragmentShader
      .replace('L0 += ( vSunE * 19000.0 * Fex ) * sundisk;', '')
      // Compress the Mie halo into a gradient before adding the disc.
      .replace('gl_FragColor = vec4( texColor, 1.0 );', `
        float skyLuma = dot( texColor, vec3( 0.2126, 0.7152, 0.0722 ) );
        float skyKnee = 0.45;
        float skyRange = 0.3;
        if ( skyLuma > skyKnee ) {
          float over = skyLuma - skyKnee;
          texColor *= ( skyKnee + over / ( 1.0 + over / skyRange ) ) / skyLuma;
        }
        // Deepen the blue above the haze without tinting the sun.
        float blue = smoothstep(0.01, 0.55, direction.y) * (1.0 - smoothstep(0.62, 1.0, cosTheta));
        texColor *= mix(vec3(1.0), vec3(0.29, 0.47, 0.67), blue);
        texColor += vec3(920.0, 782.0, 570.0) * sundisk * discIntensity;
        texColor = cloudSky(texColor, direction, vSunDirection, cosTheta);
        gl_FragColor = vec4( texColor * ${SKY_EXPOSURE.toFixed(3)}, 1.0 );`)
      .replace('void main() {', `uniform float discIntensity;\n${CLOUD_SKY_GLSL}\nvoid main() {`);
    const uniforms = mesh.material.uniforms;
    uniforms.sunPosition.value.copy(SUN);
    uniforms.turbidity.value = 6;
    uniforms.rayleigh.value = 2.2;
    uniforms.mieCoefficient.value = 0.006;
    // A little less forward scatter: the glow around the sun stays a halo, not half the sky.
    uniforms.mieDirectionalG.value = 0.74;
    // The addon's own flat cloud layer is off; the cloud field draws them.
    uniforms.cloudCoverage.value = 0;
    uniforms.discIntensity = { value: 1 };
    uniforms.cloudDrift = { value: 1 };
    uniforms.cloudNoiseVolume = { value: createCloudNoise() };
    return mesh;
  }, []);
  // Integrate clouds on a smaller HDR buffer. The bilinear resolve averages
  // neighbouring ray starts, leaving the foreground and HUD at native size.
  const skyScene = useMemo(() => new THREE.Scene(), []);
  const skyBuffer = useMemo(() => new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, depthBuffer: false,
  }), []);
  const viewport = useMemo(() => new THREE.Vector2(), []);
  useLayoutEffect(() => {
    const background = scene.background;
    scene.background = mapMode ? HAZE : skyBuffer.texture;
    return () => { scene.background = background; };
  }, [scene, skyBuffer, mapMode]);
  useEffect(() => () => skyBuffer.dispose(), [skyBuffer]);
  useLayoutEffect(() => {
    // Bake the analytic sky once. No remote HDRI request or per-frame cube capture.
    // Add only on mount. A speculative render must never reparent the sky.
    sky.position.set(0, 0, 0);
    skyScene.add(sky);
    const generator = new THREE.PMREMGenerator(gl);
    const environment = generator.fromScene(skyScene, 0.04, 0.1, 100000);
    const previous = scene.environment;
    const previousIntensity = scene.environmentIntensity;
    scene.environment = environment.texture;
    scene.environmentIntensity = 0.17;
    generator.dispose();
    return () => {
      scene.environment = previous;
      scene.environmentIntensity = previousIntensity;
      skyScene.remove(sky);
      environment.dispose();
    };
  }, [gl, scene, skyScene, sky]);

  useEffect(() => () => {
    sky.material.uniforms.cloudNoiseVolume.value.dispose();
    sky.geometry.dispose();
    sky.material.dispose();
  }, [sky]);
  useEffect(() => () => {
    sun.dispose();
    cascades.forEach(({ light }) => light.dispose());
  }, [sun, cascades]);

  useFrame(({ clock }) => {
    foliageWind.value = reducedMotion.matches ? 0 : clock.elapsedTime;
    // The shadow maps are simply not redrawn in map mode: dropping the
    // cascade lights there would recompile every material both ways.
    if (mapMode) {
      setCloudDrift(cascades, 0);
      refit.current = true;
      return;
    }
    const drift = 1 + (reducedMotion.matches ? 0 : clock.elapsedTime * CLOUD_DRIFT_SPEED);
    setCloudDrift(cascades, drift);
    sky.material.uniforms.cloudDrift.value = drift;
    const lens = camera.projectionMatrix.elements[5];
    sky.material.uniforms.discIntensity.value = Math.min(1, 3 / (lens * lens));
    updateSunCascades(cascades, camera as THREE.PerspectiveCamera, frame.current++, refit.current);
    refit.current = false;
    // Run after camera controllers and before the composer (priority 1).
    gl.getDrawingBufferSize(viewport);
    skyBuffer.setSize(Math.max(1, Math.ceil(viewport.x * 0.55)), Math.max(1, Math.ceil(viewport.y * 0.55)));
    sky.position.copy(camera.position);
    const target = gl.getRenderTarget();
    gl.setRenderTarget(skyBuffer);
    try {
      gl.render(skyScene, camera);
    } finally {
      gl.setRenderTarget(target);
    }
  }, 0.5);

  return <>
    <primitive attach="fog" object={fog} />
    {/* Cool skylight from above, warm light reflected up from the fields. */}
    <hemisphereLight args={['#b6cef3', '#a79879', 1.19]} />
    {cascades.map(({ light, target }) => (
      <group key={light.uuid}>
        <primitive object={target} />
        <primitive object={light} />
      </group>
    ))}
    <primitive object={sun} />
  </>;
}
