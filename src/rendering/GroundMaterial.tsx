import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameStore } from '../store';
import { groundContacts, groundContactGLSL } from './groundContacts';
import { getTerrainSplatData, ROAD_DISTANCE_RANGE } from './terrainSplat';
import hexTiling from './vendor/hexTiling.glsl?raw';
import { getMeadowNoiseUniform, meadowNoise } from './meadowNoise';
import { getWoodlandMask } from './woodland';
import { treeLayoutSignature } from '../treeIndex';
import { idleFrame } from './idleFrame';
import { onProgramsLinked } from './programLinks';

/**
 * Ground inputs other shaders read (the grass field). They are uniform
 * objects, so every material holding them sees a regenerated world at once;
 * values stay null until the ground has built them.
 */
export const groundShaderInputs = {
  groundSplat: { value: null as THREE.Texture | null },
  cropSplat: { value: null as THREE.Texture | null },
  woodSplat: { value: null as THREE.Texture | null },
  grassAlbedo: { value: null as THREE.Texture | null },
  soilAlbedo: { value: null as THREE.Texture | null },
  macroAlbedo: { value: null as THREE.Texture | null },
  groundSize: { value: 1 },
};

const paths = ['grass004', 'brown_mud_dry', 'gravel_road'].flatMap(
  (name) => ['Diffuse.webp', 'nor_gl.jpg'].map((file) => `/assets/terrain/${name}/${file}`),
).concat('/assets/terrain/aerial_grass_rock/Diffuse.webp');

// Decode the full-resolution scans off the draw path. ImageBitmap must
// handle the Y flip during decode, since WebGL ignores flipY for bitmaps.
const scans = typeof createImageBitmap === 'function'
  ? new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none' })
  : new THREE.ImageLoader();

// Cache the decoded images across battles, but never a failed request.
let pending: Promise<(ImageBitmap | HTMLImageElement)[] | null> | undefined;
function loadScans() {
  return pending ??= Promise.all(paths.map(path => scans.loadAsync(path))).catch(error => {
    pending = undefined;
    console.warn('Using the low-detail terrain because a ground scan failed to load.', error);
    return null;
  });
}

export function preloadGroundScans() {
  void loadScans();
}

/** Keep the land-use material until every scan has reached this GPU context.
 * Upload at most one per frame, when the driver has no programs left to link
 * (an upload queued behind them blocks the page), and leave the first battle
 * frames alone. */
export function useGroundTextures() {
  const gl = useThree(state => state.gl);
  const [ready, setReady] = useState<THREE.Texture[] | null>(null);
  useEffect(() => {
    let disposed = false;
    let cancel: (() => void) | undefined;
    const textures: THREE.Texture[] = [];
    loadScans().then(images => {
      if (!images || disposed) return;
      const upload = () => {
        const { gameScreen, battleReady } = useGameStore.getState();
        if (gameScreen === 'deploying' || (gameScreen === 'playing' && !battleReady)) {
          cancel = idleFrame(upload);
          return;
        }
        const index = textures.length;
        const texture = new THREE.Texture(images[index]);
        texture.flipY = scans instanceof THREE.ImageLoader;
        texture.colorSpace = index % 2 === 0 ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
        texture.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
        texture.needsUpdate = true;
        gl.initTexture(texture);
        textures.push(texture);
        if (textures.length === images.length) setReady(textures);
        else cancel = onProgramsLinked(gl, upload);
      };
      cancel = onProgramsLinked(gl, upload);
    });
    return () => {
      disposed = true;
      cancel?.();
      textures.forEach(texture => texture.dispose());
    };
  }, [gl]);
  return ready;
}

