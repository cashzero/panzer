// Rebuild the rear hulls of the M4A1, M4A2(76)W and M4A3E2 to the standard of
// the refined M4. Always starts from the 548f3aa models, never from its own output.
//   node docs/references/sherman/refine-variant-rears.mjs [m4a1 sherman_a2_76 m4a3e2]
// Positions come from the Dyer drawings listed in variant-rears.md.
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const BASE = '548f3aa';
const root = fileURLToPath(new URL('../../../', import.meta.url));
const baseline = path => execFileSync('git', ['show', `${BASE}:${path}`], {cwd: root, encoding: 'utf8', maxBuffer: 1 << 26});
const m4 = JSON.parse(readFileSync(root + 'src/tanks/sherman/model.json', 'utf8')).slots.hull;
const m4Part = id => structuredClone(m4.find(n => n.id === id) ?? fail('M4 has no ' + id));
function fail(message) { throw Error(message); }

const SIDES = [['left', -1], ['right', 1]];
const ALONG_X = [0, Math.PI / 2, 0]; // extrusions: outline x runs aft, depth runs along +X
const AXLE_Z = [Math.PI / 2, 0, 0];
const box = (id, size, position, shade = 1, rotation, materialRole = 'hullPrimary') =>
  ({id, type: 'box', size, position, rotation, materialRole, shade: materialRole === 'hullPrimary' ? shade : undefined});
const cylinder = (id, radiusTop, radiusBottom, height, position, shade = 1, rotation, materialRole = 'hullPrimary') =>
  ({id, type: 'cylinder', radiusTop, radiusBottom, height, radialSegments: 20, position, rotation, materialRole,
    shade: materialRole === 'hullPrimary' ? shade : undefined});
const profile = (id, outline, depth, position, rotation, shade = 1, holes, materialRole = 'hullPrimary') =>
  ({id, type: 'extrude', shape: {outline, holes}, depth, position, rotation, materialRole, shade: materialRole === 'hullPrimary' ? shade : undefined});
const group = (id, position, rotation, children) => ({id, type: 'group', position, rotation, children});
const repeat = (id, count, step, position, child) => ({id, type: 'repeat', count, step, position, child});
const arc = (r, from, to, n) => Array.from({length: n + 1}, (_, i) => {
  const a = from + (to - from) * i / n;
  return [r * Math.cos(a), r * Math.sin(a)];
});
const circle = (r, n = 16) => arc(r, 0, 2 * Math.PI, n).slice(0, -1);

// --- Surfaces -------------------------------------------------------------
// A surface seats parts: `at` offsets along the local normal, `turn` is the
// matching rotation, `panel` a box lying on it.
function surface(height, pitch, roll = () => 0) {
  const at = (x, z, h = 0) => {
    const r = roll(x, z);
    return [x - Math.sin(r) * h, height(x, z) + h * Math.cos(pitch) * Math.cos(r), z + h * Math.sin(pitch) * Math.cos(r)];
  };
  const turn = (x, z, yaw = 0) => [pitch, yaw, roll(x, z)];
  return {at, turn, pitch,
    panel: (id, size, x, z, h, shade, role, yaw) => box(id, size, at(x, z, h), shade, turn(x, z, yaw), role),
    disc: (id, r0, r1, thickness, x, z, h, shade, role) => cylinder(id, r0, r1, thickness, at(x, z, h), shade, turn(x, z), role)};
}

// Cast loop on two legs, standing on the deck and seen in side view.
function liftEye(id, s, deck, x, z) {
  const outline = [[.088, -.05], ...arc(.088, 0, Math.PI, 12).map(([u, v]) => [u, v + .045]), [-.088, -.05],
    [-.052, -.05], ...arc(.052, Math.PI, 0, 12).map(([u, v]) => [u, v + .045]), [.052, -.05]];
  const [px, py, pz] = deck.at(s * x, z, .02);
  return profile(id, outline, .038, [px - .019, py, pz], [deck.pitch, Math.PI / 2, 0], .8);
}
// Shackle ring hanging from a welded lug.
const towEye = (side, x, y, z) => [
  box(side + '-rear-tow-lug', [.108, .088, .166], [x, y + .059, z + .103], .85),
  profile(side + '-rear-tow-eye', circle(.074), .064, [x, y, z - .032], undefined, .78, [circle(.041)])];
