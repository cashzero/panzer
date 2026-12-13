import * as THREE from 'three';
import { mergeStaticEntries, type MergeEntry } from '../../rendering/staticMerge';
import type { Vec3 } from './types';

export type CrewPose = 'standing' | 'seated' | 'leaning';
export const NECK_HEIGHT = 0.556;
export const BREATH_SCALE = 0.008;

// Three rigid pieces share one palette per pose. Dimensions are local to
// the hip or neck joint, with the face looking down +Z.
class Part {
  private entries: MergeEntry[] = [];

  private add(geometry: THREE.BufferGeometry, color: string, position: Vec3, scale: Vec3, q = new THREE.Quaternion()) {
    const matrix = new THREE.Matrix4().compose(new THREE.Vector3(...position), q, new THREE.Vector3(...scale));
    this.entries.push({geometry, matrix, color: new THREE.Color(color)});
  }

  box(color: string, at: Vec3, size: Vec3, rotation: Vec3 = [0, 0, 0]) {
    this.add(new THREE.BoxGeometry(), color, at, size, new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)));
  }

  oval(color: string, at: Vec3, radii: Vec3) {
    this.add(new THREE.SphereGeometry(1, 10, 7), color, at, radii);
  }

  // Stack elliptical cross sections to shape the jaw, jacket and helmet.
  profile(color: string, rows: [y: number, rx: number, rz: number, z?: number][], sides = 12) {
    const positions: number[] = [], indices: number[] = [];
    rows.forEach(([y, rx, rz, z = 0], row) => {
      for (let i = 0; i < sides; i++) {
        const a = 2 * Math.PI * i / sides;
        positions.push(rx * Math.sin(a), y, z + rz * Math.cos(a));
        if (row === 0) continue;
        const p = (row - 1) * sides + i, next = (row - 1) * sides + (i + 1) % sides;
        indices.push(p, next, p + sides, next, next + sides, p + sides);
      }
    });
    const end = (rows.length - 1) * sides;
    for (let i = 1; i < sides - 1; i++) indices.push(0, i + 1, i, end, end + i, end + i + 1);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    this.add(geometry, color, [0, 0, 0], [1, 1, 1]);
  }

  link(color: string, a: Vec3, b: Vec3, r: number, tip = r) {
    const start = new THREE.Vector3(...a), delta = new THREE.Vector3(...b).sub(start);
    const midpoint = start.addScaledVector(delta, 0.5);
    const length = delta.length();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
    this.add(new THREE.CylinderGeometry(tip, r, length, 9), color, midpoint.toArray(), [1, 1, 1], q);
  }

  finish() {
    const merged = mergeStaticEntries(this.entries, true)!;
    for (const entry of this.entries) entry.geometry.dispose();
    return merged;
  }
}

const leather = '#493527', webbing = '#a0956b', canvas = '#776d4a', rubber = '#292823';

function head(pose: CrewPose) {
  const part = new Part();
  const skin = pose === 'standing' ? '#cf9067' : pose === 'leaning' ? '#b47752' : '#da9f78';
  const helmet = pose === 'leaning' ? '#656644' : '#585c36';
  part.profile(skin, [[0.026, 0.041, 0.045, 0.042], [0.063, 0.077, 0.082, 0.014],
    [0.13, 0.091, 0.097, 0.007], [0.193, 0.087, 0.096], [0.225, 0.067, 0.07]]);
  part.oval('#53372a', [0, 0.124, -0.042], [0.093, 0.083, 0.067]);
  part.link(skin, [0, 0.145, 0.093], [0, 0.098, 0.117], 0.009, 0.016);
  part.box('#834f3b', [0, 0.074, 0.098], [0.046, 0.005, 0.006]);
  for (const s of [-1, 1]) {
    part.box('#412d20', [s * 0.038, 0.144, 0.097], [0.048, 0.01, 0.01], [0, s * 0.39, s * 0.08]);
    part.box('#30251e', [s * 0.036, 0.129, 0.099], [0.025, 0.008, 0.007], [0, s * 0.39, 0]);
    part.link(leather, [s * 0.091, 0.14, 0.01], [s * 0.048, 0.037, 0.056], 0.009);
    part.link(rubber, [s * 0.083, 0.108, -0.008], [s * 0.115, 0.108, -0.008], 0.052, 0.046);
    part.link('#514b39', [s * 0.112, 0.108, -0.008], [s * 0.123, 0.108, -0.008], 0.035, 0.031);
  }
  part.link(leather, [-0.049, 0.037, 0.056], [0.049, 0.037, 0.056], 0.009);
  part.profile('#393c25', [[0.158, 0.143, 0.167, 0.009], [0.168, 0.144, 0.168, 0.009]], 16);
  part.profile(helmet, [[0.167, 0.144, 0.168, 0.009], [0.186, 0.129, 0.145],
    [0.24, 0.121, 0.137], [0.282, 0.096, 0.115], [0.304, 0.059, 0.072], [0.312, 0.022, 0.03]], 16);
  part.profile(pose === 'standing' ? leather : canvas, [[0.193, 0.13, 0.147], [0.214, 0.127, 0.144]], 16);
  if (pose === 'standing') {
    for (const s of [-1, 1]) {
      part.oval(rubber, [s * 0.054, 0.218, 0.131], [0.059, 0.041, 0.026]);
      part.oval('#566765', [s * 0.054, 0.219, 0.143], [0.049, 0.031, 0.019]);
      part.box('#a7b5a0', [s * 0.054, 0.23, 0.161], [0.046, 0.005, 0.004]);
    }
  }
  return part.finish();
}

