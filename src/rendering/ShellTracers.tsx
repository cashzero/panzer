import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameStore } from '../store';
import { GAME_CONFIG } from '../config';
import { createStreakPool, flushStreaks } from './streaks';

const MAX_TRACERS = 160;

interface TracerRecord {
  hx: number; hy: number; hz: number;
  dx: number; dy: number; dz: number;
  length: number;
  width: number;
  ricochet: boolean;
  phase: number;
  removedAt: number; // 0 while the shell is still in flight
}

const _color = new THREE.Color();

export function ShellTracers() {
  const cfg = GAME_CONFIG.tracers;
  const records = useRef(new Map<string, TracerRecord>());

  const pool = useMemo(() => createStreakPool(MAX_TRACERS, cfg.minPixelWidth, cfg.intensity), [cfg.intensity, cfg.minPixelWidth]);
  const { geometry, material, attrs } = pool;

  useEffect(() => () => {
    geometry.dispose();
    material.dispose();
  }, [geometry, material]);

  const tracerColor = useMemo(() => new THREE.Color(cfg.tracerColor), [cfg.tracerColor]);
  const ricochetColor = useMemo(() => new THREE.Color(cfg.ricochetColor), [cfg.ricochetColor]);

  useFrame(({ gl }) => {
    const now = Date.now();
    const map = records.current;
    const { projectiles, particles } = useGameStore.getState();

    material.uniforms.uMinPixelWidth.value = cfg.minPixelWidth * gl.getPixelRatio();

    // Anything we tracked last frame that is gone now has hit something: start its fade.
    const live = new Set<string>();
    for (const p of projectiles) live.add(p.id);
    for (const [id, rec] of map) {
      if (rec.removedAt === 0 && !live.has(id)) {
        rec.removedAt = now;
        // Close the last frame of travel, including the corner where a ricochet begins.
        const hit = particles.find(p => p.impact?.projectileId === id);
        if (hit) {
          rec.hx = hit.position.x; rec.hy = hit.position.y; rec.hz = hit.position.z;
        }
      }
      if (rec.removedAt > 0 && now - rec.removedAt >= cfg.tracerFadeTime) map.delete(id);
    }

    for (const p of projectiles) {
      const speed = p.velocity.length();
      if (speed < 1e-3) continue;
      const traveled = p.origin.distanceTo(p.position);
      const speedFactor = THREE.MathUtils.clamp(speed / cfg.referenceSpeed, 0.2, 1.4);
      let rec = map.get(p.id);
      if (!rec) {
        rec = {
          hx: 0, hy: 0, hz: 0, dx: 0, dy: 0, dz: 0, length: 0,
          width: cfg.width * THREE.MathUtils.clamp((p.caliber || 75) / 75, 0.35, 1.4),
          ricochet: !!p.ricochet,
          phase: Math.random() * Math.PI * 2,
          removedAt: 0,
        };
        map.set(p.id, rec);
      }
      rec.hx = p.position.x; rec.hy = p.position.y; rec.hz = p.position.z;
      rec.dx = p.velocity.x / speed; rec.dy = p.velocity.y / speed; rec.dz = p.velocity.z / speed;
      rec.length = Math.min(traveled, cfg.tracerLength * speedFactor * (rec.ricochet ? 1.8 : 1));
    }

    let count = 0;
    for (const rec of map.values()) {
      if (count >= MAX_TRACERS) break;
      let length = rec.length;
      let opacity = 1;
      if (rec.removedAt > 0) {
        const t = (now - rec.removedAt) / cfg.tracerFadeTime;
        length *= 1 - t;
        opacity = (1 - t) ** 2;
      }
      if (rec.ricochet) {
        // Tumbling shells flicker as the burning base turns toward and away from the viewer.
        opacity *= 0.45 + 0.35 * (0.5 + 0.5 * Math.sin(now * 0.05 + rec.phase));
      }
      const i3 = count * 3;
      attrs.head.array[i3] = rec.hx;
      attrs.head.array[i3 + 1] = rec.hy;
      attrs.head.array[i3 + 2] = rec.hz;
      attrs.tail.array[i3] = rec.hx - rec.dx * length;
      attrs.tail.array[i3 + 1] = rec.hy - rec.dy * length;
      attrs.tail.array[i3 + 2] = rec.hz - rec.dz * length;
      _color.copy(rec.ricochet ? ricochetColor : tracerColor);
      attrs.color.array[i3] = _color.r;
      attrs.color.array[i3 + 1] = _color.g;
      attrs.color.array[i3 + 2] = _color.b;
      attrs.opacity.array[count] = opacity;
      attrs.width.array[count] = rec.width;
      count++;
    }

    flushStreaks(pool, count, gl);
  }, 0.25); // Read the final positions after ProjectileManager steps the frame.

  return <mesh geometry={geometry} material={material} frustumCulled={false} renderOrder={17} />;
}
