import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import * as THREE from 'three';
import { BREATH_SCALE, crewGeometry, NECK_HEIGHT, type CrewPose } from './crewGeometry';

const uniformMaterial = new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.89, flatShading: true});
const position = new THREE.Vector3();

/** Figures inherit the tank's suspension and turret transform. Only the upper
 * body moves relative to the hips, keeping boots and seated poses anchored. */
export function CrewMember({pose, phase}: {pose: CrewPose; phase: number}) {
  const figure = crewGeometry(pose);
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const head = useRef<THREE.Group>(null);
  const lean = pose === 'leaning' ? 0.225 : pose === 'seated' ? 0.12 : 0.035;
  const tilt = pose === 'leaning' ? -0.094 : pose === 'seated' ? 0.068 : 0;

  useFrame(({camera, clock}) => {
    const group = root.current!, torso = body.current!, neck = head.current!;
    group.getWorldPosition(position);
    if (camera instanceof THREE.PerspectiveCamera) {
      const distance = camera.position.distanceTo(position) * Math.tan(camera.fov * Math.PI / 360)
        / (camera.zoom * Math.tan(Math.PI / 6));
      group.visible = distance < (group.visible ? 100 : 85);
      if (!group.visible) return;
    } else group.visible = true;

    const t = clock.elapsedTime;
    const breath = Math.sin(t * 1.63 + phase);
    // Counter-lean slightly with the ride. These are the world heights of the
    // local forward and lateral axes, independent of the turret's heading.
    const axes = group.matrixWorld.elements;
    torso.rotation.x = lean + 0.011 * breath + THREE.MathUtils.clamp(axes[9] * 0.34, -0.07, 0.07);
    const lateral = pose === 'standing' ? 0.055 : 0.022;
    torso.rotation.z = tilt - THREE.MathUtils.clamp(axes[1] * 0.34, -lateral, lateral);
    torso.scale.y = 1 + BREATH_SCALE * breath;
    const glance = Math.tanh(1.9 * Math.sin(t * 0.64 + phase) + 0.6 * Math.sin(t * 1.35 + phase));
    neck.rotation.y = pose === 'standing' ? -0.13 + glance * 0.16 : (pose === 'leaning' ? 0.22 : 0) + glance * 0.39;
    const pitch = pose === 'standing' ? -0.06 : pose === 'leaning' ? -0.1 : -0.24;
    neck.rotation.x = pitch + 0.046 * Math.sin(t * 0.95 + phase);
  });

  // All tanks reuse the three immutable geometry sets and one material.
  return <group ref={root} dispose={null}>
    <mesh geometry={figure.legs} material={uniformMaterial} castShadow receiveShadow />
    <group ref={body} rotation={[lean, 0, tilt]}>
      <mesh geometry={figure.jacket} material={uniformMaterial} castShadow receiveShadow />
      <group ref={head} position={[0, NECK_HEIGHT, 0]}>
        <mesh geometry={figure.head} material={uniformMaterial} castShadow receiveShadow />
      </group>
    </group>
  </group>;
}