function uniform(pose: CrewPose) {
  const part = new Part();
  const cloth = pose === 'standing' ? '#89825e' : pose === 'leaning' ? '#686940' : '#77664b';
  part.profile(cloth, [[0.015, 0.151, 0.117], [0.11, 0.142, 0.108], [0.158, 0.163, 0.124],
    [0.34, 0.172, 0.132], [0.439, 0.199, 0.115], [0.486, 0.17, 0.093], [0.511, 0.074, 0.078]]);
  part.profile(canvas, [[0.072, 0.157, 0.122], [0.126, 0.155, 0.119]]);
  part.box('#b6a173', [0, 0.099, 0.122], [0.061, 0.043, 0.014]);
  part.box(canvas, [0, 0.289, 0.131], [0.014, 0.288, 0.009]);
  part.link('#ae754e', [0, 0.51, 0], [0, 0.666, 0], 0.067, 0.059);
  part.profile('#5a593b', [[0.477, 0.11, 0.095], [0.551, 0.09, 0.085]]);
  for (const s of [-1, 1]) {
    part.box(canvas, [s * 0.084, 0.308, 0.115], [0.096, 0.104, 0.022], [0, s * 0.35, 0]);
    part.box(webbing, [s * 0.084, 0.35, 0.124], [0.102, 0.027, 0.021], [0, s * 0.35, 0]);
    part.box(webbing, [s * 0.119, 0.475, 0.001], [0.047, 0.041, 0.183], [0, 0, -s * 0.19]);
    part.box(webbing, [s * 0.119, 0.433, 0.09], [0.046, 0.105, 0.022], [0.03, s * 0.42, 0]);
    part.box(webbing, [s * 0.073, 0.28, -0.109], [0.045, 0.36, 0.019], [0, 0, -s * 0.27]);
    part.box(canvas, [s * 0.142, 0.104, 0.064], [0.071, 0.11, 0.078], [0, s * 0.65, 0]);

    const listening = pose === 'standing' && s < 0;
    const shoulder: Vec3 = [s * (pose === 'standing' ? 0.17 : 0.14), 0.426, 0];
    const elbowWidth = pose === 'standing' ? 0.202 : pose === 'leaning' ? 0.123 : 0.142;
    const elbow: Vec3 = listening ? [-0.26, 0.398, 0.228] : [s * elbowWidth, 0.209, pose === 'leaning' ? 0.083 : 0.059];
    const wrist: Vec3 = listening ? [-0.155, 0.615, 0.056] : pose === 'standing' ? [0.034, 0.311, 0.211] :
      pose === 'seated' && s > 0 ? [0.046, 0.299, 0.235] : [s * 0.092, 0.134 + s * 0.026, 0.309];
    part.oval(cloth, shoulder, [0.066, 0.077, 0.082]);
    part.link(cloth, shoulder, elbow, 0.066, 0.061);
    part.oval(cloth, elbow, [0.067, 0.066, 0.067]);
    part.link(cloth, elbow, wrist, 0.069, 0.048);
    const cuff = new THREE.Vector3(...wrist).lerp(new THREE.Vector3(...elbow), 0.155);
    part.link(canvas, cuff.toArray(), wrist, 0.054, 0.047);
    const hand = new THREE.Vector3(...wrist).lerp(new THREE.Vector3(...elbow), -0.21);
    part.oval(leather, hand.toArray(), listening ? [0.045, 0.078, 0.049] : [0.052, 0.044, 0.073]);
    part.oval('#60462f', [hand.x - s * 0.035, hand.y + 0.017, hand.z], [0.022, 0.029, 0.041]);
  }
  return part.finish();
}

function trousers(pose: CrewPose) {
  const part = new Part();
  const standing = pose === 'standing', cloth = '#535536';
  part.oval(cloth, [0, 0.01, 0], [0.159, 0.104, 0.112]);
  for (const s of [-1, 1]) {
    const knee: Vec3 = standing ? [s * 0.128, -0.415, 0.068 + s * 0.054] : [s * 0.098, -0.07, 0.306];
    const ankle: Vec3 = standing ? [s * 0.137, -0.842, s * 0.074] : [s * 0.105, -0.505, 0.213];
    part.link(cloth, [s * 0.074, 0, 0], knee, 0.093, 0.072);
    part.oval(cloth, knee, [0.073, 0.074, 0.077]);
    part.link(cloth, knee, ankle, 0.074, 0.049);
    part.link(leather, ankle, [ankle[0], ankle[1] + 0.156, ankle[2] + 0.02], 0.058, 0.065);
    part.oval(leather, [ankle[0], ankle[1] - 0.019, ankle[2] + 0.061], [0.062, 0.058, 0.131]);
    part.box(rubber, [ankle[0], ankle[1] - 0.07, ankle[2] + 0.06], [0.117, 0.022, 0.245]);
  }
  return part.finish();
}

interface Figure {head: THREE.BufferGeometry; jacket: THREE.BufferGeometry; legs: THREE.BufferGeometry}
const figures = new Map<CrewPose, Figure>();

export function crewGeometry(pose: CrewPose) {
  let figure = figures.get(pose);
  if (!figure) {
    figure = {head: head(pose), jacket: uniform(pose), legs: trousers(pose)};
    figures.set(pose, figure);
  }
  return figure;
}
