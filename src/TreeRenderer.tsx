import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { useGameStore } from './store';
import type { TreeInstance } from './trees';
import { buildConiferCrown, buildCrown, foliageDepthMaterial, patchFoliageMaterial } from './rendering/foliageCards';
import {
  getLoadedTreeCatalog,
  loadTreeAssetCatalog,
  pickTreeSpecies,
  type LoadedTreeSpecies,
  type TreeAssetCatalog,
  type TreePartAsset,
} from './rendering/treeModels';
import {
  getActiveUnderstory,
  planUnderstory,
  setActiveUnderstory,
  type UnderstoryPlant,
} from './rendering/woodland';
import { treeLayoutSignature } from './treeIndex';
import { getTerrainMeshHeight } from './Terrain';

function mergeGeometryParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  parts.forEach((part) => part.dispose());
  if (!merged) throw new Error('Unable to build tree geometry');
  merged.computeVertexNormals();
  return merged;
}

function createBentTrunkGeometry(): THREE.BufferGeometry {
  const radialSegments = 9;
  const ringVertices = radialSegments + 1;
  const levels = [
    { y: 0, radius: 0.3, x: 0, z: 0 },
    { y: 1.2, radius: 0.245, x: 0.025, z: -0.015 },
    { y: 2.5, radius: 0.205, x: -0.015, z: 0.035 },
    { y: 3.8, radius: 0.155, x: 0.045, z: 0.02 },
    { y: 5.15, radius: 0.085, x: 0.08, z: -0.015 },
  ];
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  levels.forEach((level, levelIndex) => {
    for (let segment = 0; segment <= radialSegments; segment++) {
      const angle = (segment / radialSegments) * Math.PI * 2;
      const irregularity = 1 + Math.sin(segment * 4.17 + levelIndex * 1.91) * 0.055;
      positions.push(
        level.x + Math.cos(angle) * level.radius * irregularity,
        level.y,
        level.z + Math.sin(angle) * level.radius * irregularity,
      );
      uvs.push(segment / radialSegments, level.y / levels[levels.length - 1].y);
    }
  });

  for (let level = 0; level < levels.length - 1; level++) {
    for (let segment = 0; segment < radialSegments; segment++) {
      const lower = level * ringVertices + segment;
      const lowerNext = lower + 1;
      const upper = (level + 1) * ringVertices + segment;
      const upperNext = upper + 1;
      indices.push(lower, upper, lowerNext, lowerNext, upper, upperNext);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function createBranchGeometry(): THREE.BufferGeometry {
  const branchSpecs: Array<{
    from: THREE.Vector3;
    to: THREE.Vector3;
    baseRadius: number;
  }> = [
    { from: new THREE.Vector3(0, 2.55, 0), to: new THREE.Vector3(-1.25, 4.15, 0.3), baseRadius: 0.12 },
    { from: new THREE.Vector3(0.02, 2.85, 0), to: new THREE.Vector3(1.2, 4.55, 0.55), baseRadius: 0.11 },
    { from: new THREE.Vector3(0.03, 3.2, 0), to: new THREE.Vector3(0.3, 5.15, -1.05), baseRadius: 0.1 },
    { from: new THREE.Vector3(0.04, 3.4, 0), to: new THREE.Vector3(-0.55, 5.45, -0.45), baseRadius: 0.085 },
  ];

  return mergeGeometryParts(branchSpecs.map(({ from, to, baseRadius }) => {
    const direction = new THREE.Vector3().subVectors(to, from);
    const midpoint = new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5);
    const branch = new THREE.CylinderGeometry(baseRadius * 0.42, baseRadius, direction.length(), 6);
    branch.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()),
    );
    branch.translate(midpoint.x, midpoint.y, midpoint.z);
    return branch;
  }));
}

// Boughs spread well past the trunk and hang low round it, with a separate
// head on top. The lowest leaves stay above turret height: a tank under the
// trees is seen, as the sight rules have it.
const BROADLEAF_SHAPE = { center: [0, 5.6, 0], radii: [3.3, 3.2, 3.3] } as { center: [number, number, number]; radii: [number, number, number] };

function createDeciduousCanopyGeometry(): THREE.BufferGeometry {
  return buildCrown([
    { center: [0, 5.75, 0], radii: [2.4, 2.1, 2.4], cards: 11, size: [1.8, 2.35] },
    { center: [0.25, 7.3, -0.2], radii: [1.55, 1.2, 1.55], cards: 5, size: [1.4, 1.85] },
    { center: [-1.5, 4.95, 0.4], radii: [1.5, 1.2, 1.5], cards: 5, size: [1.35, 1.8] },
    { center: [1.55, 5.3, 0.55], radii: [1.5, 1.25, 1.5], cards: 5, size: [1.35, 1.8] },
    { center: [0.25, 5.0, -1.6], radii: [1.5, 1.2, 1.4], cards: 5, size: [1.35, 1.8] },
    { center: [-0.7, 6.5, 1.1], radii: [1.35, 1.1, 1.35], cards: 4, size: [1.3, 1.75] },
    { center: [0.4, 4.35, 1.25], radii: [1.25, 0.75, 1.25], cards: 3, size: [1.15, 1.5] },
  ], BROADLEAF_SHAPE, 7331);
}

