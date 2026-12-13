## ADDED Requirements

### Requirement: Tracks use a layered finish shared by nation
Track colour SHALL come from `trackAppearance` in `src/tanks/core/trackFinish.ts`, selected by the tank's `meta.nationality`. A nation's finish SHALL define four colours: base steel, polished wear, rubber and dust. A tank SHALL NOT carry its own track colours in `model.json`.

#### Scenario: US tank is shown
- **WHEN** an intact tank with nationality `USA` is rendered
- **THEN** its shoes use the US steel, wear and dust colours and its `trackRubber` parts use the US rubber colour

#### Scenario: German tank is shown
- **WHEN** an intact tank with nationality `Germany` is rendered
- **THEN** it uses the German palette, whose wear colour is brighter than the US one

#### Scenario: Nation has no finish yet
- **WHEN** an intact tank belongs to a nation without a defined finish
- **THEN** its tracks keep the plain track colour supplied by the view, without layered wear and dust

#### Scenario: New tank joins a nation with a finish
- **WHEN** a tank with nationality `USA` is added
- **THEN** it receives the US finish without colour settings of its own

### Requirement: Wear and dust follow the shape of each link
Wear SHALL appear on the edges that meet the road, and dust SHALL be heavier on the faces that point into the belt. The amount SHALL vary from link to link and SHALL be the same every time the tank is built.

#### Scenario: Static shoes are coloured
- **WHEN** a static shoe batch is built for a tank with a finish
- **THEN** its road edges are lighter than its inner faces and neighbouring links differ in tone

### Requirement: Static and moving shoes share one palette
The authored static shoes and the moving shoes drawn near the camera SHALL take their colours from the same finish. Merging parts into a battlefield batch SHALL preserve the static shoe colours.

#### Scenario: Tank crosses the detail distance
- **WHEN** a US tank passes between the near and far detail levels
- **THEN** both levels use the same track palette

### Requirement: Damage overrides the finish
A destroyed track or a wreck SHALL use its damage colour in place of the finish, so that the damaged state stays readable.

#### Scenario: Track is destroyed on a living tank
- **WHEN** one track of a US tank is destroyed
- **THEN** that track turns dark red and the intact side keeps its finish

#### Scenario: Track is repaired
- **WHEN** field repair restores the destroyed track
- **THEN** that track returns to its nation's finish

### Requirement: All tank views show the same finish
The battlefield, tank selection preview and tank editor SHALL all obtain track materials through `trackAppearance`.

#### Scenario: Tank is opened in the editor
- **WHEN** a US tank is previewed in the tank editor
- **THEN** its tracks use the same palette as in battle

### Requirement: Track models follow the batching contract
Both track slots SHALL contain a `continuous-track` belt. Shoes SHALL be batched as one flat-shaded polyhedron per side whose id ends in `-track-shoes`, with the `track` material role and eight vertices per solid. Within each solid, corners 0, 1, 4 and 5 SHALL face the road and corners 2, 3, 6 and 7 SHALL point into the belt. Separate guide teeth SHALL use an id ending in `-guide-links`. Rubber parts SHALL use the `trackRubber` role.

#### Scenario: New track model is checked
- **WHEN** a tank is added
- **THEN** `runningGear.test.ts` finds matching belts, shoe counts and axles on both sides
- **AND** the same file rejects a missing `-track-shoes` batch, a wrong role or corner order, and inward-facing triangles
- **AND** a tank whose nation has a finish is picked up by the track colour test
