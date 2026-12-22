# Battlefield rendering

The battlefield retains the existing WebGL / React Three Fiber renderer and game
geometry. This is a lighting and material upgrade, not a claim of AAA asset quality.

## Pipeline

- `src/rendering/BattlefieldLighting.tsx`: one sun direction for sky, direct light
  and a PMREM environment baked once per mount, on the first frame drawn
  (`bakedEnvironment.ts`; see "Loading" below).
- `sunCascades.ts`: sun shadows in three cascades of 2048 px, each fitted round a
  depth slice of the view (to 26, 115 and 560 m at the 60 degree FOV; a zoomed
  sight stretches the slices up to three times) and snapped in light space. Texels
  run from about 3 cm under the player's tank to about 70 cm at the far treelines.
  Three.js gives each light one shadow map, so every cascade is a colourless
  `DirectionalLight` that casts a shadow, and the sun is a light that casts none.
  The patched `lights_fragment_begin` chunk gathers the cascades into one term (the
  finest cascade containing the fragment, cross-faded into the next at its edge),
  applies it to directional lights without a shadow of their own, and skips the
  colourless lights. No material needs setting up, and scenes without cascade
  lights (studio previews, editor) light as before. The far cascades are redrawn
  every second and fourth frame, or at once when the view swings away from where
  they were fitted. Far tree crowns (the lite LOD) cast shadows; only the far
  cascade reaches them. The patch compares the chunk without blank lines, because
  the built Three.js module drops them; if an upgrade changes the chunk, it warns
  and leaves the stock lighting.
- `cloudField.ts`: one field of fair-weather cumulus (two octaves of value noise
  over world XZ, drifting at 7 m/s with the wind the grass and foliage use). The
  light chunk reads it as cloud shadow on the ground, taking up to 58% of the direct
  sun. The sky reads the same field for the clouds themselves, looking up the
  ground point each piece of cloud shades (deck at 1150 m), so a shadow crossing a
  field has its cloud between that field and the sun. The chunk has no uniform of
  its own: the drift distance travels in the first cascade's unused `shadow.radius`,
  and 0 switches cloud shadows off (map mode).
- Sky clouds: the Sky addon's flat cloud layer is off. The patched sky shader marches
  a 760 m deep layer whose cover comes from the shared field, with a level base and
  heads that rise only where the field is dense. Rounded cells (inverted Worley noise,
  the green channel of `createCloudNoise`) carve the heads. The ray strides through
  clear air and takes short steps, scaled with distance, near cloud. Up to three
  samples toward the sun darken the base and far sides.
- `skyAccumulator.ts`: the march is too dear to run for every pixel (3.7 ms at
  1600x900 on a GTX 1650), so each frame marches one pixel in every 2 x 2 block of a
  sky image at 0.7 of native resolution and takes the rest from the previous image,
  looked up by view direction. Only rotation and zoom matter at that distance, so
  nothing ghosts. Each frame staggers the ray starts differently, and blending
  averages the stagger away. Leaving map mode or resizing discards the old image.
- The lowest few degrees of sky fade into `aerialTint`, the same colour the distance
  haze takes in that direction, so the land meets the sky without an edge.
- `BattlefieldPostProcessing.tsx`: N8AO Medium at half resolution, high-threshold
  bloom, OutputPass (ACES and sRGB exactly once), SMAA, then the finishing pass. The
  HTML HUD stays sharp.
