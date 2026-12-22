# Rear hulls of the M4A1, M4A2(76)W and M4A3E2

The December 2026 pass refined the rear of the M4 only. This one brings the
other three Shermans to the same standard. Each has a different engine, so the
M4 parts are reused only where the real vehicles share them.

`refine-variant-rears.mjs` rebuilds the three models from commit `548f3aa`,
leaves the text of untouched nodes alone, and writes `model.json` (plus the
hull plates of `tank.json` for the two welded hulls):

```bash
node docs/references/sherman/refine-variant-rears.mjs            # all three
node docs/references/sherman/refine-variant-rears.mjs m4a3e2     # one
```

Edit the script and run it again instead of editing the rear nodes by hand.

## Sources

D. P. Dyer (1978) four-view drawings via OnWar, downloaded and inspected on
2026-12-23. They are research material and are not kept in Git.

| Tank | Drawing | Scale | Side view: X of world Z 0, ground Y |
|---|---|---:|---|
| M4A1 | [us012m4a1.jpg](https://www.onwar.com/wwii/tanks/usa/us012m4a1.jpg) | 150 px/m | 614, 546 |
| M4A2(76)W | [us018m4a276w.jpg](https://www.onwar.com/wwii/tanks/usa/us018m4a276w.jpg) | 150 px/m | 668, 577 |
| M4A3E2 | [us015m4a3e2.jpg](https://www.onwar.com/wwii/tanks/usa/us015m4a3e2.jpg) | 150 px/m | 593, 587 |

Scales come from the sprocket-to-idler distance (about 5.08 m).

## What changed

| | M4A1 (R975 radial) | M4A2(76)W (twin GM diesel) | M4A3E2 (Ford GAA) |
|---|---|---|---|
| Hull shape | Tail of the casting rebuilt as a flat wall with a 90 mm rounded rim | Deck falls from Z 0.1 instead of Z −0.9; rear plate apron down to Y 1.05 | Same as the M4A2, appliqué cut to the new line |
| Deck | M4 panels, screen, fillers and covers seated on the curved surface | Twin grille doors to X ±0.49, two inner fillers and a centre filler | Twin grille doors to X ±0.735, two rear plates |
| Rear plate | M4 engine doors and deflector, air cleaners clear of the tracks, wrench and sledge | Let-down stowage shelf, spare track shoes, seven fine louvres | Folded rack, spare track shoes, three wide vanes over two outlets |

The boxes on the upper rear corners of the earlier M4A2(76) were modelled as
finned air cleaners. The drawing shows spare track shoes in brackets.

## Armour

Thicknesses are unchanged. On the welded hulls the roof, engine deck and side
boxes follow the new deck line, and a 38 mm plate covers the apron. The
M4A3E2 keeps its 76 mm sides forward of Z −0.905. The armour tests read the
deck line from `model.json`, probe the sides up to it and check that no box
stands above it. The M4A1 plates are unchanged.

## Limits

- The real sponson roofs slope outwards from a raised centre deck. The models
  keep a deck that is flat across, as on the M4, at a height between the two.
- The Dyer M4A3E2 has appliqué along the whole hull side and extended track
  fenders. The model keeps its shorter appliqué and plain fenders.
- Hoses, chains, tow cables and small brackets are left out.