// Round lamp in a folded sheet guard, facing aft.
const tailLamp = (side, s, [x, y, z]) => [
  cylinder(side + '-rear-light', .052, .058, .085, [x, y, z], .85, AXLE_Z),
  cylinder(side + '-rear-light-lens', .041, .041, .012, [x, y, z - .046], 1, AXLE_Z, 'accessory'),
  box(side + '-rear-light-guard', [.17, .018, .14], [x, y + .078, z - .008], .72),
  box(side + '-rear-light-guard-side', [.018, .16, .14], [x + s * .085, y + .006, z - .008], .8)];
const filler = (id, deck, x, z, r, collar) => [
  deck.disc(id + '-ring', collar, collar, .042, x, z, .021, .55),
  deck.disc(id, r, r * 1.13, .06, x, z, .056, 1.22),
  deck.panel(id + '-latch', [.05, .03, r * 1.6], x, z, .094, .81)];
// Tools lying across a plate. `place(x, h)` gives position, `turn` the rotation.
const wrench = (from, to, place, turn) => {
  const s = Math.sign(to - from), length = Math.abs(to - from) - .06;
  return [box('rear-track-wrench', [length, .034, .034], place((from + to - s * .06) / 2, .034), 1, turn, 'steel'),
    profile('rear-track-wrench-ring', circle(.072), .04, place(to, turn ? .014 : .054), turn && [turn[0] - Math.PI / 2, 0, 0], 1, [circle(.04)], 'steel')];
};

