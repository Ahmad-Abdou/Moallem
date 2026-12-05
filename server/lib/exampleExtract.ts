/**
 * Turns an example the voice tutor SPOKE ("suppose y equals x squared, at x
 * equals three the slope is two times three, six") into a written example card
 * (LaTeX math, fenced code, numbered steps) plus a brief of what to draw.
 *
 * Used when the tutor gave an example aloud without calling show_example, so
 * every example still reaches the chat in a readable form and the board.
 */
import { VISUAL_MODEL, type ExampleCard, type ExampleExtractRequest } from '../../src/shared/types';
import { createGenAIClient, extractInteractionText, parseJsonSafe } from './genai';

const SYSTEM = [
  'You read what a tutor just SAID aloud to a student and decide whether it contains a concrete example: specific numbers, a specific function or formula, a specific piece of code, a specific object or case worked through ("suppose…", "for example…", "let\'s say…", "نفترض…", "مثلاً…", "على سبيل المثال…").',
  'General explanations, greetings, questions back to the student, and descriptions of the board with no specific case are NOT examples.',
  '',
  'If there is no concrete example, return {"example": null}.',
  '',
  'If there is one, write it as the student should READ it, in the same language the tutor spoke:',
  '- "title": 3–8 words naming the example (e.g. "Slope of y = x² at x = 3").',
  '- "body": short markdown. Math ALWAYS in KaTeX: inline $…$, important results as display $$…$$ on their own line (e.g. $$y = x^2 \\Rightarrow y\' = 2x$$, $$y\'(3) = 2\\cdot 3 = 6$$). Spoken math becomes symbols ("x squared" → $x^2$, "two times three" → $2\\cdot 3$, "إكس تربيع" → $x^2$). Code ALWAYS in a ``` fenced block with its language. Steps as a numbered list (1. 2. 3.). End with one bold line giving the result or the takeaway. Keep it under 12 lines; no greetings, no questions.',
  '- "draw": an exact visual brief for a whiteboard artist, in English: the objects, the exact numbers, curves/points/lines to draw, labels, and what to highlight (e.g. "Parabola y = x^2 for x in -1..4 on axes; point (3, 9) marked; tangent line at x = 3 with slope 6 drawn through it, labelled \'slope = 6\'; a small rise/run triangle on the tangent showing run 1, rise 6").',
  '- "onCurrentBoard": true when the example is about the same thing as the board already shown (given below), so it should be added onto that board; false when it needs a new drawing.',
  '',
  'Return JSON only: {"example": null} or {"example": {"title": string, "body": string, "draw": string, "onCurrentBoard": boolean}}.',
].join('\n');

function clean(s: unknown, max: number): string {
  return typeof s === 'string' ? s.trim().slice(0, max) : '';
}

export function sanitizeExample(raw: unknown): ExampleCard | null {
  const ex = (raw as { example?: unknown } | null)?.example;
  if (!ex || typeof ex !== 'object') return null;
  const e = ex as Record<string, unknown>;
  const title = clean(e.title, 120);
  const body = clean(e.body, 2400);
  const draw = clean(e.draw, 1500);
  if (!title || !body) return null;
  return { title, body, draw: draw || title, onCurrentBoard: e.onCurrentBoard === true };
}

export async function extractSpokenExample(
  req: ExampleExtractRequest,
  signal: AbortSignal,
): Promise<ExampleCard | null> {
  const client = createGenAIClient();
  const input = [
    `What the tutor said:\n${req.spoken.slice(0, 4000)}`,
    req.language ? `Student language: ${req.language}` : '',
    req.activeBoardTitle ? `Board shown now: "${req.activeBoardTitle}"` : 'No board is shown yet.',
    req.boardFacts ? `What is on that board:\n${req.boardFacts.slice(0, 2000)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  const interaction = await client.interactions.create(
    {
      model: VISUAL_MODEL,
      input,
      system_instruction: SYSTEM,
      generation_config: { thinking_level: 'low' },
      response_format: { type: 'text', mime_type: 'application/json' },
    },
    { signal },
  );
  return sanitizeExample(parseJsonSafe<unknown>(extractInteractionText(interaction)));
}