/** Far and forest-interior crown: the same boughs from about a third of the cards. */
function createDeciduousLiteCanopyGeometry(): THREE.BufferGeometry {
  return buildCrown([
    { center: [0, 5.75, 0], radii: [2.4, 2.1, 2.4], cards: 5, size: [2.5, 3.1] },
    { center: [0.25, 7.3, -0.2], radii: [1.55, 1.2, 1.55], cards: 2, size: [2.0, 2.5] },
    { center: [-1.5, 4.95, 0.4], radii: [1.5, 1.2, 1.5], cards: 2, size: [2.0, 2.4] },
    { center: [1.55, 5.3, 0.55], radii: [1.5, 1.25, 1.5], cards: 2, size: [2.0, 2.4] },
    { center: [0.25, 5.0, -1.6], radii: [1.5, 1.2, 1.4], cards: 1, size: [2.2, 2.6] },
  ], BROADLEAF_SHAPE, 7331);
}

function createConiferLiteCanopyGeometry(): THREE.BufferGeometry {
  return buildConiferCrown([
    { y: 4.2, width: 4.6, height: 3.6, offsetX: -0.08, offsetZ: 0.06, phase: 0.08 },
    { y: 6.0, width: 3.6, height: 3.2, offsetX: 0.1, offsetZ: -0.05, phase: 0.42 },
    { y: 7.7, width: 2.2, height: 2.6, offsetX: -0.04, offsetZ: 0.02, phase: 0.28 },
  ]);
}

function createConiferCanopyGeometry(): THREE.BufferGeometry {
  return buildConiferCrown([
    { y: 3.75, width: 4.65, height: 2.55, offsetX: -0.08, offsetZ: 0.06, phase: 0.08 },
    { y: 4.75, width: 4.15, height: 2.45, offsetX: 0.1, offsetZ: -0.05, phase: 0.42 },
    { y: 5.75, width: 3.55, height: 2.25, offsetX: -0.06, offsetZ: -0.02, phase: 0.19 },
    { y: 6.68, width: 2.95, height: 2.05, offsetX: 0.08, offsetZ: 0.05, phase: 0.55 },
    { y: 7.52, width: 2.3, height: 1.85, offsetX: -0.04, offsetZ: 0.02, phase: 0.28 },
    { y: 8.25, width: 1.55, height: 1.55, offsetX: 0.04, offsetZ: -0.03, phase: 0.7 },
  ]);
}

// Geometries and materials are shared by every tree chunk.
const shrubGeo = buildCrown([
  { center: [0, 0.85, 0], radii: [1.3, 0.8, 1.3], cards: 9, size: [0.9, 1.3] },
  { center: [0.7, 0.6, 0.3], radii: [0.8, 0.6, 0.8], cards: 4, size: [0.8, 1.1] },
], { center: [0, 0.8, 0], radii: [1.6, 1.0, 1.6] }, 9127);
const trunkGeo = createBentTrunkGeometry();
const deciduousBranchGeo = createBranchGeometry();
const deciduousCanopyGeo = createDeciduousCanopyGeometry();
const coniferCanopyGeo = createConiferCanopyGeometry();
const deciduousLiteGeo = createDeciduousLiteCanopyGeometry();
const coniferLiteGeo = createConiferLiteCanopyGeometry();

const textureLoader = new THREE.TextureLoader();
const barkTexture = textureLoader.load('/assets/trees/bark-albedo.jpg');
barkTexture.colorSpace = THREE.SRGBColorSpace;
barkTexture.wrapS = THREE.RepeatWrapping;
barkTexture.wrapT = THREE.RepeatWrapping;
barkTexture.repeat.set(1.15, 2.6);
barkTexture.anisotropy = 4;

const deciduousFoliageTexture = textureLoader.load('/assets/trees/deciduous-foliage.webp');
deciduousFoliageTexture.colorSpace = THREE.SRGBColorSpace;
deciduousFoliageTexture.anisotropy = 4;

const coniferFoliageTexture = textureLoader.load('/assets/trees/conifer-foliage.webp');
coniferFoliageTexture.colorSpace = THREE.SRGBColorSpace;
coniferFoliageTexture.anisotropy = 4;

// Bark geometry has no vertex color attribute; enabling vertexColors on the
// trunk material would blacken it. Foliage cards carry crown occlusion as
// vertex colour, multiplied with the per-instance tint.
const trunkMat = new THREE.MeshStandardMaterial({
  color: '#ffffff',
  map: barkTexture,
  emissive: '#2a241d',
  emissiveIntensity: 0.18,
  roughness: 1,
  metalness: 0,
});
const deciduousLeafMat = new THREE.MeshStandardMaterial({
  color: '#ffffff',
  vertexColors: true,
  map: deciduousFoliageTexture,
  emissive: '#53654a',
  emissiveMap: deciduousFoliageTexture,
  emissiveIntensity: 0.14,
  roughness: 1,
  metalness: 0,
  alphaTest: 0.38,
  alphaToCoverage: false,
  side: THREE.DoubleSide,
});
const coniferLeafMat = new THREE.MeshStandardMaterial({
  color: '#ffffff',
  vertexColors: true,
  map: coniferFoliageTexture,
  emissive: '#435648',
  emissiveMap: coniferFoliageTexture,
  emissiveIntensity: 0.14,
  roughness: 1,
  metalness: 0,
  alphaTest: 0.36,
  alphaToCoverage: false,
  side: THREE.DoubleSide,
});