// --- M4A1 -----------------------------------------------------------------
// The lofted casting ended in a wedge. Rebuild its tail as a flat rear wall
// with a rounded rim, on the same deck line, sides and ring spacing.
const cast = {half: 1.34, base: 1.28, slope: (1.80602 - 1.59158) / (2.6045 - 1.277), wall: -2.87, rim: .09};
cast.top = z => 1.80602 + (z + 1.277) * cast.slope;
cast.corner = z => Math.min(.3, .75 * (cast.top(z) - cast.base));
const castDeck = surface((x, z) => {
  const r = cast.corner(z), d = Math.max(0, Math.abs(x) - (cast.half - r));
  return cast.top(z) - r + Math.sqrt(r * r - d * d);
}, -Math.atan(cast.slope), (x, z) => {
  const r = cast.corner(z), d = Math.max(0, Math.abs(x) - (cast.half - r));
  return -Math.sign(x) * Math.asin(d / r);
});
function castHull(node) {
  const N = 16, kept = node.vertices.slice(2 * N);
  const start = cast.wall + cast.rim;
  const ring = angle => {
    const inset = cast.rim * (1 - Math.cos(angle)), z = start - cast.rim * Math.sin(angle);
    const half = cast.half - inset, top = cast.top(start) - inset, r = cast.corner(start) - inset * .6;
    const right = arc(r, 0, Math.PI / 2, 6).map(([u, v]) => [half - r + u, top - r + v]);
    const side = [[half, cast.base], ...right];
    return [...side.map(([x, y]) => [-x, y, z]), ...side.reverse().map(([x, y]) => [x, y, z])];
  };
  const steps = [90, 72, 54, 36, 18, 0].map(d => ring(d * Math.PI / 180));
  // The wall has its own vertices so its normals do not bend around the rim.
  const vertices = [...steps[0], ...steps.flat(), ...kept];
  const rings = vertices.length / N, faces = [];
  for (let i = 1; i < N - 1; i++) faces.push([0, i, i + 1]);
  for (let k = 1; k < rings - 1; k++) for (let i = 0; i < N; i++) {
    const a = k * N + i, b = k * N + (i + 1) % N;
    faces.push([a, a + N, b + N], [a, b + N, b]);
  }
  const last = (rings - 1) * N;
  for (let i = 1; i < N - 1; i++) faces.push([last, last + i + 1, last + i]);
  return {...node, vertices, faces};
}
function m4a1(hull) {
  const M4_PITCH = -Math.atan(.14);
  const m4Deck = (x, z) => 1.952 + .14 * z;
  // Move an M4 deck part to the same place on the casting, keeping its height.
  const seat = id => {
    const n = m4Part(id), [x, y, z] = n.position;
    n.position = castDeck.at(x, z, y - m4Deck(x, z));
    const retilt = r => r && Math.abs(r[0] - M4_PITCH) < 1e-4 ? castDeck.turn(x, z) : r;
    n.rotation = retilt(n.rotation);
    if (n.child) n.child.rotation = retilt(n.child.rotation);
    return n;
  };
  const wall = (x, y, h) => [x, y, cast.wall - h];
  const parts = ['radial-engine-rear-deck', 'rear-access-seal', 'rear-deck-crossbar', 'rear-deck-inlet', 'inlet-grille-bars',
    'screen-frame', 'screen-spine', 'axe-haft', 'axe-head', 'pry-bar', 'tool-strap-forward', 'tool-strap-aft', 'pry-bar-clip'].map(seat);
  for (const [side, s] of SIDES) {
    parts.push(...['deck-access-hinge', 'fuel-filler', 'filler-ring', 'filler-latch', 'engine-frame', 'deck-latch'].map(id => seat(`${side}-${id}`)));
    // The covers reach onto the rounded edge, so their base is deeper than the M4's.
    parts.push(castDeck.panel(side + '-tail-light-seat', [.231, .07, .277], s * 1.072, -2.543, .008, .72),
      castDeck.panel(side + '-tail-light-cover', [.166, .072, .206], s * 1.072, -2.551, .074, 1.12),
      liftEye(side + '-deck-lift-eye', s, castDeck, 1.15, -2.25));
    parts.push(...['rear-mudflap', 'rear-tow-eye', 'rear-tow-lug', 'rear-door-hinge', 'door-latch'].map(id => m4Part(`${side}-${id}`)),
      m4Part('radial-engine-access-door-' + side), {...m4Part(side + '-fender-edge')},
      ...tailLamp(side, s, wall(s * 1.105, 1.385, .04)));
    // Air cleaners hang between the doors and the tracks, clear of both.
    parts.push(cylinder(side + '-rear-air-cleaner', .1, .1, .32, [s * .738, 1.07, -2.95], 1, undefined, 'accessory'),
      cylinder(side + '-air-cleaner-cap', .108, .108, .03, [s * .738, 1.225, -2.95], .8),
      box(side + '-air-cleaner-bracket', [.2, .05, .2], [s * .738, .885, -2.92], 1, undefined, 'steel'),
      cylinder(side + '-underside-exhaust', .06, .06, .2, [s * .33, 1.16, -2.94], 1, [-2.65, 0, 0], 'darkMetal'));
  }
  parts.push(m4Part('engine-door-center-seam'), m4Part('rear-exhaust-deflector'), m4Part('rear-tow-hitch'));
  // Track wrench and sledge strapped to the rear wall, shovel on the left deck.
  parts.push(...wrench(-.82, .27, (x, h) => wall(x, 1.43, h)),
    box('rear-sledge-handle', [.86, .032, .032], wall(-.5, 1.345, .034), 1, undefined, 'accessory'),
    box('rear-sledge-head', [.075, .15, .075], wall(-.935, 1.345, .04), 1, undefined, 'steel'),
    ...[-.6, .02].map((x, i) => box('rear-tool-clip-' + i, [.035, .15, .06], wall(x, 1.388, .03), .78)),
    castDeck.panel('deck-shovel-handle', [.036, .036, .62], 1.17, -1.42, .035, 1, 'accessory'),
    castDeck.panel('deck-shovel-grip', [.11, .03, .05], 1.17, -1.12, .035, 1, 'accessory'),
    castDeck.panel('deck-shovel-blade', [.2, .02, .27], 1.17, -1.86, .03, 1, 'steel'),
    castDeck.panel('deck-shovel-strap', [.1, .07, .04], 1.17, -1.45, .035, .78));
  const moved = new Set(['rear-shovel-handle', 'rear-shovel-blade', ...parts.map(p => p.id)]);
  return [...hull.filter(n => !moved.has(n.id)).map(n =>
    n.id === 'm4a1-cast-upper-hull' ? castHull(n) : n.id === 'lower-hull-tub' ? {...n, shade: .59} : n), ...parts];
}

