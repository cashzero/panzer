import * as THREE from 'three';

// One direction drives the visible sun, reflections, direct shadows and the
// aerial-perspective glow. About 26 degrees up: long enough shadows to model
// hulls and terrain relief.
export const SUN_DIRECTION = new THREE.Vector3(-0.75, 0.43, -0.42).normalize();

// The sun's colour and strength as the directional light, shared with shaders
// that add sunlight by hand (light passing through foliage).
export const SUN_COLOR = new THREE.Color('#ffe6c5');
export const SUN_INTENSITY = 4.45;
