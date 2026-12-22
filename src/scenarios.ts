import type { MapSize } from './store';

/**
 * Preset scenarios: battles laid out by hand on a fixed map, each after a
 * real action and scaled down to a handful of tanks. The ground is the
 * generated world for `seed`, picked because it suits the action; it is not
 * a survey of the real place. Every vehicle was in service by the date.
 *
 * Positions depend on what the seed generates: after a change to the roads,
 * buildings or woods, check that no tank has been moved off its mark
 * (`loadScenario` puts any that stands in a house or a wood beside it).
 */
export interface ScenarioGroup {
  tankType: string;
  /** Camouflage scheme id; the tank's default when unset. */
  camouflage?: string;
  /** Compass heading in degrees: 0 is north, the top of the map, and 90 east. */
  heading: number;
  /** World metres, x east and z south, one tank each. */
  positions: [number, number][];
  /** Allies only: false for tanks that fight on their own. */
  wingman?: boolean;
}

export interface Scenario {
  id: string;
  title: string;
  place: string;
  date: string;
  /** What the player needs to know: who is where, and the job. */
  situation: string;
  mapSize: MapSize;
  seed: number;
  player: { tankType: string; heading: number; position: [number, number] };
  allies: ScenarioGroup[];
  enemies: ScenarioGroup[];
}