function useGroundMaps() {
  const roadNetwork = useGameStore((s) => s.roadNetwork);
  const farmlands = useGameStore((s) => s.farmlands);
  const buildings = useGameStore((s) => s.buildings);
  const yards = useGameStore((s) => s.yards);
  // Knockdowns replace the tree array but not the layout the floor follows.
  const treeLayout = treeLayoutSignature(useGameStore((s) => s.trees));
  const woodland = useMemo(() => {
    const mask = getWoodlandMask(useGameStore.getState().trees, roadNetwork.terrainSize);
    const texture = new THREE.DataTexture(mask.data, mask.resolution, mask.resolution, THREE.RedFormat);
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return texture;
  }, [treeLayout, roadNetwork.terrainSize]);
  const splat = useMemo(() => {
    const { data, resolution, crops, cropResolution } = getTerrainSplatData(roadNetwork, farmlands, buildings, yards);
    const toTexture = (source: Uint8Array, size: number, format: THREE.PixelFormat) => {
      const texture = new THREE.DataTexture(source, size, size, format);
      texture.minFilter = texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = false;
      texture.needsUpdate = true;
      return texture;
    };
    return { ground: toTexture(data, resolution, THREE.RGFormat), crops: toTexture(crops, cropResolution, THREE.RGBAFormat) };
  }, [roadNetwork, farmlands, buildings, yards]);
  useEffect(() => () => { splat.ground.dispose(); splat.crops.dispose(); }, [splat]);
  useEffect(() => () => woodland.dispose(), [woodland]);
  return { splat, woodland, size: roadNetwork.terrainSize };
}

/** At planning scale the land-use maps suffice. */
export function PlanningGroundMaterial() {
  const { splat, woodland, size } = useGroundMaps();
  const material = useMemo(() => {
    const ground = new THREE.MeshLambertMaterial({ map: splat.ground });
    ground.customProgramCacheKey = () => 'planning-ground-v1';
    ground.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, {
        cropSplat: { value: splat.crops }, woodSplat: { value: woodland },
        groundSize: { value: size }, meadowNoiseMap: getMeadowNoiseUniform(),
      });
      shader.fragmentShader = `
        uniform sampler2D cropSplat, woodSplat;
        uniform float groundSize;
        ${meadowNoise}
      ` + shader.fragmentShader.replace('#include <map_fragment>', `
        // Plane UVs start at +Z. The shared maps start at -Z.
        vec2 uvGround = vec2(vMapUv.x, 1.0 - vMapUv.y);
        vec2 worldXZ = (uvGround - 0.5) * groundSize;
        vec2 field = texture2D(map, uvGround).rg;
        vec3 crops = texture2D(cropSplat, uvGround).rgb;
        float woods = texture2D(woodSplat, uvGround).r;
        float roadDistance = (field.r - 0.5) * ${ROAD_DISTANCE_RANGE * 2}.0;
        vec3 land = pastureTone(vec3(0.24, 0.27, 0.12), meadowDryness(worldXZ));
        land = mix(land, vec3(0.24, 0.17, 0.10), field.g);
        land = mix(land, vec3(0.17, 0.105, 0.06), crops.r);
        land = mix(land, vec3(0.43, 0.34, 0.16), crops.g);
        land = mix(land, vec3(0.32, 0.32, 0.13), crops.b);
        land = mix(land, vec3(0.08, 0.105, 0.04), woods);
        float road = 1.0 - smoothstep(-1.0, 2.0, roadDistance);
        diffuseColor.rgb *= mix(land, vec3(0.48, 0.39, 0.27), road);
      `);
    };
    return ground;
  }, [splat, woodland, size]);
  useEffect(() => () => material.dispose(), [material]);
  return <primitive object={material} attach="material" />;
}