// --- M4A2(76)W and M4A3E2 ---------------------------------------------------
// The deck falls from beneath the turret ring to the rear corner. The rear
// plate continues below the sponsons as an apron over the exhaust.
const W = {roof: 2.075, breakZ: .1, rearY: 1.635, rearZ: -2.8, footY: 1.33, footZ: -2.9, apronY: 1.05};
W.slope = (W.roof - W.rearY) / (W.breakZ - W.rearZ);
W.deckY = z => z >= W.breakZ ? W.roof : W.roof + (z - W.breakZ) * W.slope;
W.lean = (W.rearZ - W.footZ) / (W.rearY - W.footY);
const weldedDeck = surface((x, z) => W.deckY(z), -Math.atan(W.slope));
const leanAngle = Math.atan(W.lean);
const onRear = (x, y, h = 0) => [x, y + h * Math.sin(leanAngle), W.rearZ - (W.rearY - y) * W.lean - h * Math.cos(leanAngle)];
const rearPanel = (id, size, x, y, h, shade, role) => box(id, size, onRear(x, y, h), shade, [leanAngle, 0, 0], role);

// Two hinged doors of fore-and-aft slats over the engine.
function grilleDoors(deck, [front, aft], inner, outer, slats) {
  const middle = (front + aft) / 2, length = (front - aft) / Math.cos(deck.pitch);
  const nodes = [deck.panel('engine-grille-well', [2 * outer, .016, length], 0, middle, .012, 1, 'grille')];
  for (const [side, s] of SIDES) {
    const pitch = (outer - inner) / (slats + 1);
    nodes.push(repeat(side + '-grille-slats', slats, [s * pitch, 0, 0], deck.at(s * (inner + pitch), middle, .032),
      box('grille-slat', [.015, .034, length - .04], [0, 0, 0], 1.02, deck.turn(0, middle))));
    for (const [name, x] of [['inner', inner], ['outer', outer]]) nodes.push(
      deck.panel(`${side}-grille-rail-${name}`, [.042, .05, length + .03], s * x, middle, .032, .86));
    for (let i = 0; i < 5; i++) nodes.push(deck.panel(`${side}-grille-bar-${i}`, [outer - inner, .046, .03],
      s * (inner + outer) / 2, front + (aft - front) * i / 4, .034, i % 4 ? 1.1 : .86));
    for (const [i, t] of [.18, .88].entries()) nodes.push(
      deck.panel(`${side}-grille-hinge-${i}`, [.09, .045, .07], s * (outer + .045), front + (aft - front) * t, .046, .7));
    nodes.push(deck.panel(side + '-grille-handle', [.03, .03, .13], s * (inner + .06), aft + .02, .072, .7, undefined, s * .35));
  }
  return nodes;
}
const bolts = (id, deck, count, [x0, z0], [x1, z1]) => {
  const a = deck.at(x0, z0, .031), b = deck.at(x1, z1, .031);
  return repeat(id, count, b.map((v, i) => (v - a[i]) / (count - 1)), a, cylinder('deck-bolt', .014, .014, .012, [0, 0, 0], .7, deck.turn(0, z0)));
};
// Three spare shoes clamped between two uprights on the rear plate.
const spareTrack = (side, s, x) => group(side + '-spare-track-rack', onRear(s * x, 1.475), [leanAngle, 0, 0], [
  ...[-1, 1].map(k => box(`${side}-spare-rack-upright-${k < 0 ? 'a' : 'b'}`, [.036, .4, .11], [k * .228, 0, -.055], .8)),
  ...[-1, 1].map(k => box(`${side}-spare-rack-foot-${k < 0 ? 'top' : 'bottom'}`, [.42, .026, .03], [0, -k * .188, -.014], .7)),
  ...[-.125, 0, .125].flatMap((y, i) => [
    box(`${side}-spare-shoe-${i}`, [.33, .1, .07], [0, y, -.058], 1, undefined, 'trackRubber'),
    box(`${side}-spare-shoe-grouser-${i}`, [.31, .03, .026], [0, y, -.098], 1, undefined, 'steel'),
    ...[-1, 1].map(k => box(`${side}-spare-connector-${i}-${k < 0 ? 'a' : 'b'}`, [.036, .088, .082], [k * .186, y, -.06], 1, undefined, 'steel'))])]);

