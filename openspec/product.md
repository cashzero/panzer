# Product Specification

## Visual Style

This app is a WW2 tank battle simulator. All visual design - UI, HUD, color palette, typography, particle effects, terrain, and environmental art - should adopt a WW2 aesthetic (military olive drab, aged/weathered metal, period-appropriate gauges and instruments, wartime maps and iconography).

- The battlefield reads as late-summer European countryside seen on period colour film: muted saturation, a hazy sky with fair-weather cumulus whose shadows drift across the fields, straw-olive pasture, dirt roads, and sun low enough to cast modelling shadows. Shade stays readable: nothing turned from the sun falls to black.
- Vehicles wear the paint of their service year and nation: US Olive Drab No. 9, German Dunkelgrau RAL 7021 (1942 and earlier) or Dunkelgelb RAL 7028 (1943 onward), Soviet 4BO protective green. Grey armour must stay neutral grey rather than picking up a blue sky cast.
- Tracks read as worn steel rather than one flat colour: polished where they meet the road, dusty in the recesses and slightly different from link to link. Tanks of one nation share a palette. US and German tanks each have their own, with brighter polished edges on the German all-steel links. Other nations keep a plain track colour until theirs is defined. See `specs/track-finish/spec.md`.
- Open-topped vehicles show a fighting compartment with real depth, fittings that turn with the turret, and a crew at its stations below the turret rim. The M10 sets the standard. See `specs/open-top-fighting-compartment/spec.md`.
- German tanks offer the camouflage schemes of their service life, chosen per vehicle on the tank select screen (player) and in the order of battle (every unit, including the player): Dunkelgrau, Grau/Braun two-tone (1937-40), winter whitewash, Dunkelgelb, three-tone Dunkelgelb/Olivgrün/Rotbraun (1943-45) and Hinterhalt ambush dots (1944-45). The pattern stays fixed to hull and turret, differs slightly between vehicles, and burns away when the tank is destroyed.

## Core Loop

- The player selects a tank, enters the battlefield, maneuvers in real time, engages enemy armor, and survives through positioning, gunnery, and target selection.
- Combat should emphasize readable armor interactions, ballistic drop, and terrain-aware movement over arcade-style instant lethality.
- Tactical awareness should come from direct sightlines, the HUD, and map mode rather than omniscient battlefield information.
- A battle is won when every enemy tank is destroyed and lost when the player's tank is knocked out; losing allies alone does not end it. The end plays out on screen for a few seconds before an after-action report gives the outcome, the player's gunnery (main-gun rounds fired, hits and accuracy; automatic fire such as autocannon and machine guns counted separately and never in accuracy; penetrations, kills, damage dealt and taken) and the fate of every tank on both sides, and offers to fight the same battle again or return to the order of battle.
- Each battle starts from the world as generated: nothing knocked down, burnt out or churned up in an earlier battle carries over.

## Movement And Steering

- Tanks build speed progressively and carry momentum after throttle release. A direction change slows the tank through a stop before it reverses.
- Acceleration lifts the nose, braking dips it and turns lean the hull outward. The suspension settles more slowly on heavy vehicles. Tracks follow the terrain while the hull moves above them.
- At close range each belt circulates with the distance its side covers. The wheels rotate with the belt. The two sides move in opposite directions during a stationary pivot.
- Stationary pivot turning remains available for alignment, but it is slower and less effective than low-speed forward steering.
- Low-speed forward motion is the most effective steering regime for normal driving.
- Steering while moving may trade a small amount of speed for a tighter line, preserving momentum without excessive understeer.
- High-speed steering should remain broad and deliberate rather than snapping into tight turns.
- Per-tank mobility tuning should preserve handling differences between lighter, medium, and heavy vehicles while following the same steering behavior contract.
- A tank's turn-rate limit is a hard cap on hull yaw rate in every regime; steering input and release respond within the hull's rotational inertia rather than lagging behind track speed changes.

