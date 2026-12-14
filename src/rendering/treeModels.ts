import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TreeInstance } from '../trees';
import { SUN_COLOR, SUN_DIRECTION, SUN_INTENSITY } from './sunDirection';
import { foliageWind } from './foliageCards';

/**
 * Offline-exported tree species loader for Three.js / TreeGen Studio (ProcThreeTree) GLBs.
 *
 * Each enabled species in `/assets/trees/manifest.json` is loaded once, normalized to
 * match the battlefield's canonical tree scale and trunk-base origin, split into merged
 * wood and foliage parts, and patched to share the battlefield's wind, cascaded sun
 * shadows, cloud shadows and backlit foliage glow. Any missing or disabled species falls
 * back cleanly to the procedural geometries in `TreeRenderer.tsx`.
 */

export type TreeKind = TreeInstance['type'];
export type TreeHabitat = TreeInstance['habitat'];
export type TreePartRole = 'wood' | 'foliage';

export interface TreeSpeciesManifestEntry {
  id: string;
  type: TreeKind;
  /** Primary (near / detail) GLB path, e.g. `/assets/trees/oak.glb`. */
  url: string;
  /** Optional low-poly GLB path for far (`lite`) chunks; omit or null to keep billboard-card lite LOD. */
  liteUrl?: string | null;
  /** Set `false` to keep a template slot inert until its GLB is dropped in (avoids 404s). */
  enabled?: boolean;
  /** Relative selection weight among enabled species of the same `type` and `habitat`. */
  weight?: number;
  /** Habitats where this species grows; defaults to all three. */
  habitats?: TreeHabitat[];
  /** Target height in metres at `scale = 1` (defaults to 8.6 m broadleaf, 9.2 m conifer). */
  targetHeight?: number;
  /** Depth in metres the base sinks below y = 0 so trunks stay seated on slopes (default 0.08). */
  sink?: number;
  /** Alpha cutout threshold for foliage materials (default 0.42). */
  alphaTest?: number;
  /** Optional hex tint multiplied onto wood materials. */
  woodTint?: string;
  /** Optional hex tint multiplied onto foliage materials. */
  foliageTint?: string;
  /** Multiplier on wind sway amplitude (default 1.0). */
  swayScale?: number;
  /** Horizontal spread multiplier per habitat, applied jointly to wood and foliage so leaves stay attached. */
  habitatSpread?: Partial<Record<TreeHabitat, number>>;
}

export interface TreeManifest {
  version: number;
  species: TreeSpeciesManifestEntry[];
}

export interface TreePartAsset {
  role: TreePartRole;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  depthMaterial: THREE.MeshDepthMaterial;
}

export interface LoadedTreeSpecies {
  id: string;
  type: TreeKind;
  weight: number;
  habitats: readonly TreeHabitat[];
  habitatSpread: Record<TreeHabitat, number>;
  detail: TreePartAsset[];
  lite: TreePartAsset[] | null;
}

export interface TreeAssetCatalog {
  deciduous: readonly LoadedTreeSpecies[];
  conifer: readonly LoadedTreeSpecies[];
}

export const EMPTY_TREE_CATALOG: TreeAssetCatalog = {
  deciduous: [],
  conifer: [],
};

const DEFAULT_MANIFEST_URL = '/assets/trees/manifest.json';
const DEFAULT_HEIGHT: Record<TreeKind, number> = { deciduous: 8.6, conifer: 9.2 };
const DEFAULT_HABITATS: readonly TreeHabitat[] = ['wood', 'line', 'lone'];
const DEFAULT_SPREAD: Record<TreeHabitat, number> = { wood: 1.12, line: 1.05, lone: 1.0 };

const FOLIAGE_NAME_RE = /leaf|leaves|foliage|needle|canopy|frond|blossom|flower|sprig|card/i;
const WOOD_NAME_RE = /trunk|bark|branch|limb|stem|wood|log|root/i;

const FOLIAGE_THROUGH = 0.28;
const FOLIAGE_GLOW = 0.85;
const FOLIAGE_SHADE_LEAK = 0.48;