function weldedRear(hull, variant) {
  const a2 = variant === 'sherman_a2_76', deck = weldedDeck, panel = deck.panel;
  const cos = Math.cos(deck.pitch);
  const plate = (id, x, width, front, aft, shade) => panel(id, [width, .022, (front - aft) / cos], x, (front + aft) / 2, .014, shade);
  const parts = [
    // Low collar closing the gap between the falling deck and the turret race.
    {...cylinder('fixed-turret-ring-seat', 1.05, 1.05, .25, [0, 1.97, .08], .9), radialSegments: 64},
    panel('engine-deck-seal', [1.71, .012, 1.81 / cos], 0, -1.885, .004, .46),
    panel('rear-deck-lip', [2.66, .046, .062], 0, -2.768, .018, .76)];
  // The GM diesel deck has a narrow pair of grilles well under the bustle; the
  // Ford GAA deck a pair filling the full width between the sponsons.
  const grille = a2 ? {span: [-1.04, -2.03], inner: .03, outer: .49, slats: 12} : {span: [-1.44, -2.2], inner: .045, outer: .735, slats: 19};
  parts.push(...grilleDoors(deck, grille.span, grille.inner, grille.outer, grille.slats));
  if (a2) {
    for (const [side, s] of SIDES) parts.push(plate(side + '-engine-deck-plate', s * .686, .3, -1.0, -2.06, 1.04));
    parts.push(plate('engine-deck-rear-plate', 0, 1.67, -2.095, -2.725, 1.12));
  } else {
    parts.push(plate('engine-deck-front-plate', 0, 1.67, -1.0, -1.4, 1.04),
      ...SIDES.map(([side, s]) => plate(side + '-engine-deck-plate', s * .797, .072, -1.42, -2.22, 1.04)),
      plate('engine-deck-crossing-plate', 0, 1.67, -2.235, -2.42, 1.04),
      panel('engine-deck-crossbar', [1.65, .045, .03], 0, -2.437, .024, .8),
      plate('engine-deck-rear-plate', 0, 1.67, -2.455, -2.725, 1.12));
  }
  for (const [side, s] of SIDES) {
    parts.push(bolts(side + '-deck-bolts', deck, a2 ? 7 : 5, [s * .81, a2 ? -1.45 : -2.26], [s * .81, -2.7]));
    parts.push(...filler(side + '-fuel-filler', deck, s * .955, -1.17, .115, .18));
    if (a2) parts.push(...filler(side + '-inner-filler', deck, s * .685, -1.43, .08, .1));
    else parts.push(panel(side + '-rear-plate-grip', [.022, .03, .13], s * .765, -2.58, .04, .7));
    parts.push(liftEye(side + '-deck-lift-eye', s, deck, 1.12, a2 ? -2.36 : -2.33),
      ...tailLamp(side, s, deck.at(s * 1.215, -2.695, .066)));
  }
  if (a2) parts.push(...filler('centre-filler', deck, 0, -2.2, .08, .1));

  // Tools: wrench and sledge across the rear plate, digging tools on the right sponson.
  const yaw = a2 ? .1 : 0, across = z => (x, h) => deck.at(x, z - x * Math.tan(yaw), h + .022);
  const line = [deck.pitch, yaw, 0];
  parts.push(...wrench(-.46, .64, across(a2 ? -2.5 : -2.33), line));
  const sledge = across(a2 ? -2.655 : -2.58);
  parts.push(box('rear-sledge-handle', [.86, .032, .032], sledge(-.27, .034), 1, line, 'accessory'),
    box('rear-sledge-head', [.08, .075, .16], sledge(-.7, .04), 1, line, 'steel'));
  for (const [i, x] of [-.38, .22].entries()) parts.push(box('rear-tool-clip-' + i, [.04, .055, .06], across(a2 ? -2.5 : -2.33)(x, .03), .78, line));
  parts.push(
    panel('left-deck-shovel-blade', [.2, .02, .28], -1.2, -1.5, .022, 1, 'steel'),
    panel('left-deck-shovel-shaft', [.036, .036, .62], -1.2, -1.93, .036, 1, 'accessory'),
    panel('left-deck-shovel-grip', [.11, .03, .05], -1.2, -2.24, .036, 1, 'accessory'),
    panel('left-deck-axe-handle', [.036, .034, .66], -.98, -1.87, .034, 1, 'accessory'),
    panel('left-deck-axe-head', [.19, .055, .1], -.98, -2.22, .036, 1, 'steel'),
    panel('left-deck-mattock', [.032, .034, .5], -1.075, -1.9, .034, 1, 'steel'),
    panel('left-tool-clamp-0', [.32, .045, .036], -1.09, -1.75, .046, .78),
    panel('left-tool-clamp-1', [.32, .045, .036], -1.09, -2.08, .046, .78),
    panel('left-deck-crowbar', [.032, .032, .82], -1.23, -.62, .03, 1, 'steel'),
    ...[-.35, -.9].map((z, i) => panel('left-crowbar-clip-' + i, [.075, .05, .036], -1.23, z, .03, .78)));

  // Rear plate: apron, stowage rack, spare shoes, exhaust louvres, tow gear.
  const apron = (W.footY + .03 - W.apronY) / Math.cos(leanAngle);
  parts.push(rearPanel('rear-plate-apron', [1.66, apron, .05], 0, (W.footY + .03 + W.apronY) / 2, -.025, 1.0),
    rearPanel('rear-plate-apron-edge', [1.66, .03, .066], 0, W.apronY + .012, -.022, .7));
  for (const [i, x] of [-.6, 0, .6].entries()) parts.push(rearPanel('rear-rack-hinge-' + i, [.11, .075, .045], x, 1.598, .02, .7));
  if (a2) {
    // Folding shelf let down on its struts.
    parts.push(group('rear-stowage-shelf', onRear(0, 1.6, .035), [-.6, 0, 0], [
      box('stowage-shelf-tray', [1.46, .024, .34], [0, 0, -.18], 1.12),
      box('stowage-shelf-lip', [1.46, .075, .024], [0, .03, -.345], .85),
      ...[-1, 1].map(k => box('stowage-shelf-side-' + (k < 0 ? 'a' : 'b'), [.024, .06, .33], [k * .72, .022, -.18], .85)),
      ...[-.44, 0, .44].map((x, i) => box('stowage-shelf-rib-' + i, [.03, .026, .32], [x, .02, -.18], .95))]));
    for (const [side, s] of SIDES) parts.push(box(side + '-shelf-strut', [.026, .026, .24], [s * .64, 1.42, -3.01], .75, [-.35, 0, 0]));
  } else {
    // Folded rack: five rods between two straps.
    parts.push(rearPanel('rear-stowage-backplate', [1.36, .25, .02], 0, 1.465, .012, .82),
      repeat('rear-stowage-rods', 5, [0, .044 * Math.cos(leanAngle), .044 * Math.sin(leanAngle)], onRear(0, 1.375, .075),
        box('stowage-rod', [1.2, .02, .02], [0, 0, 0], 1.14, [leanAngle, 0, 0])));
    for (const [side, s] of SIDES) parts.push(rearPanel(side + '-stowage-strap', [.05, .27, .1], s * .545, 1.465, .05, .78),
      rearPanel(side + '-stowage-bracket', [.03, .24, .08], s * .675, 1.465, .04, .7));
  }
  for (const [side, s] of SIDES) parts.push(spareTrack(side, s, .99));

  // Exhaust louvres sit in the shadow of the apron, ahead of the lower hull plate.
  parts.push(box('exhaust-louvre-shadow', [1.58, .3, .04], [0, .915, -2.865], 1, undefined, 'grille'),
    ...SIDES.map(([side, s]) => box(side + '-exhaust-louvre-post', [.045, .31, .14], [s * .795, .92, -2.9], .78)));
  if (a2) {
    for (let i = 0; i < 7; i++) {
      const y = .79 + i * .042;
      if (i > 1) parts.push(box('exhaust-louvre-' + i, [1.55, .013, .1], [0, y, -2.92], 1.05, [-.5, 0, 0]));
      // The lowest slats stop either side of the pintle.
      else for (const [side, s] of SIDES) parts.push(box(`${side}-exhaust-louvre-${i}`, [.645, .013, .1], [s * .4525, y, -2.92], 1.05, [-.5, 0, 0]));
    }
    parts.push(box('exhaust-louvre-notch', [.27, .013, .1], [0, .858, -2.925], .75, [-.5, 0, 0]));
  } else {
    for (let i = 0; i < 3; i++) parts.push(box('exhaust-vane-' + i, [1.55, .02, .15], [0, .86 + i * .078, -2.925], 1.08, [-.6, 0, 0]));
    for (const [side, s] of SIDES) parts.push(box(side + '-exhaust-vane-divider', [.022, .24, .13], [s * .27, .935, -2.915], .72),
      cylinder(side + '-gaa-exhaust-outlet', .105, .105, .1, [s * .47, .745, -2.85], 1, AXLE_Z, 'darkMetal'),
      cylinder(side + '-gaa-exhaust-bore', .08, .08, .012, [s * .47, .745, -2.898], 1, AXLE_Z, 'grille'));
    parts.push(box('exhaust-crossover-cover', [.5, .1, .09], [0, .745, -2.85], .8));
  }
  parts.push(box('rear-lower-flange', [1.62, .04, .05], [0, .452, -2.79], .72),
    box('rear-tow-pintle-plate', [.25, .13, .04], [0, .59, -2.82], .85),
    box('rear-tow-hitch', [.09, .075, .13], [0, .575, -2.88], .78),
    profile('rear-tow-pintle-ring', circle(.052), .05, [-.025, .6, -2.94], ALONG_X, .7, [circle(.026)]));
  for (const [side, s] of SIDES) {
    parts.push(...towEye(side, s * .59, .56, -2.915));
    parts.push(box(side + '-rear-mudflap', [.49, .027, .33], [s * 1.105, 1.25, -2.945], 1.14, [-.333, 0, 0]));
    parts.push({...hull.find(n => n.id === side + '-fender-edge'), size: [.08, .045, 5.245], position: [s * 1.32, 1.308, -.2475], shade: .73});
  }

  const replaced = /^(rear-tow-hitch|diesel-.*|rear-exhaust-.*|rear-folding-.*|engine-door-center-seam|gaa-.*|(left|right)-(rear-mudflap|rear-tow-eye|fuel-filler|rear-light|rear-light-guard|fender-edge|front-deck-lifting-ring.*|rear-deck-lifting-ring.*|deck-.*|tool-clamp-.*|diesel-.*|intake-louvre-.*|rear-air-cleaner|air-cleaner-.*|gaa-.*|engine-door-handle))$/;
  const profileEdit = {
    'm4a2-large-hatch-welded-hull': n => { n.shape.outline = n.shape.outline.map(p => p[0] === .9 ? [-W.breakZ, W.roof] : p); },
    'left-side-applique-plate': applique, 'right-side-applique-plate': applique,
    'lower-hull-tub': n => { n.shade = .59; }};
  function applique(n) { n.shape.outline = n.shape.outline.flatMap(p => p[0] === .905 && p[1] === 2.075 ? [[.905, W.deckY(-.905)], [-W.breakZ, W.roof]] : [p]); }
  return [...hull.filter(n => !replaced.test(n.id)).map(n => {
    if (!profileEdit[n.id]) return n;
    const copy = structuredClone(n);
    profileEdit[n.id](copy);
    return copy;
  }), ...parts];
}

