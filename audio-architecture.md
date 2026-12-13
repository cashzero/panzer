# Audio Architecture

## Current state

- `src/audio.ts` is the single entry point for runtime audio.
- The manager owns Web Audio unlock/lifecycle and now boots a layered player-engine backend built from looped buffers.
- Gameplay code only emits events and telemetry; it does not build sounds directly anymore.
- Engines blend two motor loops, track clatter and transmission whine. Vehicle weight sets the pitch range. Web Audio ramps change pitch, filters and gain independently of frame rate.
- Shots layer a sharp onset, a low pulse and field reflections. Rapid fire uses a shorter mechanical return. The gunner view rolls off high frequencies.
- `src/audioField.ts` holds the battlefield sound field used by the backend: propagation (speed-of-sound delay, air-absorption low-pass), AI engine voices, shell fly-bys, turret traverse machinery, the reload clank and the ambience bed.
- All sound, including close blasts and interior hits, passes through the master compressor with output headroom. Each battle gets a separate effects bus that fades out on exit.
- Delayed impacts release their nodes on the last source's `ended` event so travel time and suspended playback cannot truncate a sound.

## Runtime pieces

- `audioManager.mount()` / `audioManager.dispose()` handle browser unlock listeners and `AudioContext` lifetime.
- `audioManager.replaceBackend()` still lets us swap the current backend without rewriting gameplay callsites.
- `audioManager.setListenerPose()` receives camera position/orientation and current view mode.
- `audioManager.syncPlayerEngine()` receives player engine telemetry every frame.
- `audioManager.playShot()`, `audioManager.playImpact()`, and `audioManager.playExplosion()` are the one-shot event surface; they are delayed and filtered by distance from the listener.
- `audioManager.playFlyby()` and `audioManager.playReload()` add the shell passing close and the breech closing.
- `audioManager.syncVehicles()` receives every other tank's engine telemetry each frame; `audioManager.setBattleActive()` switches battle sound on and off; `audioManager.getListenerPosition()` serves fly-by checks.

## Integration points

- `src/App.tsx` mounts the audio manager once for the app lifecycle.
- `src/GameScene.tsx` (`AudioSync`) feeds listener pose, player engine and turret telemetry, other tanks' engines, the reload completing, and battle on/off.
- `src/ProjectileManager.tsx` sends the closest point and direction of each near pass for a moving 3D sound.
- `src/firing.ts`, `src/EnemyAI.tsx`, and `src/AllyAI.tsx` emit gunfire events.
- `src/store.ts` emits impact and destruction events.

## Rebuild plan

- Replace the generated loop backend with recorded samples if we want more authentic tank timbre later.
- Keep iterating on the player engine layers: idle rumble, load, track clatter, transmission whine.
- Replace the generated transient shot/impact/explosion layers with recorded or hybrid sample banks when we want more authentic battlefield timbre.
- Keep gameplay modules event-driven so audio iteration stays isolated from combat and physics code.