function classifyMeshRole(mesh: THREE.Mesh, material: THREE.Material): TreePartRole {
  const matName = material.name || '';
  const meshName = mesh.name || '';
  if (FOLIAGE_NAME_RE.test(matName) || FOLIAGE_NAME_RE.test(meshName)) return 'foliage';
  if (WOOD_NAME_RE.test(matName) || WOOD_NAME_RE.test(meshName)) return 'wood';
  const std = material as THREE.MeshStandardMaterial;
  if (material.transparent || material.alphaTest > 0 || std.alphaMap != null || material.side === THREE.DoubleSide) {
    return 'foliage';
  }
  return 'wood';
}

interface RawMeshPart {
  role: TreePartRole;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

function copyAttributeSlice(
  attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  start: number,
  count: number,
): THREE.Float32BufferAttribute {
  const item = attr.itemSize;
  const out = new Float32Array(count * item);
  for (let i = 0; i < count; i++) {
    const idx = start + i;
    out[i * item] = attr.getX(idx);
    if (item > 1) out[i * item + 1] = attr.getY(idx);
    if (item > 2) out[i * item + 2] = attr.getZ(idx);
    if (item > 3) out[i * item + 3] = attr.getW(idx);
  }
  return new THREE.Float32BufferAttribute(out, item);
}

/**
 * Ensure every geometry in a merge batch has matching non-indexed Float32 attributes
 * (`position`, `normal`, `uv`, and optional `color`) so `mergeGeometries` never fails.
 */
function normalizeGeometriesForMerge(geometries: THREE.BufferGeometry[]): {
  merged: THREE.BufferGeometry;
  hasVertexColors: boolean;
} | null {
  if (geometries.length === 0) return null;
  const hasAnyColor = geometries.some((g) => g.getAttribute('color') != null);
  const prepared: THREE.BufferGeometry[] = [];

  for (const src of geometries) {
    const g = src.index ? src.toNonIndexed() : src.clone();
    const pos = g.getAttribute('position');
    if (!pos || pos.count === 0) {
      g.dispose();
      continue;
    }
    if ((pos as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute || !(pos.array instanceof Float32Array)) {
      g.setAttribute('position', copyAttributeSlice(pos, 0, pos.count));
    }
    const nrm = g.getAttribute('normal');
    if (!nrm) {
      g.computeVertexNormals();
    } else if ((nrm as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute || !(nrm.array instanceof Float32Array)) {
      g.setAttribute('normal', copyAttributeSlice(nrm, 0, pos.count));
    }
    const uv = g.getAttribute('uv');
    if (!uv) {
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.count * 2), 2));
    } else if ((uv as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute || !(uv.array instanceof Float32Array)) {
      g.setAttribute('uv', copyAttributeSlice(uv, 0, pos.count));
    }
    if (hasAnyColor) {
      const col = g.getAttribute('color');
      if (!col) {
        const white = new Float32Array(pos.count * 3);
        white.fill(1);
        g.setAttribute('color', new THREE.Float32BufferAttribute(white, 3));
      } else if (
        col.itemSize !== 3
        || (col as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute
        || !(col.array instanceof Float32Array)
      ) {
        // Normalize RGBA/interleaved/integer vertex colours to Float32 RGB.
        const rgb = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
          rgb[i * 3] = col.getX(i);
          rgb[i * 3 + 1] = col.getY(i);
          rgb[i * 3 + 2] = col.getZ(i);
        }
        g.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
      }
    }
    // Strip auxiliary attributes (tangent, uv1, morphs, skinning) that can differ across sub-meshes.
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv' && !(hasAnyColor && key === 'color')) {
        g.deleteAttribute(key);
      }
    }
    g.morphAttributes = {};
    prepared.push(g);
  }

  if (prepared.length === 0) return null;
  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) g.dispose();
  if (!merged) return null;
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return { merged, hasVertexColors: hasAnyColor };
}