// Hitboxes for the new deck line: level roof, sloping deck and stepped sides.
function weldedPlates(plates, variant) {
  const t = .025, a = Math.atan(W.slope), find = id => plates.find(p => p.id === id) ?? fail('No plate ' + id);
  const out = [];
  const cuts = [W.breakZ, -.4, -.905, -1.285, -1.665, -2.045, -2.425, -2.905];
  for (const p of plates) {
    if (/^hull-engine-side-/.test(p.id)) continue;
    const n = structuredClone(p);
    if (p.id === 'hull-roof') { n.halfExtents[2] = (1.745 - W.breakZ) / 2; n.position[2] = (1.745 + W.breakZ) / 2; }
    if (p.id === 'hull-engine-deck') {
      const mid = [(W.roof + W.rearY) / 2, (W.breakZ + W.rearZ) / 2];
      n.halfExtents[2] = Math.hypot(W.roof - W.rearY, W.breakZ - W.rearZ) / 2;
      n.position = [0, mid[0] - t * Math.cos(a), mid[1] + t * Math.sin(a)];
      n.rotation = [-a, 0, 0];
    }
    const side = /^hull-side-(left|right)$/.exec(p.id)?.[1];
    if (side) { n.halfExtents[2] = (1.75 - W.breakZ) / 2; n.position[2] = (1.75 + W.breakZ) / 2; }
    out.push(n);
    if (side) for (let i = 0; i < cuts.length - 1; i++) {
      // The appliqué ends at the engine bulkhead, as before.
      const z = (cuts[i] + cuts[i + 1]) / 2, top = W.deckY(z), bay = i > 1;
      const like = structuredClone(bay ? find('hull-engine-side-0-' + side) : p);
      const label = side[0].toUpperCase() + side.slice(1);
      out.push({...like, id: `hull-${bay ? 'engine-side' : 'aft-side'}-${bay ? i - 2 : i}-${side}`,
        name: `Hull ${bay ? 'Engine' : 'Aft'} Side ${bay ? i - 1 : i + 1} ${label}`,
        halfExtents: [.035, (top - W.footY) / 2, (cuts[i] - cuts[i + 1]) / 2 + .005],
        position: [like.position[0], (top + W.footY) / 2, z]});
    }
    if (p.id === 'hull-rear') {
      const y = (W.footY + W.apronY) / 2;
      out.push({...n, id: 'hull-rear-apron', name: 'Rear Plate Apron', halfExtents: [.83, (W.footY - W.apronY) / 2 / Math.cos(leanAngle), .025], position: onRear(0, y, -.025)});
    }
  }
  return out;
}

