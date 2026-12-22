import { useRef, useMemo, useCallback, useState, useEffect, useLayoutEffect } from 'react';
import { Canvas, useFrame, useThree, ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { Terrain } from '../Terrain';
import { PlanningGroundMaterial } from '../rendering/GroundMaterial';
import { idleFrame } from '../rendering/idleFrame';
import { MAP_COLOURS, MAP_SYMBOL, symbolScale } from '../rendering/mapSymbols';
import { isPointNearAnyBuilding } from '../buildings';
import { GAME_CONFIG } from '../config';
import { useGameStore, MAP_SIZE_VALUES } from '../store';

// From directly overhead only crowns and roofs are visible. Two instanced
// draws avoid building the battle's foliage, masonry and farmyard batches.
function MapFeatures() {
  const trees = useGameStore((s) => s.worldTrees);
  const buildings = useGameStore((s) => s.buildings);
  const crowns = useRef<THREE.InstancedMesh>(null!);
  const roofs = useRef<THREE.InstancedMesh>(null!);
  useLayoutEffect(() => {
    const transform = new THREE.Object3D();
    const color = new THREE.Color();
    trees.forEach((tree, index) => {
      const radius = tree.scale * (tree.type === 'conifer' ? 2.3 : 3);
      transform.position.fromArray(tree.position);
      transform.position.y += 5 * tree.scale;
      transform.rotation.y = tree.rotation;
      transform.scale.setScalar(radius);
      transform.updateMatrix();
      crowns.current.setMatrixAt(index, transform.matrix);
      crowns.current.setColorAt(index, color.set(tree.type === 'conifer' ? '#253925' : '#405124'));
    });
    buildings.forEach((building, index) => {
      transform.position.fromArray(building.position);
      transform.position.y += building.height;
      transform.rotation.y = building.rotation;
      transform.scale.set(building.width, building.roofHeight, building.depth);
      transform.updateMatrix();
      roofs.current.setMatrixAt(index, transform.matrix);
      const roof = building.style?.roof;
      roofs.current.setColorAt(index, color.set(roof === 'slate' ? '#343434' : roof === 'thatch' ? '#655036' : '#703927'));
    });
    for (const mesh of [crowns.current, roofs.current]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }, [trees, buildings]);
  return (
    <>
      <instancedMesh ref={crowns} args={[undefined, undefined, trees.length]}>
        <icosahedronGeometry />
        <meshLambertMaterial flatShading />
      </instancedMesh>
      <instancedMesh ref={roofs} args={[undefined, undefined, buildings.length]}>
        <boxGeometry />
        <meshLambertMaterial />
      </instancedMesh>
    </>
  );
}

/* ------------------------------------------------------------------ */
/*  Unit marker: the period armour symbol, with a tick for its facing  */
/* ------------------------------------------------------------------ */

const PENCIL_BLUE = MAP_COLOURS.friendly;
const PENCIL_RED = MAP_COLOURS.enemy;

function OOBMarker({ position, rotation, color, isSelected, isPlayer }: {
  position: [number, number];
  rotation: number;
  color: string;
  isSelected: boolean;
  isPlayer?: boolean;
}) {
  const groupRef = useRef<THREE.Group>(null);

  useFrame(({ camera, size }) => {
    if (!groupRef.current) return;
    groupRef.current.scale.setScalar(Math.max(0.6, symbolScale(camera, groupRef.current.position, size.height, 16)));
  });

  const material = <meshBasicMaterial color={color} side={THREE.DoubleSide} depthTest={false} />;
  return (
    <group ref={groupRef} renderOrder={10} position={[position[0], 10, position[1]]} rotation={[-Math.PI / 2, 0, 0]}>
      <mesh geometry={MAP_SYMBOL.frame} renderOrder={10}>{material}</mesh>
      <mesh geometry={isPlayer ? MAP_SYMBOL.trackFilled : MAP_SYMBOL.track} renderOrder={10}>{material}</mesh>
      <group rotation={[0, 0, Math.PI + rotation]}>
        <mesh geometry={MAP_SYMBOL.tick} renderOrder={10}>{material}</mesh>
      </group>
      {isSelected && (
        <mesh geometry={MAP_SYMBOL.halo} renderOrder={10}>
          <meshBasicMaterial color={MAP_COLOURS.selected} side={THREE.DoubleSide} depthTest={false} />
        </mesh>
      )}
    </group>
  );
}

/* ------------------------------------------------------------------ */
/*  Map grid: lettered columns and numbered rows, eight to a side      */
/* ------------------------------------------------------------------ */

const GRID_DIVISIONS = 8;

function MapGrid({ size }: { size: number }) {
  const half = size / 2;
  const cell = size / GRID_DIVISIONS;
  const lines = useMemo(() => {
    const points: number[] = [];
    for (let i = 0; i <= GRID_DIVISIONS; i++) {
      const c = -half + i * cell;
      points.push(c, 6, -half, c, 6, half, -half, 6, c, half, 6, c);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    return geometry;
  }, [half, cell]);
  useEffect(() => () => lines.dispose(), [lines]);
  return (
    <>
      <lineSegments geometry={lines}>
        <lineBasicMaterial color="#1d2319" transparent opacity={0.55} depthTest={false} />
      </lineSegments>
      {Array.from({ length: GRID_DIVISIONS }, (_, i) => (
        <group key={i}>
          {/* Letters along the north edge, numbers down the west edge, inside the sheet. */}
          <Html position={[-half + (i + 0.5) * cell, 6, -half + cell * 0.1]} center className="map-grid-label">
            {String.fromCharCode(65 + i)}
          </Html>
          <Html position={[-half + cell * 0.08, 6, -half + (i + 0.5) * cell]} center className="map-grid-label">
            {i + 1}
          </Html>
        </group>
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ */
/*  Camera controller for the OOB mini map                            */
/* ------------------------------------------------------------------ */

function OOBMapCamera({ onReady }: { onReady: () => void }) {
  useEffect(() => idleFrame(onReady), [onReady]);
  const { camera, size, invalidate } = useThree();
  const panOffset = useRef(new THREE.Vector2(0, 0));
  const zoom = useRef(1);
  const dragging = useRef(false);
  const lastMouse = useRef<{ x: number; y: number } | null>(null);
  const mapSize = useGameStore((s) => s.mapSize);
  const halfSize = MAP_SIZE_VALUES[mapSize] / 2;

  useEffect(() => {
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY > 0 ? 1.1 : 0.9;
      zoom.current = THREE.MathUtils.clamp(zoom.current * delta, 0.2, 3);
      invalidate();
    };
    const handleMouseDown = (e: MouseEvent) => {
      if (e.button === 2) { dragging.current = true; lastMouse.current = { x: e.clientX, y: e.clientY }; }
    };
    const handleMouseUp = (e: MouseEvent) => {
      if (e.button === 2) { dragging.current = false; lastMouse.current = null; }
    };
    const handleMouseMove = (e: MouseEvent) => {
      if (dragging.current && lastMouse.current) {
        const scale = zoom.current * halfSize / 250;
        panOffset.current.x -= (e.clientX - lastMouse.current.x) * scale;
        panOffset.current.y -= (e.clientY - lastMouse.current.y) * scale;
        lastMouse.current = { x: e.clientX, y: e.clientY };
        invalidate();
      }
    };
    const handleContextMenu = (e: MouseEvent) => e.preventDefault();

    window.addEventListener('wheel', handleWheel, { passive: false });
    window.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('contextmenu', handleContextMenu);
    return () => {
      window.removeEventListener('wheel', handleWheel);
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('contextmenu', handleContextMenu);
    };
  }, [halfSize, invalidate]);

  useFrame(() => {
    // Fit the whole map in the shorter side and keep squares square.
    const h = halfSize * zoom.current;
    const aspect = size.width / Math.max(1, size.height);
    const cam = camera as THREE.OrthographicCamera;
    cam.left = -h * Math.max(1, aspect);
    cam.right = h * Math.max(1, aspect);
    cam.top = h / Math.min(1, aspect);
    cam.bottom = -h / Math.min(1, aspect);
    cam.near = 0.1;
    cam.far = 2000;
    cam.position.set(panOffset.current.x, 500, panOffset.current.y);
    cam.up.set(0, 0, -1);
    cam.lookAt(panOffset.current.x, 0, panOffset.current.y);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }, -1); // On-demand frames must update the camera before the grid labels and symbols.

  return null;
}

/* ------------------------------------------------------------------ */
/*  Click plane for placing/selecting units                           */
/* ------------------------------------------------------------------ */

function ClickPlane() {
  const mapSize = useGameStore((s) => s.mapSize);
  const half = MAP_SIZE_VALUES[mapSize];
  const buildings = useGameStore((s) => s.buildings);
  const [notice, setNotice] = useState<string | null>(null);
  const mapScale = MAP_SIZE_VALUES[mapSize] / 1000;

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 1800);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const handleClick = useCallback((e: ThreeEvent<MouseEvent>) => {
    const point = e.point;
    const x = point.x;
    const z = point.z;
    const state = useGameStore.getState();
    const oobX = x / mapScale;
    const oobZ = z / mapScale;

    if (isPointNearAnyBuilding(x, z, buildings, GAME_CONFIG.tank.collisionRadius + 2)) {
      setNotice('A building stands there. Pick open ground.');
      return;
    }

    if (state.oobPlacementMode) {
      const side = state.oobPlacementMode;
      const defaultType = side === 'enemy' ? 'tiger' : 'sherman';
      state.addOobUnit(side, defaultType, [oobX, oobZ]);
      state.setOobPlacementMode(null);
      return;
    }

    if (state.oobSelectedUnitId) {
      if (state.oobSelectedUnitId === 'player') {
        state.setOobPlayerPosition([oobX, oobZ]);
        state.setOobSelectedUnit(null);
        return;
      }
      state.updateOobUnit(state.oobSelectedUnitId, { position: [oobX, oobZ] });
      state.setOobSelectedUnit(null);
      return;
    }

    const pp = state.oobPlayerPosition;
    if (Math.hypot(x - pp[0] * mapScale, z - pp[1] * mapScale) < 30) {
      state.setOobSelectedUnit('player');
      return;
    }

    const allUnits = [...state.oobEnemies, ...state.oobAllies];
    let closestId: string | null = null;
    let closestDist = 30;
    for (const u of allUnits) {
      const d = Math.hypot(x - u.position[0] * mapScale, z - u.position[1] * mapScale);
      if (d < closestDist) { closestDist = d; closestId = u.id; }
    }
    if (closestId) {
      state.setOobSelectedUnit(closestId);
    }
  }, [buildings, mapScale]);

  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 5, 0]} onClick={handleClick}>
        <planeGeometry args={[half * 2, half * 2]} />
        <meshBasicMaterial transparent opacity={0} side={THREE.DoubleSide} />
      </mesh>
      {notice && (
        <group position={[0, 18, 0]}>
          <Html center>
            <div className="map-notice map-notice--warning">{notice}</div>
          </Html>
        </group>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/*  Main mini map component                                           */
/* ------------------------------------------------------------------ */

export function OOBMiniMap({ onReady }: { onReady: () => void }) {
  const oobEnemies = useGameStore((s) => s.oobEnemies);
  const oobAllies = useGameStore((s) => s.oobAllies);
  const playerPos = useGameStore((s) => s.oobPlayerPosition);
  const playerRotation = useGameStore((s) => s.oobPlayerRotation);
  const selectedId = useGameStore((s) => s.oobSelectedUnitId);
  const placementMode = useGameStore((s) => s.oobPlacementMode);
  const mapSize = useGameStore((s) => s.mapSize);
  const mapScale = MAP_SIZE_VALUES[mapSize] / 1000;

  const cursorStyle = placementMode ? 'crosshair' : selectedId ? 'pointer' : 'default';

  return (
    <div className="planning-map" style={{ cursor: cursorStyle }}>
      <Canvas frameloop="demand" orthographic camera={{ position: [0, 500, 0], zoom: 1 }} gl={{ antialias: true }}>
        {/* Flat, even light: a map should read, not model the ground. */}
        <hemisphereLight args={['#fbf6e6', '#8a8a70', 1.6]} />
        <directionalLight position={[100, 300, 50]} intensity={0.9} />
        <OOBMapCamera onReady={onReady} />
        <Terrain groundCover="none">
          <PlanningGroundMaterial />
        </Terrain>
        <MapFeatures />
        <MapGrid size={MAP_SIZE_VALUES[mapSize]} />
        <ClickPlane />

        <OOBMarker
          position={[playerPos[0] * mapScale, playerPos[1] * mapScale]}
          rotation={playerRotation}
          color={PENCIL_BLUE}
          isSelected={selectedId === 'player'}
          isPlayer
        />
        {oobAllies.map((u) => (
          <OOBMarker
            key={u.id}
            position={[u.position[0] * mapScale, u.position[1] * mapScale]}
            rotation={u.rotation}
            color={PENCIL_BLUE}
            isSelected={u.id === selectedId}
          />
        ))}
        {oobEnemies.map((u) => (
          <OOBMarker
            key={u.id}
            position={[u.position[0] * mapScale, u.position[1] * mapScale]}
            rotation={u.rotation}
            color={PENCIL_RED}
            isSelected={u.id === selectedId}
          />
        ))}
      </Canvas>

      <p className="planning-map__scale">{MAP_SIZE_VALUES[mapSize] / GRID_DIVISIONS} m squares. Scroll to zoom, right-drag to pan.</p>

      {placementMode && (
        <p className="map-notice">Click the map to place the {placementMode === 'enemy' ? 'enemy' : 'allied'} tank.</p>
      )}
      {!placementMode && selectedId && (
        <p className="map-notice">Click the map to move {selectedId === 'player' ? 'your tank' : 'this tank'}.</p>
      )}
    </div>
  );
}