function injectGlbTreeSway(
  shader: THREE.WebGLProgramParametersWithUniforms,
  swayScale: number,
  isFoliage: boolean,
) {
  shader.uniforms.foliageWind = foliageWind;
  shader.uniforms.glbTreeSway = { value: swayScale };
  const swayProject = /* glsl */ `
    vec4 swayLocal = vec4( transformed, 1.0 );
    float treeScale = 1.0;
    #ifdef USE_INSTANCING
      swayLocal = instanceMatrix * swayLocal;
      treeScale = 0.5 * ( length( instanceMatrix[ 0 ].xyz ) + length( instanceMatrix[ 1 ].xyz ) );
    #endif
    vec4 swayWorld = modelMatrix * swayLocal;
    {
      float heightFactor = clamp( transformed.y / 8.0, 0.0, 1.4 );
      float bend = heightFactor * heightFactor * 0.14 * treeScale * glbTreeSway;
      float gust = sin( foliageWind * 0.9 - swayWorld.x * 0.06 - swayWorld.z * 0.024 ) * 0.6
        + sin( foliageWind * 1.7 - swayWorld.x * 0.13 + swayWorld.z * 0.09 ) * 0.4;
      swayWorld.xz += vec2( 0.93, 0.37 ) * ( 0.35 + 0.65 * gust ) * bend;
      ${isFoliage ? `
      float flutter = sin( foliageWind * 4.1 + dot( transformed, vec3( 5.3, 3.7, 4.9 ) ) );
      swayWorld.xyz += vec3( flutter, flutter * 0.6, -flutter ) * min( bend * 0.35, 0.035 );
      ` : ''}
    }
    vec4 mvPosition = viewMatrix * swayWorld;
    gl_Position = projectionMatrix * mvPosition;
  `;

  shader.vertexShader = 'uniform float foliageWind;\nuniform float glbTreeSway;\n' + shader.vertexShader
    .replace('#include <project_vertex>', swayProject)
    .replace('#include <worldpos_vertex>', `
      #if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined( USE_SHADOWMAP ) || defined( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
        vec4 worldPosition = swayWorld;
      #endif
    `);
}

function configureTexture(tex: THREE.Texture | null | undefined, isColor: boolean): THREE.Texture | null {
  if (!tex) return null;
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(tex.anisotropy, 4);
  tex.needsUpdate = true;
  return tex;
}

