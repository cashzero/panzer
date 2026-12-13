import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ShaderLib, type MeshStandardMaterial, type WebGLRenderer } from 'three';
import { createMasonryPattern, type MasonryPattern } from './masonryPatterns';

test('all masonry finishes share shader source while retaining distinct pattern uniforms', () => {
  const patterns: MasonryPattern[] = ['brick', 'ashlar', 'rubble', 'tile', 'slate', 'thatch'];
  const shaders = patterns.map((pattern) => {
    const shader = { ...ShaderLib.standard, uniforms: {} } as Parameters<MeshStandardMaterial['onBeforeCompile']>[0];
    createMasonryPattern(pattern)(shader, {} as WebGLRenderer);
    return shader;
  });
  for (const shader of shaders) {
    assert.equal(shader.vertexShader, shaders[0].vertexShader);
    assert.equal(shader.fragmentShader, shaders[0].fragmentShader);
  }
  assert.deepEqual(shaders.map((shader) => shader.uniforms.masonryPattern.value), [1, 2, 3, 4, 5, 6]);
});