patchFoliageMaterial(deciduousLeafMat, false);
patchFoliageMaterial(coniferLeafMat, true);
const deciduousLeafDepthMat = foliageDepthMaterial(false);
const coniferLeafDepthMat = foliageDepthMaterial(true);

const _mat = new THREE.Matrix4();
const _crownMat = new THREE.Matrix4();
const _glbMat = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _yawQuat = new THREE.Quaternion();
const _tiltAxis = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();
const _color = new THREE.Color();
const _up = new THREE.Vector3(0, 1, 0);

function visualNoise(tree: TreeInstance, salt: number): number {
  const value = Math.sin(
    tree.position[0] * 12.9898
      + tree.position[2] * 78.233
      + salt * 37.719,
  ) * 43758.5453;
  return value - Math.floor(value);
}

/**
 * Crowns spread wider in woods and rows, where neighbours close the canopy.
 * Visual only: collision and sight use the tree's own scale.
 */
const CROWN_SPREAD = { wood: 1.3, line: 1.12, lone: 1 } as const;
const _crownSpread = new THREE.Matrix4();

function setCrownMatrix(tree: TreeInstance, trunkMatrix: THREE.Matrix4, mat: THREE.Matrix4) {
  const spread = CROWN_SPREAD[tree.habitat];
  // Scale about the tree's own base so the crown widens without rising.
  return mat.multiplyMatrices(trunkMatrix, _crownSpread.makeScale(spread, 1, spread));
}

function setGlbTreeMatrix(tree: TreeInstance, species: LoadedTreeSpecies, trunkMatrix: THREE.Matrix4, mat: THREE.Matrix4) {
  const spread = species.habitatSpread[tree.habitat];
  if (spread === 1) return mat.copy(trunkMatrix);
  // Apply the same horizontal spread to wood and foliage so leaves stay attached to branches.
  return mat.multiplyMatrices(trunkMatrix, _crownSpread.makeScale(spread, 1, spread));
}

function setTreeMatrix(tree: TreeInstance, mat: THREE.Matrix4) {
  if (tree.fallen && tree.fallProgress > 0) {
    const fallAngle = (Math.PI / 2) * Math.min(tree.fallProgress, 1);
    _euler.set(
      Math.cos(tree.fallDirection) * fallAngle,
      tree.rotation,
      Math.sin(tree.fallDirection) * fallAngle,
      'YXZ',
    );
  } else {
    const lean = (visualNoise(tree, 7) - 0.5) * 0.055;
    const leanDirection = visualNoise(tree, 8) * Math.PI * 2;
    _euler.set(Math.cos(leanDirection) * lean, tree.rotation, Math.sin(leanDirection) * lean, 'YXZ');
  }
  _quat.setFromEuler(_euler);

  _pos.set(tree.position[0], tree.position[1], tree.position[2]);
  const width = 0.87 + visualNoise(tree, 2) * 0.25;
  const depth = 0.88 + visualNoise(tree, 3) * 0.23;
  const height = 0.92 + visualNoise(tree, 4) * 0.18;
  _scale.set(tree.scale * width, tree.scale * height, tree.scale * depth);
  mat.compose(_pos, _quat, _scale);
}

function treeTrunkColor(tree: TreeInstance) {
  // Grey-brown bark, darker than the albedo scan, which reads pink in the grade.
  const trunkLightness = 0.5 + visualNoise(tree, 12) * 0.16;
  return _color.setRGB(trunkLightness * 0.93, trunkLightness * 0.96, trunkLightness * 0.95);
}

function treeLeafColor(tree: TreeInstance) {
  if (tree.type === 'deciduous') {
    const leafVariation = visualNoise(tree, 21);
    // Oak, elm and lime side by side: some crowns deep green, some paler and yellower.
    return _color.setHSL(0.27 - leafVariation * 0.075, 0.13 + visualNoise(tree, 22) * 0.1, 0.66 + leafVariation * 0.18);
  }
  const leafVariation = visualNoise(tree, 31);
  return _color.setHSL(0.35 + leafVariation * 0.018, 0.1 + leafVariation * 0.055, 0.72 + leafVariation * 0.09);
}

/** Subtle per-instance variation for GLB PBR bark textures without over-darkening them. */
function glbWoodColor(tree: TreeInstance) {
  const v = visualNoise(tree, 12);
  const lightness = 0.86 + v * 0.18;
  return _color.setRGB(lightness, lightness * 0.99, lightness * 0.97);
}

/** Gentle per-instance foliage variation preserving the exported species leaf palette. */
function glbFoliageColor(tree: TreeInstance) {
  const v = visualNoise(tree, 21);
  const warm = (visualNoise(tree, 41) - 0.5) * 0.08;
  const base = 0.88 + v * 0.18;
  return _color.setRGB(
    THREE.MathUtils.clamp(base + warm, 0.72, 1.12),
    THREE.MathUtils.clamp(base + warm * 0.4, 0.74, 1.12),
    THREE.MathUtils.clamp(base - warm * 0.8, 0.7, 1.08),
  );
}