function buildAdaptedMaterials(
  source: THREE.Material,
  role: TreePartRole,
  entry: TreeSpeciesManifestEntry,
  hasVertexColors: boolean,
): { material: THREE.MeshStandardMaterial; depthMaterial: THREE.MeshDepthMaterial } {
  const src = source as THREE.MeshStandardMaterial;
  const isFoliage = role === 'foliage';
  const swayScale = entry.swayScale ?? 1.0;

  const map = configureTexture(src.map, true);
  const normalMap = configureTexture(src.normalMap, false);
  const roughnessMap = configureTexture(src.roughnessMap, false);
  const aoMap = configureTexture(src.aoMap, false);
  const alphaMap = configureTexture(src.alphaMap, false);

  const baseColor = src.color ? src.color.clone() : new THREE.Color('#ffffff');
  const tintHex = isFoliage ? entry.foliageTint : entry.woodTint;
  if (tintHex) baseColor.multiply(new THREE.Color(tintHex));

  const alphaTest = isFoliage
    ? (entry.alphaTest ?? (src.alphaTest > 0 ? src.alphaTest : 0.42))
    : 0;

  const material = new THREE.MeshStandardMaterial({
    name: `${entry.id}-${role}`,
    color: baseColor,
    vertexColors: hasVertexColors,
    map,
    normalMap,
    normalScale: src.normalScale ? src.normalScale.clone() : new THREE.Vector2(1, 1),
    roughnessMap,
    aoMap,
    alphaMap,
    roughness: isFoliage ? Math.max(src.roughness ?? 1, 0.85) : Math.max(src.roughness ?? 1, 0.9),
    metalness: 0,
    emissive: new THREE.Color(isFoliage ? '#3f4f39' : '#2a241d'),
    emissiveMap: isFoliage ? map : null,
    emissiveIntensity: isFoliage ? 0.11 : 0.14,
    transparent: false,
    alphaTest,
    alphaToCoverage: false,
    side: isFoliage ? THREE.DoubleSide : THREE.FrontSide,
  });

  if (isFoliage) {
    // Opt into `sunCascades.ts` soft canopy shadow diffusion so leaves stay airy.
    material.defines = { ...material.defines, FOLIAGE_CANOPY: 1 };
  }

  material.onBeforeCompile = (shader) => {
    injectGlbTreeSway(shader, swayScale, isFoliage);
    if (!isFoliage) return;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_fragment>', `
        #ifdef USE_MAP
          // Keep leaf silhouettes crisp at range instead of collapsing into dark blobs.
          diffuseColor *= texture2D( map, vMapUv, -0.45 );
        #endif
      `)
      .replace('#include <lights_fragment_end>', `
        #include <lights_fragment_end>
        reflectedLight.directDiffuse *= 0.86;
        #if NUM_DIR_LIGHTS > 0
        {
          vec3 foliageSun = normalize( ( viewMatrix * vec4( ${SUN_DIRECTION.x.toFixed(4)}, ${SUN_DIRECTION.y.toFixed(4)}, ${SUN_DIRECTION.z.toFixed(4)}, 0.0 ) ).xyz );
          float foliageBack = clamp( 0.35 - dot( normal, foliageSun ) * 0.65, 0.0, 1.0 );
          float foliageGlow = pow( clamp( dot( geometryViewDir, -foliageSun ), 0.0, 1.0 ), 4.0 );
          vec3 foliageSunLight = vec3( ${(SUN_COLOR.r * SUN_INTENSITY).toFixed(4)}, ${(SUN_COLOR.g * SUN_INTENSITY).toFixed(4)}, ${(SUN_COLOR.b * SUN_INTENSITY).toFixed(4)} ) * mix( ${FOLIAGE_SHADE_LEAK.toFixed(2)}, 1.0, sunCascadeShadow );
          reflectedLight.directDiffuse += foliageSunLight * BRDF_Lambert( material.diffuseColor * vec3( 1.1, 1.16, 0.52 ) )
            * foliageBack * ( ${FOLIAGE_THROUGH.toFixed(2)} + ${FOLIAGE_GLOW.toFixed(2)} * foliageGlow );
        }
        #endif
      `);
  };
  material.customProgramCacheKey = () => `glb-tree-${role}-v1-${swayScale.toFixed(2)}`;

  const depthMaterial = new THREE.MeshDepthMaterial({
    map: isFoliage ? map : null,
    alphaMap: isFoliage ? alphaMap : null,
    alphaTest,
    side: isFoliage ? THREE.DoubleSide : THREE.FrontSide,
  });
  depthMaterial.onBeforeCompile = (shader) => injectGlbTreeSway(shader, swayScale, isFoliage);
  depthMaterial.customProgramCacheKey = () => `glb-tree-depth-${role}-v1-${swayScale.toFixed(2)}`;

  return { material, depthMaterial };
}

/**
 * Extract, ground-anchor, height-normalize and merge all meshes from a loaded GLB tree
 * into compact per-material wood and foliage parts ready for `InstancedMesh`.
 */
function extractTreeParts(root: THREE.Object3D, entry: TreeSpeciesManifestEntry): TreePartAsset[] {
  root.updateMatrixWorld(true);
  const rawParts: RawMeshPart[] = [];
  const sourceGeometries = new Set<THREE.BufferGeometry>();
  const sourceMaterials = new Set<THREE.Material>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    sourceGeometries.add(mesh.geometry);
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of materials) if (mat) sourceMaterials.add(mat);

    const baseGeo = mesh.geometry.clone();
    baseGeo.applyMatrix4(mesh.matrixWorld);

    if (Array.isArray(mesh.material) && baseGeo.groups.length > 0) {
      // Split multi-material primitives by group so each material gets its own bucket.
      const nonIndexed = baseGeo.index ? baseGeo.toNonIndexed() : baseGeo;
      for (const grp of baseGeo.groups) {
        const mat = mesh.material[grp.materialIndex ?? 0];
        if (!mat || grp.count <= 0) continue;
        const sub = new THREE.BufferGeometry();
        for (const [attrName, attr] of Object.entries(nonIndexed.attributes)) {
          sub.setAttribute(attrName, copyAttributeSlice(attr, grp.start, grp.count));
        }
        rawParts.push({ role: classifyMeshRole(mesh, mat), geometry: sub, material: mat });
      }
      if (nonIndexed !== baseGeo) nonIndexed.dispose();
      baseGeo.dispose();
    } else {
      const mat = materials[0];
      if (!mat) {
        baseGeo.dispose();
        return;
      }
      rawParts.push({ role: classifyMeshRole(mesh, mat), geometry: baseGeo, material: mat });
    }
  });

  if (rawParts.length === 0) return [];

  // Compute overall vertical bounds and anchor X/Z at the base of the trunk rather than
  // the foliage centroid, so leaning crowns do not push the trunk off (0, 0).
  const fullBox = new THREE.Box3();
  const v = new THREE.Vector3();
  for (const part of rawParts) {
    part.geometry.computeBoundingBox();
    if (part.geometry.boundingBox) fullBox.union(part.geometry.boundingBox);
  }

  const rawHeight = Math.max(fullBox.max.y - fullBox.min.y, 0.01);
  const baseBandTop = fullBox.min.y + rawHeight * 0.12;
  let baseSumX = 0, baseSumZ = 0, baseCount = 0;
  for (const part of rawParts) {
    if (part.role !== 'wood') continue;
    const pos = part.geometry.getAttribute('position');
    if (!pos) continue;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y <= baseBandTop) {
        baseSumX += pos.getX(i);
        baseSumZ += pos.getZ(i);
        baseCount++;
      }
    }
  }
  const fullCenter = fullBox.getCenter(v);
  const anchorX = baseCount > 0 ? baseSumX / baseCount : fullCenter.x;
  const anchorZ = baseCount > 0 ? baseSumZ / baseCount : fullCenter.z;
  const targetHeight = entry.targetHeight ?? DEFAULT_HEIGHT[entry.type];
  const scale = targetHeight / rawHeight;
  const sink = entry.sink ?? 0.08;

  const normalizeMatrix = new THREE.Matrix4()
    .makeTranslation(0, -sink, 0)
    .multiply(new THREE.Matrix4().makeScale(scale, scale, scale))
    .multiply(new THREE.Matrix4().makeTranslation(-anchorX, -fullBox.min.y, -anchorZ));

  // Bucket by role + material UUID so identical materials collapse into one draw call.
  const buckets = new Map<string, { role: TreePartRole; material: THREE.Material; geometries: THREE.BufferGeometry[] }>();
  for (const part of rawParts) {
    part.geometry.applyMatrix4(normalizeMatrix);
    const key = `${part.role}:${part.material.uuid}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { role: part.role, material: part.material, geometries: [] };
      buckets.set(key, bucket);
    }
    bucket.geometries.push(part.geometry);
  }

  const assets: TreePartAsset[] = [];
  for (const bucket of buckets.values()) {
    const normalized = normalizeGeometriesForMerge(bucket.geometries);
    for (const g of bucket.geometries) g.dispose();
    if (!normalized) continue;
    const { material, depthMaterial } = buildAdaptedMaterials(
      bucket.material,
      bucket.role,
      entry,
      normalized.hasVertexColors,
    );
    assets.push({
      role: bucket.role,
      geometry: normalized.merged,
      material,
      depthMaterial,
    });
  }

  // Dispose unused original GLB geometries and wrapper materials (textures stay alive on our adapted materials).
  for (const g of sourceGeometries) g.dispose();
  for (const m of sourceMaterials) m.dispose();

  return assets;
}

