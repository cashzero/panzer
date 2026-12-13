import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BuildingInstance } from './buildings';
import { getRoadInfluence, type RoadNetwork } from './roads';
import { buildTerrainHeights, sampleTerrainHeight } from './terrainHeight';

test('mesh vertices match point samples at roads, junctions, foundations and open ground', () => {
  const network: RoadNetwork = {
    seed: 1, terrainSize: 500, junctions: [[-48, 70]],
    segments: [
      { points: [[-260, 68], [-48, 70], [145, 190]], halfWidth: 4 },
      { points: [[-48, 70], [-48, -200]], halfWidth: 6 },
      { points: [[170, -20], [170, -20]], halfWidth: 4 },
    ],
  };
  const buildings: BuildingInstance[] = [{
    id: 'barn', kind: 'barn', position: [115, 3, -157], rotation: 0.75,
    width: 16, depth: 42, height: 6, roofHeight: 2,
  }];
  const segments = 100;
  const heights = buildTerrainHeights(network, buildings, segments);
  const expected = new Float32Array((segments + 1) ** 2);
  for (let z = 0; z <= segments; z++) {
    for (let x = 0; x <= segments; x++) {
      expected[z * (segments + 1) + x] = sampleTerrainHeight(
        x * 5 - 250, z * 5 - 250, network, getRoadInfluence, buildings);
    }
  }
  assert.deepEqual(heights, expected);
});