export function GroundMaterial({ textures }: { textures: THREE.Texture[] }) {
  const { splat, woodland, size } = useGroundMaps();

  const material = useMemo(() => {
    const ground = new THREE.MeshPhysicalMaterial({
      map: textures[0], normalMap: textures[1], normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 1, metalness: 0, specularIntensity: 0, dithering: true,
    });
    ground.customProgramCacheKey = () => 'ground-splat-hex-v9';
    ground.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, {
        macroAlbedo: { value: textures[6] },
        grassAlbedo: { value: textures[0] }, grassNormal: { value: textures[1] },
        soilAlbedo: { value: textures[2] }, soilNormal: { value: textures[3] },
        roadAlbedo: { value: textures[4] }, roadNormal: { value: textures[5] },
        groundSplat: { value: splat.ground }, cropSplat: { value: splat.crops }, woodSplat: { value: woodland }, groundSize: { value: size },
        groundContacts, meadowNoiseMap: getMeadowNoiseUniform(),
      });
      shader.vertexShader = 'varying vec3 vGroundPosition;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nvGroundPosition = (modelMatrix * vec4(position, 1.0)).xyz;');
      shader.fragmentShader = `
        varying vec3 vGroundPosition;
        uniform sampler2D macroAlbedo, grassAlbedo, grassNormal, soilAlbedo, soilNormal, roadAlbedo, roadNormal, groundSplat, cropSplat, woodSplat;
        uniform float groundSize;
        ${hexTiling}
        ${meadowNoise}
        ${groundContactGLSL}
        // Across a junction the distance to the nearest verge changes
        // very little. Fade out the worn strips where the lane opens up.
        float roadContinuity(vec2 uv) {
          vec2 du = vec2(5.0 / groundSize, 0.0);
          float x = textureLod(groundSplat, uv + du, 0.0).r - textureLod(groundSplat, uv - du, 0.0).r;
          float z = textureLod(groundSplat, uv + du.yx, 0.0).r - textureLod(groundSplat, uv - du.yx, 0.0).r;
          return smoothstep(1.5, 5.5, length(vec2(x, z)) * ${ROAD_DISTANCE_RANGE * 2}.0);
        }
        // Fade a periodic pattern out before its period drops below a few pixels.
        float patternFade(float coordinate, float period) {
          float footprint = length(vec2(dFdx(coordinate), dFdy(coordinate)));
          return 1.0 - smoothstep(0.2, 0.55, footprint / period);
        }
      ` + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
        vec2 groundUv = vGroundPosition.xz;
        vec2 splatUv = groundUv / groundSize + 0.5;
        vec2 field = texture2D(groundSplat, splatUv).rg;
        vec4 crop = texture2D(cropSplat, splatUv);
        float roadDistance = (field.r - 0.5) * ${ROAD_DISTANCE_RANGE * 2}.0;
        // World-scale breakup; full-color scans carry the fine detail.
        vec3 macroColor = texture2D(macroAlbedo, groundUv * 0.008).rgb;
        float macroNoise = clamp(dot(macroColor, vec3(0.333)) * 4.0, 0.0, 1.0);
        float edgeNoise = texture2D(soilAlbedo, groundUv * 0.7).r - 0.15;
        float roadWeight = 1.0 - smoothstep(-1.0, 2.0, roadDistance + edgeNoise * 1.8);
        // Worn bare patches in the pasture: gateways, scrapes, thin soil over chalk.
        float bare = smoothstep(0.8, 0.94, meadowValue(groundUv / 11.0 + 31.0) + edgeNoise * 0.45) * 0.45;
        float soilWeight = clamp(field.g + smoothstep(0.57, 0.84, macroNoise) * 0.12 + bare * (1.0 - field.g), 0.0, 1.0);
        vec2 grassUv = groundUv * 1.64;
        vec2 soilUv = groundUv * 1.35;
        vec2 roadUv = groundUv * 0.95;
        vec2 groundDx = dFdx(groundUv), groundDy = dFdy(groundUv);
        GroundSample surface = GroundSample(vec3(0.0), vec3(0.0));
        if (roadWeight <= 0.995) {
          surface = sampleGround(grassAlbedo, grassNormal, grassUv, groundDx * 1.64, groundDy * 1.64);
          if (soilWeight > 0.01) {
            GroundSample soil = sampleGround(soilAlbedo, soilNormal, soilUv, groundDx * 1.35, groundDy * 1.35);
            surface.color = mix(surface.color, soil.color, soilWeight);
            surface.normal = mix(surface.normal, soil.normal, soilWeight);
          }
        }
        if (roadWeight > 0.005) {
          GroundSample road = sampleGround(roadAlbedo, roadNormal, roadUv, groundDx * 0.95, groundDy * 0.95);
          float blend = roadWeight > 0.995 ? 1.0 : roadWeight;
          surface.color = mix(surface.color, road.color, blend);
          surface.normal = mix(surface.normal, road.normal, blend);
        }
        vec3 groundColor = surface.color;
        float grassWeight = (1.0 - roadWeight) * (1.0 - soilWeight);
        groundColor = mix(groundColor, groundColor * (0.55 + macroColor * 2.5), grassWeight * 0.65);
        // Late-summer pasture: pull the lush scan toward straw and olive; take
        // the brick red out of the gravel so roads read as packed dirt.
        float groundLuma = dot(groundColor, vec3(0.2126, 0.7152, 0.0722));
        vec3 dryGrass = mix(vec3(groundLuma), groundColor, 0.8) * vec3(1.04, 0.98, 0.82);
        vec3 dirtRoad = mix(vec3(groundLuma), groundColor, 0.18) * vec3(1.09, 1.045, 0.86);
        // Two worn strips on either side of the lane. Follow the same signed
        // distance as the verge, so bends and junctions need no extra mesh.
        float wheelPath = -roadDistance + 0.48 * (meadowValue(groundUv / 4.3) - 0.5) + edgeNoise * 0.6;
        float rutDistance = min(abs(wheelPath - 1.25), abs(wheelPath - 2.85));
        float laneWear = roadWeight * patternFade(roadDistance, 3.2);
        if (laneWear > 0.0) laneWear *= roadContinuity(splatUv);
        float wheelWear = laneWear * patternFade(roadDistance, 0.86);
        wheelWear *= 1.0 - smoothstep(60.0, 240.0, length(vViewPosition));
        float rut = (1.0 - smoothstep(0.035, 0.41, rutDistance)) * wheelWear;
        float dust = meadowValueB(groundUv * 0.84 + 23.0) * 0.5 + meadowValue(groundUv * 0.21 - 9.0) * 0.5;
        float shoulder = smoothstep(-1.0, 0.6, roadDistance + edgeNoise);
        dirtRoad *= mix(vec3(0.9, 0.86, 0.79), vec3(1.26, 1.23, 1.15), dust);
        dirtRoad *= 1.0 - shoulder * 0.24 - rut * (0.13 + 0.17 * dust);
        // Grass holds on along the crown of the lane, between the wheels.
        float crown = smoothstep(3.3, 4.1, wheelPath) * laneWear * smoothstep(0.35, 0.75, meadowValue(groundUv / 2.6 + 5.0) + edgeNoise);
        float rutHeight = -0.018 * rut;

        // Pasture changes over tens of metres, from lush green to sun-dried straw.
        float dryness = meadowDryness(groundUv);
        vec3 lushGrass = pastureTone(groundColor, 0.0);
        vec3 pasture = pastureTone(groundColor, dryness);
        // Verges and ditches beside the lanes stay damp and green.
        float verge = smoothstep(0.3, 1.2, roadDistance) * (1.0 - smoothstep(2.2, 3.8, roadDistance + edgeNoise * 1.5));
        pasture = mix(pasture, lushGrass * 0.82, verge * 0.7);
        // Faint animal tracks wander across some fields.
        float trackNoise = meadowValueB(groundUv / 48.0 + 7.0);
        float track = (1.0 - smoothstep(0.004, 0.018, abs(trackNoise - 0.5)))
          * smoothstep(0.55, 0.68, meadowValue(groundUv / 150.0 - 3.0)) * patternFade(trackNoise, 0.05);
        pasture = mix(pasture, dirtRoad * 0.95, track * 0.55);
        groundColor = mix(groundColor, pasture, grassWeight);
        dirtRoad = mix(dirtRoad, lushGrass * 0.92, crown * 0.42);
        groundColor = mix(groundColor, dirtRoad, roadWeight);

        // Farmland. Rows run along each plot's long side.
        float rowAngle = crop.a * 3.14159265;
        vec2 acrossRows = vec2(cos(rowAngle), sin(rowAngle));
        float rowCoord = dot(groundUv, acrossRows);
        float cropWeight = (1.0 - roadWeight);
        // Ragged headlands rather than a soft blur at each plot edge.
        vec3 cropEdge = smoothstep(0.3, 0.7, crop.rgb + edgeNoise * 0.35);
        float ploughed = cropEdge.r * cropWeight;
        float stubble = cropEdge.g * cropWeight;
        float hay = cropEdge.b * cropWeight;
        float furrowFade = patternFade(rowCoord, 0.85);
        // Hand-guided ploughing wanders a little from row to row.
        float furrowPhase = rowCoord * 7.392 + meadowValue(groundUv / 6.0) * 1.6;
        float furrow = sin(furrowPhase) * furrowFade;
        if (ploughed > 0.005) {
          // Turned earth: darker and wetter than the dry scan, ridged in rows.
          vec3 turned = mix(vec3(groundLuma), groundColor, 0.5) * vec3(0.8, 0.7, 0.6) * (0.94 + 0.1 * furrow);
          groundColor = mix(groundColor, turned, ploughed);
        }
        if (stubble > 0.005) {
          // Harvested corn: pale straw in reaper-width swaths over fine rows.
          float swath = sin(rowCoord * 1.366 + meadowValue(groundUv / 40.0) * 2.0);
          float rows = sin(rowCoord * 34.9) * patternFade(rowCoord, 0.18);
          vec3 straw = vec3(groundLuma) * vec3(1.72, 1.42, 0.74) * (0.93 + 0.09 * swath + 0.08 * rows);
          groundColor = mix(groundColor, straw, stubble * 0.9);
        }
        if (hay > 0.005) {
          // Uncut hay: taller, paler grass combed into broad sheens by the wind.
          float sheen = meadowValue(vec2(rowCoord / 14.0, dot(groundUv, vec2(-acrossRows.y, acrossRows.x)) / 40.0));
          vec3 hayColor = dryGrass * vec3(1.14, 1.1, 0.84) * (0.92 + 0.16 * sheen);
          groundColor = mix(groundColor, hayColor, hay);
        }
        // Leaf litter and moss under the woods and rows, in the canopy's shade.
        float woodFloor = smoothstep(0.1, 0.6, texture2D(woodSplat, splatUv).r + edgeNoise * 0.25) * (1.0 - roadWeight);
        if (woodFloor > 0.005) {
          float litterNoise = meadowValue(groundUv / 3.5 + 41.0);
          vec3 litter = vec3(groundLuma) * vec3(0.92, 0.74, 0.5) * (0.72 + 0.35 * litterNoise);
          vec3 moss = lushGrass * 0.62;
          vec3 floorColor = mix(litter, moss, 0.25 + smoothstep(0.4, 0.8, meadowValueB(groundUv / 9.0 - 13.0)) * 0.5) * 0.86;
          groundColor = mix(groundColor, floorColor, woodFloor);
        }
        // Soil seen between the grass blades near the camera lies in their shade.
        float swardShade = (1.0 - roadWeight) * (1.0 - soilWeight) * (1.0 - woodFloor);
        groundColor *= mix(1.0, mix(0.7, 1.0, smoothstep(12.0, 90.0, length(vViewPosition))), swardShade);
        // Past the range where the scans still read, field-sized blotches keep
        // the middle distance from settling into one flat tone.
        float farBlend = smoothstep(60.0, 320.0, length(vViewPosition));
        float farPatch = meadowValueB(groundUv / 55.0 + 11.0) * 0.7 + meadowValue(groundUv / 19.0 - 23.0) * 0.3;
        groundColor *= mix(1.0, 0.74 + 0.52 * farPatch, farBlend * (1.0 - roadWeight));
        diffuseColor.rgb *= groundColor * mix(0.78, 1.02, macroNoise);
        if (distance(cameraPosition.xz, groundUv) < 96.0) {
          vec2 outward;
          diffuseColor.rgb *= 1.0 - groundContact(groundUv, outward) * 0.76;
        }
      `);
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `
        vec3 groundNormal = surface.normal * 2.0 - 1.0;
        // Sub-pixel relief fades before it can shimmer along the horizon.
        float normalFade = 1.0 - smoothstep(45.0, 180.0, length(vViewPosition));
        groundNormal.xy *= normalScale * normalFade * (1.0 + roadWeight * 0.52 - rut * 0.65);
        // Convert the height gradient from screen pixels to world XZ.
        float det = groundDx.x * groundDy.y - groundDx.y * groundDy.x;
        vec2 slope = dFdx(rutHeight) * vec2(groundDy.y, -groundDy.x)
          + dFdy(rutHeight) * vec2(-groundDx.y, groundDx.x);
        groundNormal.xy -= slope * sign(det) / max(abs(det), 1e-7);
        normal = normalize(getTangentFrame(-vViewPosition, normal, groundUv) * normalize(groundNormal));
        if (ploughed > 0.005) {
          // Furrow ridges tilt the surface across the rows.
          vec3 ridgeTilt = vec3(acrossRows.x, 0.0, acrossRows.y) * cos(furrowPhase) * 0.22 * ploughed * furrowFade;
          normal = normalize(normal + (viewMatrix * vec4(ridgeTilt, 0.0)).xyz);
        }
      `);
    };
    return ground;
  }, [textures, splat, woodland, size]);
  useLayoutEffect(() => {
    groundShaderInputs.groundSplat.value = splat.ground;
    groundShaderInputs.cropSplat.value = splat.crops;
    groundShaderInputs.woodSplat.value = woodland;
    groundShaderInputs.grassAlbedo.value = textures[0];
    groundShaderInputs.soilAlbedo.value = textures[2];
    groundShaderInputs.macroAlbedo.value = textures[6];
    groundShaderInputs.groundSize.value = size;
  }, [splat, woodland, textures, size]);
  useEffect(() => () => material.dispose(), [material]);
  return <primitive object={material} attach="material" />;
}