// --- Files ------------------------------------------------------------------
const round = (_, v) => typeof v !== 'number' ? v : Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 || 0 : fail('Invalid geometry');
// Replace one array in the source, leaving the text of unchanged entries alone.
function rewrite(source, key, edit, indent, oneLine) {
  const open = source.indexOf('[', source.indexOf(`"${key}":`));
  const chunks = [];
  let depth = 0, quoted = false, start = 0, end = open;
  for (let i = open; ; i++) {
    const c = source[i];
    if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; continue; }
    if (c === '"') quoted = true;
    else if (c === '{' || c === '[') { if (++depth === 2) start = i; }
    else if (c === '}' || c === ']') { if (--depth === 1) chunks.push(source.slice(start, i + 1)); if (!depth) { end = i; break; } }
  }
  const before = chunks.map(c => JSON.parse(c)), text = new Map(before.map((n, i) => [JSON.stringify(n), chunks[i]]));
  const pad = ' '.repeat(indent);
  const lines = edit(before).map(n => pad + (text.get(JSON.stringify(n)) ??
    (oneLine ? JSON.stringify(n, round) : JSON.stringify(JSON.parse(JSON.stringify(n, round)), null, 2).replaceAll('\n', '\n' + pad))));
  return source.slice(0, open + 1) + '\n' + lines.join(',\n') + '\n' + ' '.repeat(indent - 2) + source.slice(end);
}
const wanted = process.argv.slice(2);
for (const [tank, edit] of [['m4a1', m4a1], ['sherman_a2_76', h => weldedRear(h, 'sherman_a2_76')], ['m4a3e2', h => weldedRear(h, 'm4a3e2')]]) {
  if (wanted.length && !wanted.includes(tank)) continue;
  const path = `src/tanks/${tank}/`;
  writeFileSync(root + path + 'model.json', rewrite(baseline(path + 'model.json'), 'hull', edit, 6, tank === 'sherman_a2_76'));
  if (tank !== 'm4a1') writeFileSync(root + path + 'tank.json', rewrite(baseline(path + 'tank.json'), 'plates', p => weldedPlates(p, tank), 6, false));
  console.log('wrote', tank);
}
