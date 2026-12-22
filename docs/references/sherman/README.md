# M4 Sherman 75 mm: orthographic calibration

> Images, PDFs, screenshots and `*-bounds.json` are local calibration artifacts excluded from Git. A fresh clone must download or regenerate them before opening images or running bounds-based verification. See the [shared workflow](../../tank-proportion-calibration.md).

This is the welded, small-hatch M4 with VVSS and a low-bustle 75 mm turret.
The separate `sherman_a2_76` model is outside this change.

## Sources

Originally checked on 2026-09-20. Both drawings were downloaded again and
inspected on 2026-12-13.

- [D. P. Dyer (1978), M4 four-view drawing, via OnWar](https://www.onwar.com/wwii/tanks/usa/us011m4p.html):
  [original image](https://www.onwar.com/wwii/tanks/usa/us011m4.jpg), saved as
  `m4-dyer.jpg` (1200 × 1800). Main side/plan/front/rear proportion reference.
- [Kohs M4 drawing](https://www.kohs.com/Military_Site/Military_Images/M4_Sherman/M4_Tank_GOD_9_23_11.jpg),
  saved as `m4-kohs.jpg` (800 × 425). Its side view faces right. It provides
  a second check of the hoods, track run, roof and rear deck.
- [OnWar M4 data](https://www.onwar.com/wwii/tanks/usa/us011m4.html):
  5.89 m hull, 2.62 m width and 421 mm tracks. These are scale checks, not a
  reason to stretch a drawing independently along its horizontal/vertical axes.

Reference images retain their original attribution and are research material,
not textures used by the game. No manufacturing accuracy or redistribution
license is implied.

## 2026-12-13 visual refinement

The starting point was `1c6a6b4`, including the previously calibrated hull
and subsequent turret-ring and mantlet corrections. The M4 entry in OpenPF
(`apps/web/public/assets/placeholder/vehicles/081.gltf`, with the corresponding
`081.json`) was used as a separate silhouette check. Its placeholder uses
different units. Ratios use the main hull length in each model independently.

| Proportion | OpenPF 081 | This model |
|---|---:|---:|
| Hull width / length | 294 / 640 = 45.9% | 2.68 / 5.82 = 46.0% |
| Turret width / hull length | 230 / 640 = 35.9% | 2.08 / 5.82 = 35.7% |
| First-to-last wheel centre span / hull length | 424 / 640 = 66.3% | 3.89 / 5.82 = 66.8% |

The OpenPF hull and turret figures use the position accessor bounds for
`hull` and `turret`. The wheel span uses the longitudinal midpoints of
`wheel_L0` and `wheel_L5`. The game hull span runs from the differential
housing nose to the rear edge of the upper hull, excluding attachments.
All new geometry is authored locally from the drawing and existing parts.

The fixture uses the actual `ParametricTankRenderer`. Cameras stay unchanged
between the baseline and all corrected captures: 150 px/m for side/front/rear,
151 px/m for plan. The downloaded scan is overlaid unmodified at 60% opacity.
The scan has line weight and small cross-view inconsistencies. A 12 pixel
(about 80 mm) landmark tolerance is used for game-scale shape verification.

1. `before.png` shows the September calibration, with angular track ends,
   featureless wheel faces, a rounded tail in plan and displaced fittings.
2. `iteration-1.png` uses tangents between wheel circles, 84 batched pads
   per side, webbed wheels, visible guide links and connected VVSS supports.
3. `iteration-2.png` adds the squarer rear casting, roof ledge, aerial socket,
   split hatch, periscopes and side access flap.
4. `after.png` adds the crew hoods and hatch surrounds, front vents, arched
   headlight guards, fenders, deck tools, intake, engine doors and tow eyes.

`after-model.png` is the model without the overlay. `front-quarter.png` and
`rear-quarter.png` show oblique orthographic views in the game paint color.
`elevation.png`, `depression.png`, `traverse.png` verify +25°, −12° and 90°
respectively. The roof M2 is retained optional equipment absent from Dyer's
drawing; it is excluded from vehicle-height comparisons.

[`measurements.md`](measurements.md) compares 45 landmarks on the same
baseline and final captures (287 and 322 named bounds). All 45 pass. The
mean absolute residual falls from 11.71 to 1.18 px. The largest remaining
residual is 8.32 px in plan hull width. The upper hull was kept at its
previous width given the different front and plan outlines in the scan.
The 19 additional checks include the aerial tip, which originally projected
above the frame. These averages are for selected points, not every pixel.
The checks also cover 508 mm circular wheels, wheel/track contact, hull section
continuity, schema validity and rendered muzzle/spawn alignment. Fine casting,
wheel spokes, sheet-metal and accessory details remain approximations.

Final key dimensions: upper hull width 2.68 m, track outside width 2.621 m,
421 mm tracks, 508 mm wheels, 1.50 m bogie pitch, 0.890 m paired-wheel spacing,
1.98 m main hull deck, 2.00 m turret mount, 2.75 m turret roof, 2.295 m gun axis,
and level muzzle at Z=2.95 m. Dimensions exclude the roof MG and antenna.

On 2026-12-23 the rear air cleaners, which reached about 0.14 m into the
tracks, were narrowed to 0.2 m and moved to X ±0.738, between the engine door
hinges and the tracks. The exhausts moved in to X ±0.33 under the deflector.
The M4A1 uses the same layout.

The December pass only updates the render model. It preserves `tank.json`,
including the existing approximate collision boxes, and the gun slot.
The merged and authored render paths were checked at near and far range
and in the destroyed state using `docs/perf/merge-qa.html?tank=sherman`.

## Reproduce

Start Vite with `npm run dev -- --host 127.0.0.1`, then open
`http://127.0.0.1:3000/docs/references/sherman/compare.html`.
Query options: `?mode=model`, `?mode=perspective`, and optional `&rear`,
`&elevation=25`, `&elevation=-12`, `&traverse=90`.

For automated screenshots, install Playwright into a tools directory and set
`NODE_PATH` to its `node_modules`. The script uses installed Microsoft Edge;
`SHERMAN_QA_BROWSER` overrides the executable and `SHERMAN_QA_URL` the origin.

```powershell
node docs/references/sherman/capture.mjs after
npx tsx docs/references/sherman/verify.ts
npm run lint
npm run build
```

Use a separate checkout of `1c6a6b4` to capture `before` with the same
drawing. Copy its `before-bounds.json` into this directory before verifying.
Run `node docs/references/sherman/refine.mjs build/m4.json 3` from the
repository root with an existing output directory to reproduce the model.
Pass 1 and 2 generate the intermediate versions. The script reads the
baseline with Git or accepts a saved baseline model path after the pass.
The older `calibrate.mjs` records the September migration from `7e9d4b2`.
