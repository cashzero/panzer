import { useCallback, useEffect, useState } from 'react';
import { GameScene } from './GameScene';
import { UI } from './UI';
import { DeployLoading } from './screens/DeployLoading';
import { OOBEditor } from './screens/OOBEditor';
import { TankSelect } from './screens/TankSelect';
import { useGameStore } from './store';
import { audioManager } from './audio';
import { preloadGroundScans } from './rendering/GroundMaterial';

export default function App() {
  const gameScreen = useGameStore((s) => s.gameScreen);
  const battleId = useGameStore((s) => s.battleId);
  const battleReady = useGameStore((s) => s.battleReady);
  // Paint the map first. Give the next battle priority over the rotating
  // preview, which an immediate deployment can skip altogether.
  const [mapReady, setMapReady] = useState(false);
  const [preview, setPreview] = useState(false);
  const mapDrawn = useCallback(() => setMapReady(true), []);
  const worldPrepared = useCallback(() => setPreview(true), []);

  useEffect(() => {
    preloadGroundScans();
    audioManager.mount();
    return () => {
      audioManager.dispose();
    };
  }, []);

  let screen = null;
  if (gameScreen === 'oob-editor') {
    screen = <OOBEditor onMapReady={mapDrawn} showPreview={preview} />;
  } else if (gameScreen === 'tank-select') {
    screen = <TankSelect />;
  }

  // Keep the next deployment's WebGL context through the transition. Leaving
  // a battle still discards its entire scene, including damage and tracks.
  const playing = gameScreen === 'playing';
  const deployment = playing ? battleId : battleId + 1;
  // The loading screen stays mounted from the deploy order until the battle
  // has drawn, so it never blinks out while the scene is being built.
  const loading = gameScreen === 'deploying' || (playing && !battleReady);
  return (
    <>
      {screen}
      {(mapReady || playing) && (
        <div key={deployment} aria-hidden={!playing}
          className={playing ? 'relative w-full h-screen overflow-hidden bg-black' : 'absolute inset-0 invisible pointer-events-none'}>
          <GameScene active={playing} onPrepared={worldPrepared} />
          {playing && <UI />}
        </div>
      )}
      <DeployLoading active={loading} />
    </>
  );
}