## Aiming System

There are three distinct aim points in the game:

1. Gunner Sight Aim Point
   - Controlled by the Arrow Keys.
   - The Gunner Sight is physically locked to the turret. Moving the Gunner Sight with arrow keys directly rotates the turret (yaw) and the gun (pitch).
   - Arrow-key manual aiming ramps from a slow fine-adjustment speed to full traverse/elevation speed while the key is held.
   - Turretless vehicles (assault guns such as the StuG III) traverse the gun only within their historical arc each side of the hull centreline. Arrow keys and mouse aim pursuit stop the gun at the traverse stop; the driver brings the hull round for anything outside the arc. AI crews of such vehicles hold the hull while the target is well inside the arc and otherwise swing the front square on to it, and fire only once the gun bears.

2. Gun Aim Point
   - Identical to the Gunner Sight Aim Point in terms of yaw.
   - The only difference is an elevation offset determined by the calibration distance.
   - The center dot in gunner view is the active calibrated point of impact for the selected range.
   - Therefore, using the arrow keys directly moves the gun aim point, while the selected calibration distance changes where the shell is zeroed relative to that sight line.
   - The calibration distance is controlled by PageUp / PageDown.
   - Changing ammunition (R) takes the loaded round out: the new type is ready only after a full reload from the moment of the change.
   - The HUD shows reload as progress (a bar and an animation of the round being loaded), never as a countdown in seconds.

3. Viewpoint
   - Controlled by the Mouse (free-look camera).
   - Holding the left or right mouse button resolves the screen center to a concrete world target point and makes the Gunner Sight (and thus the turret) pursue that designated target rather than only matching camera direction.
   - The left button follows the Circle button of the original Panzer Front: held in third-person view it lays the gun, and once the gun has come to rest on the target (within about 1 degree and no longer moving for a moment) the view switches to the gunner sight. The sight does not open while the gun is still swinging, nor while the hull's motion keeps it moving. In the gunner sight a fresh left click fires; the button must be released and pressed again for each round. The right button only aims and never opens the sight or fires. Space fires in any view.
   - The designated target uses the nearest valid hit along the screen-center ray, including tanks, buildings, trees, and terrain, with a stable fallback point when nothing is hit.
   - Switching from third-person into gunner view preserves the same designated target semantics while calibration distance continues to control bore zero relative to the sight line.
   - Player mouse target pursuit should continue until the sight converges on the designated target, rather than stopping early because the remaining yaw or pitch error falls under a coarse tolerance threshold.

## Armor And Penetration Model

The game uses a multi-plate oriented bounding box (OBB) collision system. Each tank is composed of about 20 armor plates that match the visual geometry, each with its own armor thickness in mm.

### Armor Zones

Hull:
- Upper Glacis (front slope) - thick angled plate (player 120mm / enemy 95mm), effective thickness increases with LOS angle
- Lower Glacis (front lower) - thinner, less angled (player 80mm / enemy 60mm)
- Hull Sides - moderate armor (player 50mm / enemy 40mm)
- Hull Rear - thin armor (player 30mm / enemy 20mm)
- Hull Roof / Engine Deck - very thin (player 15mm / enemy 12mm), vulnerable to plunging fire
- Side Skirts - spaced armor panels (player 10mm / enemy 8mm), protects tracks from some angles

Turret:
- Turret Front - heavy armor (player 120mm / enemy 100mm)
- Turret Cheeks (left/right angled faces) - heaviest turret armor (player 140mm / enemy 110mm)
- Turret Sides - moderate (player 60mm / enemy 50mm)
- Turret Bustle (rear) - thin (player 40mm / enemy 30mm)
- Turret Roof - very thin (player 20mm / enemy 15mm)
- Mantlet (gun shield) - thickest armor on the tank (player 220mm / enemy 180mm)
- Open-topped turrets have no roof plate: plunging fire meets the turret walls or the hull roof below. Visible crew members are not hit zones.

