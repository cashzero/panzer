## ADDED Requirements

### Requirement: Open-topped tanks show a fighting compartment with depth
A tank with an open-topped turret SHALL show a hollow turret shell over an opening in the hull deck, with a visible floor recessed below that deck. The surrounding deck SHALL stay intact, and no internal hull face SHALL close the opening.

#### Scenario: Player looks down into the turret
- **WHEN** the camera looks down through the open top
- **THEN** the recessed floor is visible inside the turret ring instead of the hull deck

### Requirement: Compartment parts move with their mounting
The recessed floor and its lining SHALL stay fixed to the hull. The ring ledge, seats, racks, stowage and crew SHALL turn with the turret. Parts mounted on the gun SHALL follow its elevation.

#### Scenario: Turret traverses
- **WHEN** the turret turns to any heading
- **THEN** the seats, stowage and crew turn with it, the floor stays with the hull, and the ledge leaves the floor visible

### Requirement: Open-topped turrets carry a visible crew
An open-topped turret SHALL show crew members at their stations through the shared `detail.crew_member` helper, with the `standing`, `seated` or `leaning` pose. Each member SHALL be a direct child of the `turret` slot with its origin at the hips. Members of one tank SHALL use different `phase` values so that they do not move in step.

#### Scenario: Crew is idle
- **WHEN** an intact open-topped tank is near the camera
- **THEN** its crew breathe, glance around and lean against the ride of the hull out of step with one another

#### Scenario: Another open-topped tank is added
- **WHEN** a new open-topped tank needs a crew
- **THEN** it places the shared helper in its own `model.json` instead of adding new figure geometry

### Requirement: Crew fit the compartment
Helmets and upper bodies SHALL stay at least 0.05 m below the top of the turret wall through the whole idle animation. Seated hips SHALL rest on a seat cushion, and standing boots SHALL reach the recessed floor.

#### Scenario: Tank is viewed level from the side
- **WHEN** the camera is level with the turret side
- **THEN** the turret wall hides the crew

### Requirement: Crew are visual only
Crew members SHALL NOT add armour plates or hitboxes, absorb shells or change vehicle performance.

#### Scenario: Shell passes through a crew member
- **WHEN** a shell enters the open top along a line that crosses a crew member
- **THEN** it continues to the first armour plate on its path

### Requirement: Open top is represented in the armour model
An open-topped turret SHALL define no turret roof plate. The hull roof plate SHALL remain at deck height across the opening, independent of the recessed visual floor.

#### Scenario: Plunging hit enters the open top
- **WHEN** a shell falls through the open top without meeting a turret wall
- **THEN** it is resolved against the hull roof plate at deck height

### Requirement: Crew are hidden at range and removed from wrecks
In a perspective view, crew members SHALL disappear at 100 m and return within 85 m, with the distance normalised to a 60 degree field of view. A destroyed tank SHALL show no crew.

#### Scenario: Distant tank is viewed through a zoomed sight
- **WHEN** the sight's zoom brings the normalised distance of an open-topped tank under 85 m
- **THEN** its crew is visible

#### Scenario: Tank is destroyed
- **WHEN** an open-topped tank is destroyed
- **THEN** its crew is removed and the turret shell remains