/**
 * Trees are drawn in square chunks, so the renderer skips every chunk
 * outside the view and outside the sun's shadow box. Before this, every tree
 * on the map went into the shadow map each frame. Each chunk holds:
 * - detail: full crowns, branches and shadows, drawn while the chunk is near;
 * - lite: the same trees with a third of the crown cards, no branches and
 *   only the crowns casting shadows, drawn once the chunk is far;
 * - interior: trees deep inside a forest, always lite and never casting
 *   shadows. Nothing sees them up close: the forest edge hides them and
 *   tanks cannot drive in.
 */
interface TreeLayers {
  trunk: THREE.InstancedMesh | null;
  branches: THREE.InstancedMesh | null;
  deciduous: THREE.InstancedMesh | null;
  conifer: THREE.InstancedMesh | null;
}

interface SpeciesPartMesh {
  role: TreePartAsset['role'];
  mesh: THREE.InstancedMesh;
}

interface TreeChunk {
  min: THREE.Vector2;
  max: THREE.Vector2;
  detail: THREE.Group;
  lite: THREE.Group;
  interior: THREE.Group;
  detailLayers: TreeLayers;
  liteLayers: TreeLayers;
  interiorLayers: TreeLayers;
  /** Per-species GLB instanced parts drawn in `detail` (empty when using procedural trees). */
  detailSpecies: Map<string, SpeciesPartMesh[]>;
  /** Optional per-species GLB instanced parts drawn in `lite` (when `liteUrl` is configured). */
  liteSpecies: Map<string, SpeciesPartMesh[]>;
  useLite: boolean;
}

interface TreeSlot {
  chunk: number;
  detailSpeciesId: string | null;
  detailSpeciesIndex: number;
  detailTrunk: number;
  detailCrown: number;
  liteSpeciesId: string | null;
  liteSpeciesIndex: number;
  liteTrunk: number;
  liteCrown: number;
}

// Chunks whose nearest edge is further than this (m, normalised to the 60
// degree third-person FOV so zoomed sights keep detail) switch to lite crowns.
const LITE_ENTER_DISTANCE = 220;
const LITE_EXIT_DISTANCE = 190;
const TREE_REFERENCE_HALF_FOV_TAN = Math.tan(THREE.MathUtils.degToRad(30));