async function loadGlbParts(loader: GLTFLoader, url: string, entry: TreeSpeciesManifestEntry): Promise<TreePartAsset[]> {
  const gltf = await loader.loadAsync(url);
  return extractTreeParts(gltf.scene, entry);
}

async function loadSpeciesEntry(loader: GLTFLoader, entry: TreeSpeciesManifestEntry): Promise<LoadedTreeSpecies | null> {
  try {
    const detail = await loadGlbParts(loader, entry.url, entry);
    if (detail.length === 0) {
      console.warn(`treeModels: "${entry.id}" (${entry.url}) contained no meshes; skipping.`);
      return null;
    }
    let lite: TreePartAsset[] | null = null;
    if (entry.liteUrl) {
      try {
        const liteParts = await loadGlbParts(loader, entry.liteUrl, entry);
        if (liteParts.length > 0) lite = liteParts;
      } catch (err) {
        console.warn(`treeModels: failed to load lite LOD for "${entry.id}" (${entry.liteUrl}); falling back to billboard lite.`, err);
      }
    }
    return {
      id: entry.id,
      type: entry.type,
      weight: Math.max(entry.weight ?? 1, 0.01),
      habitats: entry.habitats && entry.habitats.length > 0 ? entry.habitats : DEFAULT_HABITATS,
      habitatSpread: {
        wood: entry.habitatSpread?.wood ?? DEFAULT_SPREAD.wood,
        line: entry.habitatSpread?.line ?? DEFAULT_SPREAD.line,
        lone: entry.habitatSpread?.lone ?? DEFAULT_SPREAD.lone,
      },
      detail,
      lite,
    };
  } catch (err) {
    console.warn(`treeModels: failed to load "${entry.id}" (${entry.url}); falling back.`, err);
    return null;
  }
}

