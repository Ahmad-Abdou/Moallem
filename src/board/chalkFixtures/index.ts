import { buildFallbackChalkScene, validateAndSanitizeChalkScene } from '../../shared/chalkSceneSchema';
import type { ChalkVisualScene } from '../../shared/types';
import bubbleSortRaw from './bubbleSort.json';
import rocketLaunchRaw from './rocketLaunch.json';
import simpleCircuitRaw from './simpleCircuit.json';

export type ChalkFixtureId = 'rocket_launch' | 'simple_circuit' | 'bubble_sort';

export interface ChalkFixtureMeta {
  id: ChalkFixtureId;
  label: string;
  topic: string;
  raw: unknown;
}

export const CHALK_FIXTURES: ChalkFixtureMeta[] = [
  {
    id: 'rocket_launch',
    label: '🚀 Rocket Launch',
    topic: 'Rocket Launch — Thrust vs Gravity',
    raw: rocketLaunchRaw,
  },
  {
    id: 'simple_circuit',
    label: '⚡ Simple Circuit',
    topic: 'Simple Electric Circuit — Electron Flow',
    raw: simpleCircuitRaw,
  },
  {
    id: 'bubble_sort',
    label: '🔢 Bubble Sort',
    topic: 'Bubble Sort — Adjacent Swaps',
    raw: bubbleSortRaw,
  },
];

export function matchChalkFixtureId(topicOrPrompt: string): ChalkFixtureId | null {
  const lower = topicOrPrompt.toLowerCase();
  if (/\brocket\b|\blaunch\b|\bthrust\b/.test(lower)) return 'rocket_launch';
  if (/\bcircuit\b|\belectron\b|\bbulb\b|\bvoltage\b|\bbattery\b/.test(lower)) return 'simple_circuit';
  if (/\bbubble\s*sort\b|\bsorting\b/.test(lower)) return 'bubble_sort';
  return null;
}

export function createChalkFixtureScene(
  id: ChalkFixtureId,
  sceneId = `chalk-${id}`,
  source: 'live' | 'chat' = 'chat',
): ChalkVisualScene {
  const meta = CHALK_FIXTURES.find((f) => f.id === id) ?? CHALK_FIXTURES[0];
  const parsed = validateAndSanitizeChalkScene(meta.raw, {
    id: sceneId,
    topic: meta.topic,
    title: meta.topic,
    source,
  });
  if (parsed.ok) return parsed.scene;
  return buildFallbackChalkScene(meta.topic, sceneId, source);
}