function makeLayer(geometry: THREE.BufferGeometry, material: THREE.Material, count: number,
  depth: THREE.Material | null, castShadow: boolean) {
  if (count === 0) return null;
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  if (depth) mesh.customDepthMaterial = depth;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

function layerMeshes(layers: TreeLayers) {
  return [layers.trunk, layers.branches, layers.deciduous, layers.conifer]
    .filter((mesh): mesh is THREE.InstancedMesh => mesh !== null);
}

function makeSpeciesLayers(
  parts: readonly TreePartAsset[],
  count: number,
  castWoodShadow: boolean,
): SpeciesPartMesh[] {
  if (count === 0) return [];
  const out: SpeciesPartMesh[] = [];
  for (const part of parts) {
    const castShadow = part.role === 'foliage' ? true : castWoodShadow;
    const mesh = makeLayer(part.geometry, part.material, count, part.depthMaterial, castShadow);
    if (mesh) out.push({ role: part.role, mesh });
  }
  return out;
}

interface ChunkCounts {
  detailProc: [number, number, number];
  liteProc: [number, number, number];
  interior: [number, number, number];
  detailSpecies: Map<string, number>;
  liteSpecies: Map<string, number>;
}

function buildTreeChunks(trees: TreeInstance[], catalog: TreeAssetCatalog) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const tree of trees) {
    minX = Math.min(minX, tree.position[0]); maxX = Math.max(maxX, tree.position[0]);
    minZ = Math.min(minZ, tree.position[2]); maxZ = Math.max(maxZ, tree.position[2]);
  }
  // About nine chunks across the map, at least 250 m: small enough to cull
  // and switch detail usefully, few enough to keep the draw calls down.
  const size = Math.max(250, Math.max(maxX - minX, maxZ - minZ) / 9);
  const columns = Math.max(1, Math.ceil((maxX - minX + 1) / size));
  const chunkOf = (tree: TreeInstance) => Math.floor((tree.position[2] - minZ) / size) * columns
    + Math.floor((tree.position[0] - minX) / size);

  const speciesById = new Map<string, LoadedTreeSpecies>();
  for (const s of catalog.deciduous) speciesById.set(s.id, s);
  for (const s of catalog.conifer) speciesById.set(s.id, s);

  // Count per chunk and bucket (procedural trunks/broadleaf/conifer + loaded GLB species)
  // first, then allocate exact-size InstancedMeshes.
  const counts = new Map<number, ChunkCounts>();
  const slots: TreeSlot[] = trees.map((tree) => {
    const key = chunkOf(tree);
    let entry = counts.get(key);
    if (!entry) {
      entry = {
        detailProc: [0, 0, 0],
        liteProc: [0, 0, 0],
        interior: [0, 0, 0],
        detailSpecies: new Map(),
        liteSpecies: new Map(),
      };
      counts.set(key, entry);
    }
    if (tree.interior) {
      const trunk = entry.interior[0]++;
      const crown = tree.type === 'deciduous' ? entry.interior[1]++ : entry.interior[2]++;
      return {
        chunk: key,
        detailSpeciesId: null, detailSpeciesIndex: -1, detailTrunk: -1, detailCrown: -1,
        liteSpeciesId: null, liteSpeciesIndex: -1, liteTrunk: trunk, liteCrown: crown,
      };
    }

    const species = pickTreeSpecies(tree, catalog, visualNoise(tree, 53));
    let detailSpeciesId: string | null = null;
    let detailSpeciesIndex = -1;
    let detailTrunk = -1;
    let detailCrown = -1;
    if (species) {
      detailSpeciesId = species.id;
      detailSpeciesIndex = entry.detailSpecies.get(species.id) ?? 0;
      entry.detailSpecies.set(species.id, detailSpeciesIndex + 1);
    } else {
      detailTrunk = entry.detailProc[0]++;
      detailCrown = tree.type === 'deciduous' ? entry.detailProc[1]++ : entry.detailProc[2]++;
    }

    let liteSpeciesId: string | null = null;
    let liteSpeciesIndex = -1;
    let liteTrunk = -1;
    let liteCrown = -1;
    if (species?.lite) {
      liteSpeciesId = species.id;
      liteSpeciesIndex = entry.liteSpecies.get(species.id) ?? 0;
      entry.liteSpecies.set(species.id, liteSpeciesIndex + 1);
    } else {
      liteTrunk = entry.liteProc[0]++;
      liteCrown = tree.type === 'deciduous' ? entry.liteProc[1]++ : entry.liteProc[2]++;
    }

    return {
      chunk: key,
      detailSpeciesId, detailSpeciesIndex, detailTrunk, detailCrown,
      liteSpeciesId, liteSpeciesIndex, liteTrunk, liteCrown,
    };
  });

  const chunkByKey = new Map<number, TreeChunk>();
  const group = (layers: TreeLayers, speciesMap?: Map<string, SpeciesPartMesh[]>) => {
    const g = new THREE.Group();
    layerMeshes(layers).forEach((mesh) => g.add(mesh));
    if (speciesMap) {
      for (const parts of speciesMap.values()) {
        for (const part of parts) g.add(part.mesh);
      }
    }
    return g;
  };

  for (const [key, entry] of counts) {
    const cx = key % columns, cz = Math.floor(key / columns);
    const detailLayers: TreeLayers = {
      trunk: makeLayer(trunkGeo, trunkMat, entry.detailProc[0], null, true),
      branches: makeLayer(deciduousBranchGeo, trunkMat, entry.detailProc[1], null, true),
      deciduous: makeLayer(deciduousCanopyGeo, deciduousLeafMat, entry.detailProc[1], deciduousLeafDepthMat, true),
      conifer: makeLayer(coniferCanopyGeo, coniferLeafMat, entry.detailProc[2], coniferLeafDepthMat, true),
    };
    const liteLayers: TreeLayers = {
      trunk: makeLayer(trunkGeo, trunkMat, entry.liteProc[0], null, false),
      branches: null,
      // Far crowns still shade the ground: only the far sun cascade, redrawn
      // every fourth frame, ever reaches them.
      deciduous: makeLayer(deciduousLiteGeo, deciduousLeafMat, entry.liteProc[1], deciduousLeafDepthMat, true),
      conifer: makeLayer(coniferLiteGeo, coniferLeafMat, entry.liteProc[2], coniferLeafDepthMat, true),
    };
    const interiorLayers: TreeLayers = {
      trunk: makeLayer(trunkGeo, trunkMat, entry.interior[0], null, false),
      branches: null,
      deciduous: makeLayer(deciduousLiteGeo, deciduousLeafMat, entry.interior[1], null, false),
      conifer: makeLayer(coniferLiteGeo, coniferLeafMat, entry.interior[2], null, false),
    };

    const detailSpecies = new Map<string, SpeciesPartMesh[]>();
    for (const [speciesId, count] of entry.detailSpecies) {
      const species = speciesById.get(speciesId);
      if (species) detailSpecies.set(speciesId, makeSpeciesLayers(species.detail, count, true));
    }
    const liteSpecies = new Map<string, SpeciesPartMesh[]>();
    for (const [speciesId, count] of entry.liteSpecies) {
      const species = speciesById.get(speciesId);
      if (species?.lite) liteSpecies.set(speciesId, makeSpeciesLayers(species.lite, count, false));
    }

    const chunk: TreeChunk = {
      min: new THREE.Vector2(minX + cx * size, minZ + cz * size),
      max: new THREE.Vector2(minX + (cx + 1) * size, minZ + (cz + 1) * size),
      detail: group(detailLayers, detailSpecies),
      lite: group(liteLayers, liteSpecies),
      interior: group(interiorLayers),
      detailLayers, liteLayers, interiorLayers,
      detailSpecies, liteSpecies,
      useLite: false,
    };
    chunk.lite.visible = false;
    chunkByKey.set(key, chunk);
  }

  // Colours never change; matrices are written by writeTree.
  trees.forEach((tree, index) => {
    const slot = slots[index];
    const chunk = chunkByKey.get(slot.chunk)!;
    if (tree.interior) {
      chunk.interiorLayers.trunk?.setColorAt(slot.liteTrunk, treeTrunkColor(tree));
      (tree.type === 'deciduous' ? chunk.interiorLayers.deciduous : chunk.interiorLayers.conifer)?.setColorAt(slot.liteCrown, treeLeafColor(tree));
      return;
    }

    if (slot.detailSpeciesId) {
      const parts = chunk.detailSpecies.get(slot.detailSpeciesId);
      if (parts) {
        for (const part of parts) {
          part.mesh.setColorAt(slot.detailSpeciesIndex, part.role === 'wood' ? glbWoodColor(tree) : glbFoliageColor(tree));
        }
      }
    } else {
      chunk.detailLayers.trunk?.setColorAt(slot.detailTrunk, treeTrunkColor(tree));
      if (tree.type === 'deciduous') chunk.detailLayers.branches?.setColorAt(slot.detailCrown, _color);
      (tree.type === 'deciduous' ? chunk.detailLayers.deciduous : chunk.detailLayers.conifer)?.setColorAt(slot.detailCrown, treeLeafColor(tree));
    }

    if (slot.liteSpeciesId) {
      const parts = chunk.liteSpecies.get(slot.liteSpeciesId);
      if (parts) {
        for (const part of parts) {
          part.mesh.setColorAt(slot.liteSpeciesIndex, part.role === 'wood' ? glbWoodColor(tree) : glbFoliageColor(tree));
        }
      }
    } else {
      chunk.liteLayers.trunk?.setColorAt(slot.liteTrunk, treeTrunkColor(tree));
      (tree.type === 'deciduous' ? chunk.liteLayers.deciduous : chunk.liteLayers.conifer)?.setColorAt(slot.liteCrown, treeLeafColor(tree));
    }
  });
  const chunks = [...chunkByKey.values()];
  // The root is built here, with the chunks: adding them to a group made
  // anywhere else would move them out of any earlier root.
  const root = new THREE.Group();
  for (const chunk of chunks) root.add(chunk.detail, chunk.lite, chunk.interior);
  return { chunks, chunkByKey, slots, speciesById, root };
}

