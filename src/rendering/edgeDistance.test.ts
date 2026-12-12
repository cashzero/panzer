import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BufferGeometry, Float32BufferAttribute, Matrix4, PlaneGeometry } from 'three';
import { attachEdgeDistances } from './edgeDistance';
import { mergeStaticEntries } from './staticMerge';

function surface(points: number[]) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  return { geometry, matrix: new Matrix4() };
}

test('lighting bevel ignores an internal diagonal and measures in merged space', () => {
  const plane = surface([0,0,0, 1,0,0, 0,1,0,  1,0,0, 1,1,0, 0,1,0]);
  plane.matrix.makeScale(2, 3, 1);
  const geometry = mergeStaticEntries([plane], false)!;
  attachEdgeDistances(geometry, [plane]);
  const edges = geometry.getAttribute('edgeDistance');
  // The shared edge sits opposite vertex 0 in face A, vertex 1 in B.
  assert.deepEqual([0,1,2].map(i => edges.getX(i)), [1,1,1]);
  assert.deepEqual([3,4,5].map(i => edges.getY(i)), [1,1,1]);
  assert.deepEqual([0,1,2].map(i => edges.getY(i)), [0,2,0]);
  assert.deepEqual([0,1,2].map(i => edges.getZ(i)), [0,0,3]);
});

test('hard folds survive batching after indexed and degenerate parts', () => {
  const parts = [
    { geometry: new PlaneGeometry(), matrix: new Matrix4() },
    surface([0,0,0, 0,0,0, 0,0,0]),
    surface([0,0,0, 1,0,0, 0,1,0,  1,0,0, 0,0,0, 0,0,2]),
  ];
  const geometry = mergeStaticEntries(parts, false)!;
  attachEdgeDistances(geometry, parts);
  const edges = geometry.getAttribute('edgeDistance');
  assert.equal(edges.count, geometry.attributes.position.count);
  assert.ok(edges.array.slice(0, 7 * 3).every(x => x === 1));
  assert.deepEqual([7,8,9,10,11,12].map(i => edges.getZ(i)), [0,0,1,0,0,2]);
});
