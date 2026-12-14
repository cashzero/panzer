# Offline Tree GLB Pipeline (TreeGen Studio / ProcThreeTree)

Open Panzer Front supports offline-exported `.glb` tree species in
`public/assets/trees/` while preserving the battlefield's instanced chunk
rendering, knockdown physics, zoomed gunner-sight LOD, three-cascade sun
shadows, drifting cloud shadows, and unified wind direction.

## How it works

- `public/assets/trees/manifest.json` lists available species slots.
- `src/rendering/treeModels.ts` loads every entry with `"enabled": true` once
  via `GLTFLoader`, anchors the trunk base at `(0, -sink, 0)`, normalizes the
  tree to `targetHeight` metres, merges sub-meshes into `wood` and `foliage`
  parts, and patches both color and shadow-depth shaders with:
  - `foliageWind` trunk sway (shared between wood and foliage so leaves stay
    attached to branches) plus leaf flutter;
  - `FOLIAGE_CANOPY` soft shadow diffusion and backlit sun translucency reading
    `sunCascadeShadow` from `src/rendering/sunCascades.ts`.
- `src/TreeRenderer.tsx` deterministically assigns each standing outer tree a
  species by `type` (`deciduous` | `conifer`), `habitat` (`wood` | `line` |
  `lone`), and `weight`:
  - **Near (`detail`) chunks**: drawn with the species' GLB `InstancedMesh`es
    (typically 2 draw calls per active species per visible chunk: wood +
    foliage).
  - **Far (`lite`) chunks**: keep the lightweight billboard-card LOD
    (`deciduousLiteGeo` / `coniferLiteGeo`, 22–30 tris) unless `liteUrl` is
    explicitly set for that species.
  - **Forest `interior` chunks**: always use lightweight non-shadowing cards.
  - **Fallback**: any `type` with no enabled or successfully loaded GLB falls
    back seamlessly to the procedural geometries without blocking startup.

## Exporting from TreeGen Studio (`SamG-Coder/ProcThreeTree`)

Open TreeGen Studio (`https://samg-coder.github.io/ProcThreeTree/`) and export
European WW2 theater species as `.glb`:

Recommended species set:
- **Broadleaf (`deciduous`)**: `oak.glb`, `beech.glb`, `birch.glb`
- **Conifer (`conifer`)**: `spruce.glb`, `scots_pine.glb`

### Geometry & material guidelines

| Parameter | Recommended target | Why |
|---|---|---|
| Triangles per near GLB | **800 – 1,800 tris** (hard cap ~2,500) | Maps hold 700+ trees/km² and cast into 3 × 2048² sun shadow cascades |
| Optional `liteUrl` GLB | **150 – 350 tris** (or leave `null`) | Default `null` keeps the 22–30 tri billboard lite LOD for distant chunks |
| Bark / leaf texture size | **512×512** (max 1024×1024) | Keeps VRAM and load time low across 4–5 species |
| Material count per GLB | **2** (1 opaque wood, 1 alpha-cutout foliage) | Fewer materials = fewer `InstancedMesh` draw calls per chunk |
| Alpha mode on leaves | Alpha cutout (`MASK`), clean silhouette | Loader sets `transparent: false` and `alphaTest` (default `0.42`) |
| Mesh / material naming | Include `bark`/`trunk`/`wood` and `leaf`/`foliage`/`needle` | Ensures unambiguous wood vs. foliage classification |
| Orientation & scale | Y-up; any real-world scale is fine | Loader auto-grounds the trunk base and scales to `targetHeight` |

### Enabling a new GLB

1. Copy the exported file into `public/assets/trees/` (for example
   `public/assets/trees/oak.glb`).
2. In `public/assets/trees/manifest.json`, set `"enabled": true` on the
   matching entry (or add a new entry).
3. Start the dev server (`npm run dev`), enter a battle, and verify:
   - Visuals up close, in zoomed gunner sight (`V`), and against the sun
     (backlit leaves should not turn black).
   - Tank collision / knockdown animation (`fallen` trees tip cleanly around
     their trunk base).
   - Frame timing in the browser console via `await __panzerBench(60)`.

### Tuning colors for the battlefield grade

`colorGrade.ts` applies wartime desaturation (`saturation: 0.74`) and warm
highlights. If an exported species looks overly bright or saturated compared to
the terrain and distant billboard LOD, adjust `woodTint` and `foliageTint` in
`manifest.json` rather than re-exporting textures.