/** Write one tree's matrices into its chunk, collecting the meshes touched. */
function writeTree(
  tree: TreeInstance,
  slot: TreeSlot,
  chunk: TreeChunk,
  speciesById: Map<string, LoadedTreeSpecies>,
  touched: Set<THREE.InstancedMesh>,
) {
  setTreeMatrix(tree, _mat);
  if (tree.interior) {
    setCrownMatrix(tree, _mat, _crownMat);
    const crown = tree.type === 'deciduous' ? chunk.interiorLayers.deciduous : chunk.interiorLayers.conifer;
    chunk.interiorLayers.trunk?.setMatrixAt(slot.liteTrunk, _mat);
    crown?.setMatrixAt(slot.liteCrown, _crownMat);
    if (chunk.interiorLayers.trunk) touched.add(chunk.interiorLayers.trunk);
    if (crown) touched.add(crown);
    return;
  }

  let crownReady = false;
  const ensureCrownMat = () => {
    if (!crownReady) {
      setCrownMatrix(tree, _mat, _crownMat);
      crownReady = true;
    }
    return _crownMat;
  };

  if (slot.detailSpeciesId) {
    const species = speciesById.get(slot.detailSpeciesId);
    const parts = chunk.detailSpecies.get(slot.detailSpeciesId);
    if (species && parts) {
      setGlbTreeMatrix(tree, species, _mat, _glbMat);
      for (const part of parts) {
        part.mesh.setMatrixAt(slot.detailSpeciesIndex, _glbMat);
        touched.add(part.mesh);
      }
    }
  } else {
    const crown = tree.type === 'deciduous' ? chunk.detailLayers.deciduous : chunk.detailLayers.conifer;
    const branches = tree.type === 'deciduous' ? chunk.detailLayers.branches : null;
    chunk.detailLayers.trunk?.setMatrixAt(slot.detailTrunk, _mat);
    branches?.setMatrixAt(slot.detailCrown, _mat);
    crown?.setMatrixAt(slot.detailCrown, ensureCrownMat());
    for (const mesh of [chunk.detailLayers.trunk, branches, crown]) if (mesh) touched.add(mesh);
  }

  if (slot.liteSpeciesId) {
    const species = speciesById.get(slot.liteSpeciesId);
    const parts = chunk.liteSpecies.get(slot.liteSpeciesId);
    if (species && parts) {
      setGlbTreeMatrix(tree, species, _mat, _glbMat);
      for (const part of parts) {
        part.mesh.setMatrixAt(slot.liteSpeciesIndex, _glbMat);
        touched.add(part.mesh);
      }
    }
  } else {
    const crown = tree.type === 'deciduous' ? chunk.liteLayers.deciduous : chunk.liteLayers.conifer;
    chunk.liteLayers.trunk?.setMatrixAt(slot.liteTrunk, _mat);
    crown?.setMatrixAt(slot.liteCrown, ensureCrownMat());
    if (chunk.liteLayers.trunk) touched.add(chunk.liteLayers.trunk);
    if (crown) touched.add(crown);
  }
}

