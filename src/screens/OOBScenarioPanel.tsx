import { useEffect, useMemo, useState } from 'react';
import { useGameStore, MAP_SIZE_VALUES } from '../store';
import { SCENARIOS, countTanks, getScenario } from '../scenarios';
import { assessForces } from '../oobGenerator';
import { getTankDef } from '../tanks/registry';

/** The preset scenarios to choose from, with the orders for the one laid out. */
export function OOBScenarioPanel() {
  const loadedId = useGameStore((s) => s.oobScenarioId);
  const loadScenario = useGameStore((s) => s.loadScenario);
  // Building a map blocks the page for seconds: say so, and start once that has been painted.
  const [pendingId, setPendingId] = useState<string | null>(null);
  const loaded = getScenario(loadedId);
  const pending = getScenario(pendingId);

  useEffect(() => {
    if (!pendingId) return;
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        loadScenario(pendingId);
        setPendingId(null);
      }, 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [pendingId, loadScenario]);
  const entries = useMemo(() => SCENARIOS.map((scenario) => ({
    scenario,
    tank: getTankDef(scenario.player.tankType).displayName,
    strength: `${countTanks(scenario.allies) + 1} v ${countTanks(scenario.enemies)}`,
    balance: assessForces(scenario.player.tankType, scenario.allies.flatMap(expand), scenario.enemies.flatMap(expand)).balance,
  })), []);

  return (
    <section className="scenarios" aria-label="Scenarios" aria-busy={pendingId !== null}>
      <div className="scenarios__list">
        {entries.map(({ scenario, tank, strength, balance }) => (
          <button key={scenario.id} type="button" className="scenario" aria-pressed={scenario.id === (pendingId ?? loadedId)}
            onClick={() => setPendingId(scenario.id)}>
            <strong>{scenario.title}</strong>
            <span>{scenario.place}, <time>{scenario.date}</time></span>
            <small>{tank} &middot; {MAP_SIZE_VALUES[scenario.mapSize] / 1000} km</small>
            <small>{strength} &middot; {balance}</small>
          </button>
        ))}
      </div>
      <p className="scenarios__situation" aria-live="polite">
        {pending ? `Drawing up the map for ${pending.place}...`
          : loaded ? loaded.situation
          : 'Pick a scenario to lay out its map and both forces. You can still change anything before you deploy.'}
      </p>
    </section>
  );
}

const expand = ({ tankType, positions }: { tankType: string; positions: unknown[] }) => positions.map(() => ({ tankType }));