/** Easiest first, by the odds the panel shows. */
export const SCENARIOS: Scenario[] = [
  {
    // 2nd Armored Division, Operation Cobra: four Mark IVs and a
    // self-propelled gun held a roadblock short of the village.
    id: 'saint-gilles',
    title: 'Breakout',
    place: 'Saint-Gilles, Normandy',
    date: '26 July 1944',
    situation: 'The bombing has torn the German line open. Four Panzer IVs and an assault gun still bar the road south, short of the Saint-Gilles crossroads. Clear them off it.',
    mapSize: 'medium',
    seed: 19440726,
    player: { tankType: 'm4a1', heading: 180, position: [80, -760] },
    allies: [
      { tankType: 'm4a1', heading: 180, positions: [[45, -790], [115, -790], [80, -825]] },
      { tankType: 'm4a1', heading: 180, positions: [[-190, -760], [-230, -785]], wingman: false },
    ],
    enemies: [
      { tankType: 'panzer4', camouflage: 'dreifarben', heading: 0, positions: [[-150, -190], [15, -225], [140, -235], [270, -205]] },
      { tankType: 'stug3g', camouflage: 'dreifarben', heading: 0, positions: [[62, -195]] },
    ],
  },
  {
    // 1st Battalion, 46th Guards Tank Brigade, in lend-lease "Emchas".
    id: 'veszprem',
    title: 'Road to Vienna',
    place: 'Veszpr\u00e9m, Hungary',
    date: '23 March 1945',
    situation: 'Your battalion of lend-lease Shermans is racing west for Veszpr\u00e9m when a German tank column appears on the same road. Your long 76 mm guns go through a Panther from the side, seldom from the front. Hit them before they can deploy.',
    mapSize: 'large',
    seed: 19450323,
    player: { tankType: 'sherman_a2_76', heading: 270, position: [540, -250] },
    allies: [
      { tankType: 'sherman_a2_76', heading: 270, positions: [[575, -210], [575, -290], [610, -250]] },
      { tankType: 'sherman_a2_76', heading: 270, positions: [[480, 40], [515, 75]], wingman: false },
    ],
    enemies: [
      { tankType: 'panther_a', camouflage: 'hinterhalt', heading: 90, positions: [[-520, -330], [-565, -330], [-610, -330], [-655, -330]] },
      { tankType: 'panzer4', camouflage: 'dreifarben', heading: 90, positions: [[-700, -330], [-745, -330]] },
      { tankType: 'stug3g', camouflage: 'dreifarben', heading: 90, positions: [[-790, -330], [-835, -330]] },
    ],
  },
  {
    // 899th Tank Destroyer Battalion against Panzer Lehr's counter-attack.
    id: 'le-dezert',
    title: 'Hedgerow ambush',
    place: 'Le D\u00e9zert, Normandy',
    date: '11 July 1944',
    situation: 'Panzer Lehr has broken through in the night. Its Panthers are coming north through the hedgerows at the Shermans in front of the village, and your tank destroyers lie on their flank. Your armour stops nothing: fire into their sides, then move.',
    mapSize: 'medium',
    seed: 19440711,
    player: { tankType: 'm10', heading: 235, position: [760, 330] },
    allies: [
      { tankType: 'm10', heading: 235, positions: [[750, 285], [785, 375]] },
      { tankType: 'sherman', heading: 170, positions: [[330, -60], [370, -80], [410, -60]], wingman: false },
    ],
    enemies: [
      { tankType: 'panther_a', camouflage: 'dreifarben', heading: 0, positions: [[380, 790], [420, 810], [460, 795], [500, 815]] },
    ],
  },
  {
    // Captain Lamison, C Company, 37th Tank Battalion: four Shermans beat
    // eight Panthers to a ridge west of Bezange-la-Petite.
    id: 'arracourt',
    title: 'Race for the ridge',
    place: 'Arracourt, Lorraine',
    date: '19 September 1944',
    situation: 'The Panthers have turned away from Lezey and are crossing your front to the north-east. You have reached the ridge first with four Shermans. Hit their flanks, drop behind the crest, and come up again somewhere else.',
    mapSize: 'medium',
    seed: 19440919,
    player: { tankType: 'sherman', heading: 35, position: [370, 440] },
    allies: [
      { tankType: 'sherman', heading: 35, positions: [[335, 420], [405, 465], [440, 490]] },
      { tankType: 'sherman', heading: 80, positions: [[20, 40], [30, 80]], wingman: false },
    ],
    enemies: [
      { tankType: 'panther_a', camouflage: 'dreifarben', heading: 270, positions: [[620, 40], [665, 45], [710, 40], [755, 50], [800, 45]] },
    ],
  },
  {
    // 29th Tank Corps against the Leibstandarte below Hill 252.2, where
    // Ribbentrop's company stood with its last seven Panzer IVs.
    id: 'prokhorovka',
    title: 'The corridor',
    place: 'Prokhorovka, Kursk salient',
    date: '12 July 1943',
    situation: 'Seven Panzer IVs and two assault guns hold the south end of an open corridor between two woods. Front to front, neither side gets through easily: your slope turns their shells until they are close, and their hulls stop yours. Cross the fields fast and win the flanks.',
    mapSize: 'large',
    seed: 19430712,
    player: { tankType: 't34', heading: 180, position: [800, 400] },
    allies: [
      { tankType: 't34', heading: 180, positions: [[760, 375], [840, 375], [880, 350]] },
      { tankType: 't34', heading: 180, positions: [[620, 400], [655, 380]], wingman: false },
    ],
    enemies: [
      { tankType: 'panzer4', camouflage: 'dunkelgelb', heading: 0, positions: [[630, 1290], [670, 1310], [770, 1350], [810, 1360], [850, 1350], [930, 1310], [970, 1290]] },
      { tankType: 'stug3g', camouflage: 'dunkelgelb', heading: 0, positions: [[720, 1360], [890, 1360]] },
    ],
  },
  {
    // Lieutenant Semyon Konovalov's KV-1, left behind with a fuel fault.
    id: 'nizhnemityakin',
    title: 'Left behind',
    place: 'Nizhnemityakin, Don steppe',
    date: '13 July 1942',
    situation: 'Your KV-1 broke down and the brigade has gone on without you. Panzer IIIs are coming down the road from the north-east, light tanks on their flank, and they do not know you are here. Only your sides are weak: keep your front to them.',
    mapSize: 'medium',
    seed: 19420713,
    player: { tankType: 'kv1', heading: 50, position: [-80, 128] },
    allies: [],
    enemies: [
      { tankType: 'panzer3', heading: 230, positions: [[470, -354], [505, -381], [540, -408]] },
      { tankType: 'panzer2', heading: 230, positions: [[572, -433], [530, -345], [565, -370]] },
    ],
  },
];

export function getScenario(id: string | null): Scenario | undefined {
  return SCENARIOS.find((scenario) => scenario.id === id);
}

/** Tanks in a side's groups. */
export function countTanks(groups: ScenarioGroup[]): number {
  return groups.reduce((sum, group) => sum + group.positions.length, 0);
}

/** A compass heading as a hull rotation, where 0 faces +Z (south). */
export function headingToRotation(heading: number): number {
  return Math.PI - (heading * Math.PI) / 180;
}