export function Trees() {
  const trees = useGameStore((state) => state.trees);
  const [catalog, setCatalog] = useState<TreeAssetCatalog>(getLoadedTreeCatalog);
  useEffect(() => {
    let alive = true;
    void loadTreeAssetCatalog().then((loaded) => {
      if (!alive) return;
      if (loaded.deciduous.length > 0 || loaded.conifer.length > 0) setCatalog(loaded);
    });
    return () => { alive = false; };
  }, []);

  // Knockdowns replace the tree array without moving trees: key on the layout.
  const layout = treeLayoutSignature(trees);
  const built = useMemo(() => buildTreeChunks(useGameStore.getState().trees, catalog), [layout, catalog]);
  useEffect(() => () => {
    for (const chunk of built.chunks) {
      for (const layers of [chunk.detailLayers, chunk.liteLayers, chunk.interiorLayers]) {
        layerMeshes(layers).forEach((mesh) => mesh.dispose());
      }
      for (const speciesMap of [chunk.detailSpecies, chunk.liteSpecies]) {
        for (const parts of speciesMap.values()) {
          for (const part of parts) part.mesh.dispose();
        }
      }
    }
  }, [built]);

  // Trees only move when one is knocked over, which replaces that tree's
  // object in a new store array: rewrite just the trees that changed.
  const uploadedTrees = useRef<TreeInstance[] | null>(null);
  const uploadedBuild = useRef<typeof built | null>(null);
  const cameraPosition = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera }) => {
    const currentTrees = useGameStore.getState().trees;
    if (currentTrees.length === built.slots.length
      && (currentTrees !== uploadedTrees.current || uploadedBuild.current !== built)) {
      const fresh = uploadedBuild.current !== built;
      const previous = uploadedTrees.current;
      const touched = new Set<THREE.InstancedMesh>();
      for (let index = 0; index < currentTrees.length; index++) {
        const tree = currentTrees[index];
        if (!fresh && previous && previous[index] === tree) continue;
        const slot = built.slots[index];
        writeTree(tree, slot, built.chunkByKey.get(slot.chunk)!, built.speciesById, touched);
      }
      for (const mesh of touched) {
        mesh.instanceMatrix.needsUpdate = true;
        if (fresh && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        // Frustum culling uses the instance bounds; refresh them with the matrices.
        mesh.computeBoundingSphere();
      }
      uploadedTrees.current = currentTrees;
      uploadedBuild.current = built;
    }

    // Detail by distance from the camera to the nearest point of each chunk.
    camera.getWorldPosition(cameraPosition);
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 60;
    const zoom = Math.tan(THREE.MathUtils.degToRad(fov) / 2) / TREE_REFERENCE_HALF_FOV_TAN;
    for (const chunk of built.chunks) {
      const dx = Math.max(chunk.min.x - cameraPosition.x, 0, cameraPosition.x - chunk.max.x);
      const dz = Math.max(chunk.min.y - cameraPosition.z, 0, cameraPosition.z - chunk.max.y);
      const distance = Math.hypot(dx, dz, Math.max(0, cameraPosition.y - 40)) * zoom;
      const useLite = chunk.useLite ? distance > LITE_EXIT_DISTANCE : distance > LITE_ENTER_DISTANCE;
      if (useLite === chunk.useLite) continue;
      chunk.useLite = useLite;
      chunk.detail.visible = !useLite;
      chunk.lite.visible = useLite;
    }
  });

  useFrame((_, delta) => {
    const state = useGameStore.getState();
    for (let index = 0; index < state.trees.length; index++) {
      const tree = state.trees[index];
      if (tree.fallen && tree.fallProgress < 1) {
        state.updateTree(index, { fallProgress: Math.min(tree.fallProgress + delta * 2, 1) });
      }
    }
  });

  if (trees.length === 0) return null;
  return <primitive object={built.root} />;
}

/** Lowest foliage on the spruce crown, in model units; saplings sink to it. */
const CONIFER_CROWN_BASE = 2.4;