Tracks:
- Left and right tracks are separate hit zones with their own HP (player 150 / enemy 100)
- Track armor: 20mm (easily penetrated by AP)
- Track hits do not damage main tank HP

### Penetration Calculation

1. Impact angle: angle between incoming round and surface normal
2. Auto-ricochet: rounds at more than 70 degrees impact angle bounce automatically
3. Effective armor: `baseArmor / cos(impactAngle)` - angled plates appear thicker
4. Penetration curve: shell penetration is evaluated at hit distance. If ammo defines `historicalPenetration.points`, the game uses that curve (linear interpolation, generated falloff beyond the sampled range). Otherwise it auto-generates a monotonic curve from muzzle velocity, caliber, and the ammo's 100m reference penetration.
5. Penetration variance: +/-10% randomization on the distance-adjusted penetration value
6. Penetration check: if `actualPen > effectiveArmor`, the round penetrates
7. Post-pen damage: AP scales 0.5x-1.5x by overmatch ratio; HE does full damage
8. Non-pen HE: 20% splash damage on armor (not on tracks)

### Track Damage

- Each track has independent HP
- When a track is destroyed:
  - That track's speed is locked to 0
  - Tank can only pivot toward the dead track side
  - Both tracks destroyed -> fully immobilized
  - A destroyed track can recover through time-based field repair while the tank remains stationary and out of active combat
- Visual: destroyed track turns dark red
- HUD reports which track is damaged rather than showing per-track HP bars

## HUD And UI

- The HUD should present only essential combat information during active play.
- Core HUD elements include vehicle health, damaged-track status, active ammunition type, calibration distance, and important combat messages.
- Gunner view should avoid redundant vehicle-status clutter that competes with the sight picture.
- Readability takes priority over decorative noise; information must remain legible during camera motion and effects.
- UI styling should reinforce the WW2 vehicle and instrument aesthetic rather than modern minimalist game UI patterns.

## Audio

- Engine audio should communicate throttle, load, and vehicle state rather than acting as a flat loop.
- Weapon audio should clearly distinguish firing, penetration, ricochet, ground impact, and explosion outcomes.
- Ambient battlefield audio should support atmosphere without masking nearby tactical cues.
- Audio feedback should help the player infer what just happened even when visibility is limited.
- Sound travels: a distant gun is heard after its flash (at the speed of sound, about two seconds at 700 m), quieter and duller with distance, and still audible across the ranges tanks fight at. A shell passing close is heard as the crack of its shock wave before the report of the gun that fired it.
- Other tanks are heard: the engines and tracks of the nearest ones, placed where they are.
- The crew's machinery is audible: the traverse motor of a powered turret or the ratchet of a hand-cranked one, and the breech closing on a fresh round when the reload completes, loudest from the gunner's seat.
- Wind over the fields and artillery working somewhere beyond the map keep a quiet battlefield from sounding empty. Battle sound stops when the battle does.

## World Generation

