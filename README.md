# Open Panzer Front

A browser WW2 tank battle simulator (React 19, Three.js / React Three Fiber, Zustand, Vite). Plan a battle on procedurally generated Norman countryside, pick a historical tank, and fight with per-plate armour and range-based penetration against AI allies and enemies.

## Highlights

- **Tanks**: Sherman, M4A1, M4A2 (76), M10 GMC, Tiger I, Panther, Panzer II/III/IV, StuG III G, T-34/76 — each defined as JSON (`src/tanks/<id>/`).
- **Combat**: OBB armour plates, angle-based effective armour, ricochets above 70°, range-based penetration falloff, zeroed gunner sight with drop compensation.
- **AI**: role-based enemy and allied AI with spotting, navigation around forests, and commandable wingmen (stances, fire control, waypoints).
- **World**: seeded roads, villages, farms, fields, forests and hedgerows; blade grass and physical-scale effects.
- **Tools**: order-of-battle planner with random force generator, and a standalone tank editor (`tank-editor.html`).

## Run

```bash
npm install
npm run dev     # http://localhost:3000
npm run build   # production build to dist/
npm run lint    # tsc --noEmit
```

No API keys needed.

## Controls

| Input | Action |
|---|---|
| W A S D | Drive (differential tracks) |
| X | Brake |
| Arrow keys | Traverse the turret and elevate the gun |
| Mouse | Free look |
| Hold left mouse | Lay the gun on the target under the view centre; once the gun comes to rest on it the gunner sight opens |
| Left click (in the gunner sight) | Fire; release and click again for the next round |
| Hold right mouse | Lay the gun on the view without opening the sight |
| Space | Fire |
| R | Switch ammunition (the gun is reloaded with the new round) |
| V / F / middle mouse | Gunner sight on or off |
| + / − | Zoom the gunner sight |
| PageUp / PageDown | Raise or lower the zero distance |
| M | Tactical map |

The left button follows the Circle button of Panzer Front (see OpenPF, the reverse-engineered original): held in the external view it lays the gun and switches to the sight; pressed in the sight it fires. F and X are OpenPF's sight and brake keys.

On the order-of-battle map, scroll to zoom and right-drag to pan. Click a tank in a roster or on the map, then click the map to move it.

## Project layout

- `src/App.tsx`: screen router (order of battle, tank select, battle)
- `src/screens/`: the order-of-battle and tank select screens
- `src/GameScene.tsx`: R3F canvas and the per-frame game loop
- `src/store.ts`: the single Zustand store with all runtime state
- `src/landLayout.ts`, `src/landUse.ts`, `src/trees.ts`, `src/roads.ts`: world generation
- `src/rendering/`: terrain, grass, foliage, buildings and yards, effects, post-processing
- `src/tanks/<tankid>/`: tank definitions (`tank.json`, `model.json`, `index.ts`)
- `src/tank-editor/`: the standalone tank editor
- `openspec/`: product documentation (`product.md`, `implemented.md`, `roadmap.md`)
- `docs/rendering.md`: rendering notes; `docs/perf/`: benchmark and merge QA
- `CLAUDE.md`: architecture guide for contributors; `src/tanks/CLAUDE.md`: how to add or edit a tank

## Third-party assets

- `CLAUDE.md` — architecture; `src/tanks/CLAUDE.md` — adding a tank
- `openspec/` — product spec, implemented features, roadmap
- Third-party asset licences: `public/assets/*/README.md`, `src/rendering/vendor/`
