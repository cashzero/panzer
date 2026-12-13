import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BufferGeometry, Color, Float32BufferAttribute, Matrix4 } from 'three';
import { mergeStaticEntries } from './staticMerge';

function triangle() {
  return new BufferGeometry().setAttribute('position',
    new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
}

test('mixed batches keep authored normals and compute mirrored normals in their own range', () => {
  const first = triangle().setIndex([0, 1, 2]);
  first.setAttribute('normal', new Float32BufferAttribute([1, 0, 0, 1, 0, 0, 1, 0, 0], 3));
  first.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
  const second = triangle();
  second.setAttribute('color', new Float32BufferAttribute([1, 0.5, 1, 1, 1, 1, 1, 1, 1], 3));
  const merged = mergeStaticEntries([
    { geometry: first, matrix: new Matrix4() },
    { geometry: new BufferGeometry(), matrix: new Matrix4() },
    { geometry: second, matrix: new Matrix4().makeScale(-1, 1, 1), color: new Color(1, 0.5, 0), vertexColors: true },
  ], true)!;
  assert.deepEqual([...merged.index!.array], [0, 1, 2, 3, 5, 4]);
  assert.equal(merged.attributes.normal.getX(2), 1);
  assert.equal(merged.attributes.normal.getZ(3), 1);
  assert.equal(merged.attributes.color.getY(3), 0.25);
  assert.equal(merged.attributes.uv.getY(2), 1);
  assert.equal(merged.attributes.uv.getY(5), 0);
  assert.equal(merged.boundingBox!.min.x, -1);
});

test('rebased indices stay wide when the merged batch crosses 65535 vertices', () => {
  const large = new BufferGeometry();
  large.setAttribute('position', new Float32BufferAttribute(new Float32Array(65535 * 3), 3));
  large.setIndex([0, 1, 2]);
  const merged = mergeStaticEntries([large, triangle()].map(geometry => ({ geometry, matrix: new Matrix4() })), false)!;
  assert.deepEqual([...merged.index!.array], [0, 1, 2, 65535, 65536, 65537]);
  assert.equal(merged.attributes.color, undefined);
  assert.equal(mergeStaticEntries([], true), null);
});