- Battlefield layout should be procedurally generated from a seed so maps can vary while remaining readable and traversable.
- The land reads as surveyed countryside, not a scatter: villages line the streets out of each junction, farmsteads stand square to the road with barns around a yard, and fields are rectangular parcels in strips back from the roads, sharing hedges across narrow lanes.
- Each map mixes land uses in zones several hundred metres across: enclosed farmland on level ground, open rough grazing with lone trees and scrub, and large forests, with orchards behind farmhouses and on village edges. Steep ground is never cultivated.
- Terrain should support open maneuvering, local cover, and elevation-driven sightlines.
- Even open plains carry low swells about a metre high: enough to hide a hull at range and break up the horizon, never enough to stop a tank. Roads sit slightly below the fields either side, like worn lanes.
- Farmland shows late-summer states: freshly ploughed earth, harvested stubble and uncut hay. Pasture varies from lush green in patches to sun-dried straw, with verges and animal tracks, so no stretch of ground reads as a uniform lawn.
- Roads should function as navigational landmarks and movement aids.
- Trees and buildings should shape lines of movement, cover, and projectile interruption.
- Environmental generation should preserve battlefield clarity; clutter should support tactics, not obscure them.
- Grass is a continuous sward of blades, not scattered tufts: it stands in turf of its own colour, sways in gusts, stops at roads, thins to weeds on ploughed land, turns to stubble or hay in the fields, and lies flattened around tanks. It is scenery only and never hides a tank from sight checks.
- Woods read as woods, not orchards: closed crowns, scrub and young trees in the understory, and leaf litter instead of pasture underfoot. Understory is scenery; it neither collides nor blocks sight.
- Forests (the forest zones and any wood about 80 m or more across) are terrain, not a stand of individual trunks: tanks cannot enter them and slide along the edge, and nobody sees through them. A tank at the edge sees out and can be seen, but a line of sight through more than about 30 m of forest below the canopy is blocked; looking over the canopy from higher ground still works. Shells that get more than a few metres into a forest strike a tree. Roads cut rides through, which become the only ways across. AI tanks drive around forests rather than into them, and units placed or ordered into a forest go to the open ground at its edge.
- A forest looks as solid as it plays: a closely set edge of full trees standing against dark undergrowth, a closed canopy behind, never a view straight through under the crowns. Smaller copses, treelines, avenues and lone trees keep individual trunks that can be pushed over.
- Woodland follows the land rather than an even scatter: copses and conifer plantations, treelines on field edges, avenues along some roads and a few lone trees. Trees derive from the world seed, so the map seed changes them too.
- Field hedges block sight but not movement or shells: no crew, player or AI, sees through one, only over it, so a tank behind a hedge shows its turret or nothing. A tank that drives through a hedge crashes through it in a burst of leaves and twigs and leaves a trampled gap that everyone can see through for the rest of the battle. Telegraph lines and the countryside beyond the map edge are scenery only: they neither collide nor block sight. The map edge never ends in a visible cut-off.
- Farm buildings read as the rural architecture of 1944 Normandy and Picardy: half-timbered, limestone or brick walls, steep tiled, slate or thatched roofs, long houses with dormers, barns with cart doors. A settlement shares one tradition. Nothing on the field looks modern industrial.
- Farmsteads are walled courts: the house across the back, barns down the sides and a gateway on the road, with a well, haystack, manure heap, cart and woodpile inside. Village houses front the street and keep a walled or fenced kitchen garden behind. Yard walls and props are scenery only, like hedges.

## Vehicles And Factions

- Each tank type should communicate a distinct battlefield role through armor profile, gun behavior, mobility, and silhouette.
- Vehicle differences should be grounded in plausible WW2-era tradeoffs rather than purely abstract balance.
- Tank definitions should expose enough structured data to support UI comparison, AI behavior tuning, and combat simulation.

## Camera Modes

- Third-person view is the default tactical driving camera.
- Gunner view acts as the precision aiming mode with a stronger focus on sight alignment and ranging.
- The gunner's sight follows the telescope of the player's nation: German Turmzielfernrohr triangles with a range ring turned to the set range, the American M70 cross with a 30-0-30 deflection scale, Soviet chevrons beside a sliding range scale. Whatever the pattern, its aim point is the calibrated point of impact at the selected zero.
- Map mode provides high-level battlefield awareness and command support.
- `V`, `F` or the middle mouse button toggles the gunner sight. Holding `X` brakes: the tank ignores drive keys and slows four times as hard as when coasting.
- Camera transitions should preserve player orientation and avoid disorienting jumps.
- The third-person camera never passes below the terrain, and suspension bounce should not shake the whole view.
- In gunner view, mouse free-look only aims while a mouse button is held; otherwise it stays aligned with the sight so later view changes start from where the gun points.

## Map Mode

Toggle with `M`. Provides a top-down tactical view of the battlefield.

