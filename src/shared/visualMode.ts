import type { PreferredVisualMode } from './types';

/**
 * Step id meaning "nothing drawn yet": a board created for a voice walkthrough stays
 * blank under this step until the tutor starts narrating its first part.
 */
export const BOARD_HOLD_STEP_ID = '__hold__';

/** A concrete rendering mode (never 'auto'). */
export type ConcreteVisualMode = Exclude<PreferredVisualMode, 'auto'>;

/** The only board mode the app uses for now (see chooseVisualMode). */
export const ACTIVE_VISUAL_MODE: ConcreteVisualMode = 'whiteboard';

const CONCRETE_MODES = new Set<ConcreteVisualMode>([
  'whiteboard',
  'chalk_scene',
  'structured',
  'simulation',
]);

export function isConcreteVisualMode(value: unknown): value is ConcreteVisualMode {
  return typeof value === 'string' && CONCRETE_MODES.has(value as ConcreteVisualMode);
}

/**
 * Picks a rendering mode for 'auto' from what the tutor is about to explain.
 * Order matters: the first matching rule wins, and the whiteboard is the fallback
 * because it handles curves, circuits, arrays and vectors best.
 *
 * - simulation: the student should poke at a running system (pendulum, projectile…)
 * - structured: comparisons, code, architectures, summaries (cards/code/diagram steps)
 * - chalk_scene: a short animated story where objects move along paths over time
 * - whiteboard: everything else (math, circuits, algorithms on arrays, vectors)
 */
export function resolveAutoVisualMode(topic: string, prompt = ''): ConcreteVisualMode {
  const text = `${topic} ${prompt}`.toLowerCase();

  if (
    /\b(simulat\w*|sandbox|playground|interactive (demo|experiment)|pendulum|projectile|spring[- ]mass|collisions?|bouncing|particle system|game of life|predator[- ]prey)\b/.test(
      text,
    )
  ) {
    return 'simulation';
  }

  if (
    /\b(compare|comparison|versus|vs\.?|difference between|pros and cons|trade-?offs?|cheat ?sheet|code|snippet|syntax|implement\w*|function|class|sql|query|api|architecture|microservices?|protocol|handshake|request lifecycle|stack trace|pseudo-?code)\b/.test(
      text,
    )
  ) {
    return 'structured';
  }

  if (
    /\b(rocket|launch|orbit\w*|planets?|solar system|journey|story|timeline|history of|life ?cycle|water cycle|photosynthesis|digestion|migration|evolution|blood flow|heart pumps?|tectonic|volcano)\b/.test(
      text,
    )
  ) {
    return 'chalk_scene';
  }

  return 'whiteboard';
}

/**
 * Final mode for a request. The student's saved setting always wins when it is not
 * 'auto'. With 'auto', an explicit concrete hint (e.g. the voice tutor asked for a
 * simulation) is used, otherwise the topic heuristic decides.
 */
export function chooseVisualMode(
  preferred: PreferredVisualMode,
  hint: unknown,
  topic: string,
  prompt = '',
): ConcreteVisualMode {
  // One board mode for now: every feature is built once, on the whiteboard.
  // (The other renderers stay in the code base but are never chosen.)
  void preferred;
  void hint;
  void topic;
  void prompt;
  return ACTIVE_VISUAL_MODE;
}