let cachedCatalogPromise: Promise<TreeAssetCatalog> | null = null;
let cachedCatalog: TreeAssetCatalog | null = null;

export function getLoadedTreeCatalog(): TreeAssetCatalog {
  return cachedCatalog ?? EMPTY_TREE_CATALOG;
}

/**
 * Load and cache every enabled GLB species listed in `manifest.json`.
 * Never throws: missing manifests or broken individual GLBs fall back cleanly to procedural trees.
 */
export function loadTreeAssetCatalog(manifestUrl = DEFAULT_MANIFEST_URL): Promise<TreeAssetCatalog> {
  if (cachedCatalogPromise) return cachedCatalogPromise;
  cachedCatalogPromise = (async () => {
    try {
      const response = await fetch(manifestUrl);
      if (!response.ok) {
        cachedCatalog = EMPTY_TREE_CATALOG;
        return cachedCatalog;
      }
      const manifest = (await response.json()) as Partial<TreeManifest>;
      const entries = Array.isArray(manifest.species)
        ? manifest.species.filter((entry) => entry && entry.enabled !== false && typeof entry.url === 'string' && entry.url.length > 0)
        : [];
      if (entries.length === 0) {
        cachedCatalog = EMPTY_TREE_CATALOG;
        return cachedCatalog;
      }

      const loader = new GLTFLoader();
      const settled = await Promise.all(entries.map((entry) => loadSpeciesEntry(loader, entry)));
      const deciduous: LoadedTreeSpecies[] = [];
      const conifer: LoadedTreeSpecies[] = [];
      for (const species of settled) {
        if (!species) continue;
        if (species.type === 'deciduous') deciduous.push(species);
        else conifer.push(species);
      }
      cachedCatalog = { deciduous, conifer };
      return cachedCatalog;
    } catch {
      cachedCatalog = EMPTY_TREE_CATALOG;
      return cachedCatalog;
    }
  })();
  return cachedCatalogPromise;
}

/**
 * Deterministically select a loaded GLB species for `tree` using its type, habitat
 * and a `[0, 1)` hash value, or `null` when no GLB species is available for its type.
 */
export function pickTreeSpecies(
  tree: TreeInstance,
  catalog: TreeAssetCatalog,
  hash01: number,
): LoadedTreeSpecies | null {
  const pool = tree.type === 'deciduous' ? catalog.deciduous : catalog.conifer;
  if (pool.length === 0) return null;
  const matched = pool.filter((species) => species.habitats.includes(tree.habitat));
  const candidates = matched.length > 0 ? matched : pool;
  if (candidates.length === 1) return candidates[0];

  let totalWeight = 0;
  for (const species of candidates) totalWeight += species.weight;
  let target = Math.min(Math.max(hash01, 0), 0.999999) * totalWeight;
  for (const species of candidates) {
    target -= species.weight;
    if (target <= 0) return species;
  }
  return candidates[candidates.length - 1];
}