- Pan: `WASD` keys or left-click drag to move the camera around
- Zoom: Mouse scroll wheel to zoom in/out (range: 30-400 units height)
- Tank markers: 3D tank models are replaced with flat colored triangle icons indicating hull heading direction
  - Green triangle with white ring = player
  - Red triangle = enemy
  - Gray triangle with red X = destroyed
- Tank physics are paused while in map mode; enemy AI continues running
- All pan/zoom state resets when exiting map mode

## AI And Tactical Awareness

- Enemy AI should maneuver toward effective firing positions rather than only driving straight at the player.
- An AI tank fights each opponent at a range set by the two guns and the two sets of armour: where its own gun defeats the other's front, and outside the other's reach where it can manage that. A tank that out-ranges its opponent holds back in overwatch; one whose gun cannot defeat the front works round to the flank; one that cannot hurt the opponent at all hangs back and spots.
- AI tanks stop in positions with a clear shot and, where the ground allows, the hull hidden behind a rise; they hold with the front plate angled to the enemy, halt to fire rather than fire on the move, move on after being hit, and pull back out of sight when badly damaged by an enemy that can finish them.
- A crew fires only at a target it can see itself, even when another tank on its side has spotted it. Without contact, enemy tanks hunt the last reported position of a lost contact, else advance to a default waypoint given at deployment, short of the ground the player's side deployed on, and hold there. Friendly tanks outside the player's command behave the same way toward the enemy. These waypoints are not shown on the map.
- AI tanks drive smoothly: they settle on a heading rather than pivoting back and forth on the spot, and a tank that cannot make headway backs off and chooses again.
- AI accuracy should reflect movement, dispersion, line of sight, and engagement conditions.
- Allied units should support player intent through simple command structures rather than full manual micromanagement.
- Allied tanks are of two kinds, chosen per tank in the order of battle: wingmen, who follow the player and take orders on the tactical map, and friendly units, who take no orders and advance and fight on their own like the enemy.
- The order of battle can be generated at random for the player's chosen tank, with settings for force size, wingmen, odds, enemy mix, year, season and starting range. Both sides field tanks of the same period, balanced by how their guns and armour match up, and deploy in period formations at the chosen range.
- Preset scenarios set up a whole battle in one click: map, both forces, starting positions, headings and the player's tank, each after a real tank action and scaled to a handful of vehicles that were in service at the time. No scenario sets the player against a tank their gun cannot defeat. Each shows its odds and stays open to changes before deployment.
- Tactical systems should reward concealment, flanking, and terrain usage over static trading.

## Effects And Feedback

- Firing, impacts, explosions and movement should be visually distinct even at a distance.
- A shot shows a short forward flash and spreading smoke. A penetration leaves a glow and dark smoke, a stopped round scatters sparks across the surface, and a ricochet sends sparks along the departing tracer.
- Misses show what the shell struck. Earth and road dust rise from the ground, while a building sheds chips and pale dust.
- Every shell in flight shows a tracer so its trajectory and impact direction can be read, including shots fired by other tanks.
- Ground strikes leave temporary craters. Flashes from firing and impacts briefly light the surroundings.
- German tanks of 1943-44 carry Zimmerit paste on their armour when shown in their late-war schemes.
- Effects keep physical scale: an armour hit flashes about the size of the plate it strikes and never shines through the hull, thrown earth lands as clods, and a destroyed tank goes up in a rolling fireball that turns into a column of black smoke. Distant hits stay readable as points of light rather than growing into blobs.
- Track effects match the ground: dust on roads, torn turf on grass, and mud clods on soil. Moving tanks leave temporary track marks.
- Camera shake, particles, smoke, and dust should enhance impact without hiding core combat information.
- Firing rocks the hull in the direction set by the turret while the tracks stay planted. The brief camera kick should feel consistent at every zoom level and respect reduced motion.
- Visual feedback should stay consistent between third-person, gunner view, and map-driven command flow.