- `colorGrade.ts`: the finishing pass, display-referred and last so anti-aliasing
  does not smooth it: contrast-adaptive sharpening (four taps, clamped to the
  neighbourhood's range, so no halos), saturation 0.74, mild contrast, olive-tinted
  lift, warm gain, a light vignette and faint film grain (strongest in the
  mid-tones, still under reduced motion). Values live in `BATTLEFIELD_GRADE`. Map
  mode keeps the grade and drops the sharpening and grain.
- Look: sun about 35 degrees up, hazy Preetham sky (turbidity 10, Rayleigh 2.2)
  and warm haze. Exposure is 1.36 (`BATTLEFIELD_EXPOSURE`); the sky and the haze
  colour are scaled back by 1.15 / 1.36, so the land came up about a quarter of a
  stop against a sky that kept its place. The hemisphere light is 1.0 with a
  faintly cool sky colour and a warm ground bounce: at 0.7 with a dark ground
  colour, everything turned from the sun fell to black. Grey armour still reads
  neutral. The ground shader desaturates grass toward straw and olive and takes
  the red out of gravel roads.
  The sky shader is patched: the sun disc is 1500 instead of 19000 (about 60
  rather than 760 in HDR), and sky luminance away from the disc is compressed
  above 6 so it stays under the bloom threshold of 12. Uncompressed, the Mie glow
  bloomed into a white veil over everything seen toward the sun, and at gunner
  zoom it covered the whole view. `mieDirectionalG` is 0.74. Grass back-scatter
  is cubed and scaled to 0.4, so a field against the sun glows at its tips
  instead of turning white.
- `GroundMaterial.tsx`: separate grass, dry soil and gravel albedo/normal layers,
  world-space stochastic hex tiling and aerial vegetation macro modulation.
  `terrainSplat.ts` rasterizes signed road-edge distance into a 2048 RG texture;
  bilinear distance filtering avoids diagonal boundaries tied to the 5m terrain mesh.
  Soil coverage follows rotated farmland and building yards. Ground and grass use
  roughness 1 and zero specular intensity. Normal detail fades from 45 to 180m.
  Explicit texture gradients are calculated before divergent material branches.
  A half-resolution RGBA crop map carries ploughed, stubble and hay weights and the
  row angle / pi; the angle reaches past each plot's weight falloff, so filtering
  never blends a direction into visible rows. Periodic patterns (furrows, stubble
  rows, animal tracks) fade out through `patternFade` before they alias.
- `meadowNoise.ts`: pasture noise baked into a 256 px half-float RG texture (two
  smooth value-noise channels, 32 features across) shared by the ground and grass
  shaders. Hashing the same noise per pixel cost 6-12 FPS while driving on a
  GTX 1050 Ti; the texture version benchmarks the same as the shader before it.
- `surfaceWeathering.ts`: UV-independent color, roughness and fine cast-metal
  relief on armor; vertically stretched weathering on building surfaces.
- Grass (`GrassField.tsx`): blade construction, rounded normals, view-space
  thickening, noise wind and back-scatter are ported from SimonDev's Quick_Grass
  (MIT; `vendor/quickGrass.glsl`, `vendor/quick-grass.LICENSE`). Two layers of
  camera-snapped patches (4 m near with 4-segment blades to 20 m; 8 m far with
  1-segment blades to 95 m) are frustum-culled on the CPU and drawn as one
  instanced draw each, the instance being a patch origin; every blade is placed in
  the vertex shader. Heights come from `getTerrainHeightTexture()`, the rendered
  terrain's vertex heights rebuilt with PlaneGeometry's diagonal split, so blades
  sit exactly on the mesh. Colour and masks read `groundShaderInputs`, the same
  textures the ground shader uses, and `pastureTone` from `meadowNoise.ts`.
  Geometry carries a zero `normal` attribute only because Three.js forces flat
  shading (no `vNormal`) on standard materials without one. At 4K on a GTX
  1050 Ti the grass costs about 1 ms per frame; at 1440p and below the frame stays
  at the display cap. Grass is visual only and does not affect collision or sight.

N8AO 2.0.1 inherits a no-op disposal method. The integration explicitly frees its
owned targets, textures and materials on unmount. Its version is pinned because
this cleanup depends on the installed implementation. Three.js is deduplicated by
Vite so the renderer and its addons share the same runtime.

## Sources and licenses

- N8AO 2.0.1, ISC: https://github.com/N8python/n8ao
- postprocessing 6.39.4, Zlib (N8AO peer): https://github.com/pmndrs/postprocessing
- Three.js addons, MIT: https://github.com/mrdoob/three.js
- three-hex-tiling 0.1.5, MIT: https://github.com/Ameobea/three-hex-tiling
  Shader vendored locally to avoid globally patching Three material prototypes.
  Adaptations: hardware sRGB decoding and explicit derivatives for Three r183.
- ambientCG Grass004 and Poly Haven dry mud, gravel and aerial grass, CC0.
  Asset sources, authors and redistribution notice: `public/assets/terrain/README.md`.
  Seven maps are served locally; no remote service is needed during gameplay.

## Loading

The first draw that uses an unfinished shader program freezes the page until the
driver has linked it, and so does any other question to a driver with programs
queued (a new WebGL context, a large upload). The battle needs about 70 programs,
so everything submits them early and then polls:

- `programLinks.ts` submits the colour, shadow and post-processing programs of a
  subtree (`linkPrograms`, `linkPass`), reports when they are usable
  (`onProgramsLinked`) and keeps each one for the life of its WebGL context, so a
  new map reuses the programs of the last. `<Linked>` does this for its children.
- While the player is planning, `Battlefield` (`GameScene.tsx`) mounts the hidden
  battle one part per idle frame: land, effects, one parked tank of each look
  (`TankRehearsal.tsx`), then the details. It ends with a few hidden frames
  (`rehearseDraws`) that upload buffers and exercise every pass. Deploying earlier
  mounts the rest at once, and the details follow after the battle has drawn.
- Tanks of the same type and paint share their merged geometry (`MergedSlot.tsx`).
  `lookKey` must name everything the parts depend on.
- New scenery or effects belong inside a `<Linked>`, or their programs link during
  play. `createEnvironment` relies on private `PMREMGenerator` steps; if a Three.js
  upgrade renames them it bakes in one blocking go.

Timings: `docs/perf/README.md`.

## Validation and limits

Run `node --import tsx --test src/rendering/terrainSplat.test.ts`, `npm run lint` and `npm run build` (game and tank editor). In a browser, deploy
seed 19440606, inspect third-person and gunner views, switch map mode repeatedly,
resize the viewport, and check the console for shader and resource errors.

In development only, the battlefield canvas exposes `data-render-fps` and
`data-render-textures` every two seconds for local diagnostics. FPS is a short
sample from this browser and scene, not a GPU benchmark or a guaranteed frame rate.

The pipeline is capped at the existing 1.5 device pixel ratio. No cross-device
performance guarantee is made. Production builds retain a large-chunk warning.
The remaining asset-quality work is authored high-detail vehicles/buildings
and denser world dressing. Shadows end at the far cascade (560 m, further when
zoomed), where they fade out.

## Draw-call budget

- `src/tanks/core/MergedSlot.tsx`: in the battlefield (`merged` prop from
  `Tank.tsx`), each tank slot renders its authored part tree into a detached
  group, then draws one mesh per material class. Paint variation moves into
  vertex colours. Classes share one material across all tanks. Rebuilds
  happen only when colour, destroyed or track-damage state changes.
- `src/tanks/core/runningGear.ts` fits one loop of instanced shoes per side
  to the model's extruded belt. Each wheel axle has one bone in the merged
  batches, with fixed parts bound to the root. The far model skips the shoes
  and skinning. Both come back at the current signed travel distance.
  Static previews use the original tread nodes.
- Far LOD: parts with a bounding radius under 0.12 m are dropped beyond 160 m
  (140 m to return), measured after normalising by the camera FOV so a zoomed
  gunner sight keeps full detail. The far LOD casts no shadow.
- Camouflage: paint roles (the materials using `armorWeathering`) on a tank with a
  patterned scheme get a material class per scheme built by
  `createCamouflageWeathering`. The pattern (blotches, bands, ambush dots or worn
  whitewash) is value-noise fbm in slot space, applied before weathering so wear
  sits on the paint. A `camoSeed` vertex attribute offsets it per vehicle without
  splitting materials. Only merged rendering draws camouflage; the select screen and
  order-of-battle previews use the merged path for that reason.
- World dressing: hedges are lofted arches along planned field edges, built as one
  vertex-coloured mesh with world-space leaf mottling (`foliageWeathering`); poles
  are instanced and all wires are one `LineSegments`. The horizon skirt is four
  strips whose inner row samples `getTerrainMeshHeight` at the map edge, so it
  meets the rendered terrain without a seam; north and south strips cover the
  corners and share seam vertices with the east and west strips. `Color.setHSL`
  works in the linear working space by default: pass `SRGBColorSpace` when the
  values are meant as sRGB albedo, or dark greens come out pale.
- Foliage (`foliageCards.ts`): every leaf card stores its centre as `position` and
  its corner as `cardOffset`; the vertex shader expands it facing the camera
  (spherical for broadleaf and scrub, about the vertical for spruce). Leaves pass
  light: the side of a crown or hedge turned from the sun is lit through its
  leaves, yellower than by reflection, and glows when seen against the sun; the
  shadow map only dims this light, because a crown shades its own far side. Cards
  sway with gusts that cross the map on the prevailing wind (crowns more toward the
  top, hedges and scrub only stirring) and flutter singly; `foliageWind` is the
  shared clock, stopped under reduced motion. The depth materials sway the same. Normals and
  vertex-colour occlusion come from the enclosing crown shape, and the fragment
  shader keeps them unflipped on back faces. The default shadow depth material
  would see degenerate quads, so every foliage mesh sets a `customDepthMaterial`
  with the same billboard; the shadow pass still copies `map` and `alphaTest` in.
  Bounding spheres are padded by the largest card, because positions are centres.
- Broadleaf crowns (`buildCrown`): 45% of a card's normal follows its own lobe and
  lobes darken underneath, so a crown reads as boughs with gaps between them. All
  broadleaf trees share one mesh; the vertex shader pushes the boughs about by a slow
  wave seeded from the instance position (`CROWN_BEND` pads the bounds for it), in the
  colour and depth passes alike, so outlines differ without extra draw calls.
- Red building materials stay dark and brown (`BuildingRenderer.tsx`): in full sun
  ACES bleaches a brighter red to salmon pink. The same applies to light passing
  through leaves, which is why `FOLIAGE_GLOW` is low.
- `woodland.ts` rasterises a 1024 px woodland-floor mask from tree habitats, then
  box-blurs it twice so wood edges curve instead of scalloping; the ground shader
  and the grass grid both read it, keyed on the tree layout so knockdowns do not
  rebuild it.
- Hedges are lofted at 1.6 m stations with a 7-vertex profile: parcels now carry
  several hundred hedges per map, and the finer 0.8 m / 10-vertex loft added
  about 1.5 M triangles on the medium map. The loft is now a dark, slightly
  shrunk core under a shell of leaf cards in the foliageCards layout (centre plus
  `cardOffset`, arch normals, base occlusion in vertex colour) drawn with the
  tree leaf texture and a billboard depth material for shadows. The cards add
  about 160 k triangles on the medium map and no measurable GPU time at 4K.
- `TreeRenderer` uploads instance matrices only when the store's tree array
  changes (a knockdown), then refreshes the instance bounding spheres used for
  frustum culling.
- Effects (`Particles.tsx`): smoke, dirt and wreck plumes share one alpha-blended
  pool sorted back to front each frame; the fire pool draws after it
  (`renderOrder` 6) so flames stay visible inside their own smoke. Sprites read the
  sun direction and scene fog through shared uniforms. `BurningWrecks.tsx` emits
  `burning_smoke` (plume density) and `wreck_fire` (flames) on the schedule in
  `GAME_CONFIG.particles.burning_smoke`. Sprites do not sample scene depth, so
  large puffs still clip hard where they cross the ground.
  Point pools take an optional `minSize` in pixels (impact flashes 5, impact
  sparks 2): small, physically sized sprites keep a floor on screen and dim in
  proportion as they are enlarged. Impact pools are depth-tested; they used to
  ignore depth, which showed a 17 m non-penetration flash straight through the
  hull. A sub whose `createdAt` lies in the future waits unseen, which is how the
  explosion staggers its fireball, smoke and plume column. `blastFire` subs share
  the fire pool and write HDR colour that cools with age. Debris is an
  `InstancedMesh` of jittered icosahedra with `MeshStandardMaterial` and
  `flatShading`; clods stop at `getTerrainMeshHeight` and shrink instead of fading,
  because translucent chips over the sky read as glass.
- Object-space armour weathering now samples slot space, so the mottling
  pattern differs from the unmerged editor preview while keeping the same scale.
- `masonryPatterns.ts` adds coursing to the masonry weathering for brick, ashlar,
  rubble, tile, slate and thatch. Building parts have no UVs, so u is the
  horizontal tangent of the world normal and v the up-slope bitangent. Patterns
  write base tone before the weathering block, and `patternDetail` blends to each
  pattern's mean colour once a course falls below a few pixels; brick carries
  wall-scale firing patches so it still reads as brick beyond that range.
- Buildings and yards are built from shared unit primitives (box, gable prism,
  cylinder, cone, mound) scaled by their matrices, then merged per material:
  about 30 materials, so the whole settlement layer is about 30 draw calls. At 4K
  on a GTX 1050 Ti it costs about 0.8 ms. Building `rotation` is a three.js Y
  rotation; the layout places a building by the direction its front (+z) faces.
- `BuildingRenderer.tsx` bakes every building part into world space, one batch
  per material. `src/rendering/staticMerge.ts` holds the shared merge helper,
  including winding correction for mirrored parts.
- Line of sight and grass read `getTerrainMeshHeight`: the cached vertex
  grid of the rendered terrain interpolated with PlaneGeometry's triangle split.
  Physics, projectiles and aiming keep the exact procedural height.

Measure with `docs/perf/bench.mjs` (see `docs/perf/README.md`). On a GTX 1050 Ti
at 1600x900 the battlefield went from about 3,200 to about 250 draw calls per
frame and from 14-31 to 60 FPS (vsync). At 1920x1080 the remaining cost is GPU
post-processing: 51-59 FPS with occasional 33 ms frames.
## 模型比例校正

戰車三視圖下載、正交疊圖、逐輪修模與碰撞面驗證，見 [戰車三視圖比例校正流程](tank-proportion-calibration.md)。