function writeUnderstoryPlant(
  mesh: THREE.InstancedMesh,
  index: number,
  plant: UnderstoryPlant,
  isSapling: boolean,
  progress: number,
  dir: number,
) {
  const sink = isSapling ? CONIFER_CROWN_BASE : 0.05;
  const baseY = getTerrainMeshHeight(plant.x, plant.z);
  const baseScaleY = plant.scale * (0.85 + plant.shade * 0.3);
  const t = progress > 0 ? 1 - (1 - progress) * (1 - progress) : 0;

  _yawQuat.setFromAxisAngle(_up, plant.rotation);
  if (t > 0) {
    _tiltAxis.set(Math.cos(dir), 0, -Math.sin(dir));
    _quat.setFromAxisAngle(_tiltAxis, t * (isSapling ? 1.25 : 1.05)).multiply(_yawQuat);
  } else {
    _quat.copy(_yawQuat);
  }

  const spreadXZ = 1 + 0.14 * t;
  const squashY = 1 - 0.68 * t;
  const extraSink = (isSapling ? 0.35 : 0.14) * t;
  _pos.set(plant.x, baseY - sink * plant.scale * squashY - extraSink, plant.z);
  _scale.set(plant.scale * spreadXZ, baseScaleY * squashY, plant.scale * spreadXZ);
  mesh.setMatrixAt(index, _mat.compose(_pos, _quat, _scale));

  if (isSapling) {
    _color.setHSL(0.33 + plant.shade * 0.03, 0.12, 0.7 + plant.shade * 0.08);
  } else {
    _color.setHSL(0.19 + plant.shade * 0.06, 0.14 + plant.shade * 0.06, 0.62 + plant.shade * 0.12);
  }
  if (t > 0) {
    _color.r *= 1 - 0.2 * t;
    _color.g *= 1 - 0.25 * t;
    _color.b *= 1 - 0.28 * t;
  }
  mesh.setColorAt(index, _color);
}

/** Scrub and young spruce under the woods and along the rows. Tanks flatten them as they drive through. */
export function Understory() {
  const trees = useGameStore((state) => state.trees);
  const roadNetwork = useGameStore((state) => state.roadNetwork);
  const buildings = useGameStore((state) => state.buildings);
  const farmlands = useGameStore((state) => state.farmlands);
  // Knockdowns replace the tree array without moving trees: key on the layout.
  const layout = treeLayoutSignature(trees);
  const built = useMemo(() => {
    const plan = planUnderstory(useGameStore.getState().trees, roadNetwork, buildings, farmlands, useGameStore.getState().yards);
    const shrubs = new THREE.InstancedMesh(shrubGeo, deciduousLeafMat, Math.max(1, plan.shrubs.length));
    const saplings = new THREE.InstancedMesh(coniferCanopyGeo, coniferLeafMat, Math.max(1, plan.saplings.length));
    shrubs.customDepthMaterial = deciduousLeafDepthMat;
    saplings.customDepthMaterial = coniferLeafDepthMat;
    const populate = (mesh: THREE.InstancedMesh, plants: UnderstoryPlant[], isSapling: boolean) => {
      plants.forEach((plant, index) => writeUnderstoryPlant(mesh, index, plant, isSapling, 0, 0));
      mesh.count = plants.length;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
    };
    populate(shrubs, plan.shrubs, false);
    populate(saplings, plan.saplings, true);
    return { plan, shrubs, saplings };
  }, [layout, roadNetwork, buildings, farmlands]);

  const seenResetVersion = useRef(0);
  useEffect(() => {
    const state = setActiveUnderstory(built.plan);
    seenResetVersion.current = state?.resetVersion ?? 0;
    return () => {
      if (getActiveUnderstory()?.plan === built.plan) setActiveUnderstory(null);
      built.shrubs.dispose();
      built.saplings.dispose();
    };
  }, [built]);

  useFrame((_, delta) => {
    const state = getActiveUnderstory();
    if (!state || state.plan !== built.plan) return;

    if (state.resetVersion !== seenResetVersion.current) {
      seenResetVersion.current = state.resetVersion;
      built.plan.shrubs.forEach((plant, index) => writeUnderstoryPlant(built.shrubs, index, plant, false, 0, 0));
      built.plan.saplings.forEach((plant, index) => writeUnderstoryPlant(built.saplings, index, plant, true, 0, 0));
      built.shrubs.instanceMatrix.needsUpdate = true;
      if (built.shrubs.instanceColor) built.shrubs.instanceColor.needsUpdate = true;
      built.saplings.instanceMatrix.needsUpdate = true;
      if (built.saplings.instanceColor) built.saplings.instanceColor.needsUpdate = true;
      return;
    }

    if (state.animating.size === 0) return;
    let touchedShrubs = false;
    let touchedSaplings = false;
    const step = Math.min(delta, 0.05) * 3.2;

    for (const packed of [...state.animating]) {
      const isSapling = (packed & 1) === 1;
      const index = packed >> 1;
      const progArr = isSapling ? state.saplingProgress : state.shrubProgress;
      const dirArr = isSapling ? state.saplingDir : state.shrubDir;
      const next = Math.min(1, progArr[index] + step);
      progArr[index] = next;
      if (isSapling) {
        writeUnderstoryPlant(built.saplings, index, built.plan.saplings[index], true, next, dirArr[index]);
        touchedSaplings = true;
      } else {
        writeUnderstoryPlant(built.shrubs, index, built.plan.shrubs[index], false, next, dirArr[index]);
        touchedShrubs = true;
      }
      if (next >= 1) state.animating.delete(packed);
    }

    if (touchedShrubs) {
      built.shrubs.instanceMatrix.needsUpdate = true;
      if (built.shrubs.instanceColor) built.shrubs.instanceColor.needsUpdate = true;
    }
    if (touchedSaplings) {
      built.saplings.instanceMatrix.needsUpdate = true;
      if (built.saplings.instanceColor) built.saplings.instanceColor.needsUpdate = true;
    }
  });

  return (
    <>
      <primitive object={built.shrubs} />
      <primitive object={built.saplings} />
    </>
  );
}
