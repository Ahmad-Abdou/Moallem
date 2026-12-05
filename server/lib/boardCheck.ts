/**
 * Board fact-checking and chalk-scene patching.
 *
 * Boards are generated fast (low thinking) so the tutor can start talking, and
 * fast generation makes factual slips: pixels coloured that should not be, cells
 * left blank inside a shape, a vector that does not match its numbers. A second,
 * slower pass audits the finished board numerically and repairs it while the
 * tutor is still explaining the earlier parts.
 *
 * The same patch format (update / add / remove elements by id) also applies the
 * tutor's own edit requests to chalk scenes ("colour the middle pixels").
 */
import {
  VISUAL_MODEL,
  type ChalkElement,
  type ChalkVisualScene,
  type WhiteboardVisualScene,
} from '../../src/shared/types';
import {
  buildTolerantChalkScene,
  validateAndSanitizeChalkScene,
} from '../../src/shared/chalkSceneSchema';
import { createGenAIClient, extractInteractionText, parseJsonSafe } from './genai';
import { fixChalkLayout } from '../../src/shared/chalkLayout';

/** What the checker / editor returns for a chalk scene. */
interface ChalkPatch {
  issues?: unknown;
  summary?: unknown;
  update?: unknown;
  add?: unknown;
  remove?: unknown;
}

const CORRECTNESS_RULES = [
  'CHECK THE DRAWING NUMERICALLY — never trust how it "looks":',
  '- Shapes vs grids (rasterization, area, coverage): a cell is inside a shape when its CENTRE is inside. Compute every cell centre and test it against the shape edges (point-in-polygon / same-side test). Coloured cells must be exactly those; no cell whose centre is inside may be left blank.',
  '- Graphs: every plotted point must satisfy its equation in the drawn axes; intercepts, slopes and peaks must be where the maths puts them.',
  '- Vectors, forces, matrices: drawn arrows must match their stated components and directions; results must equal the stated computation.',
  '- Counts, values and labels must match what is drawn (a label "5 pixels" means 5 coloured pixels; an arrow labelled X must point at X).',
  '- Captions and step labels must describe what that step actually draws.',
  '- Legibility: all text inside x 50..910, y 45..470, never on top of other text.',
].join('\n');

function buildChalkPatchInstruction(mode: 'audit' | 'edit'): string {
  return [
    mode === 'audit'
      ? 'You are the Visual Fact-Checker for a tutoring chalkboard. A student will learn from this drawing, so it must be CORRECT for the concept, not just plausible.'
      : 'You are the Chalk Board Editor for a tutoring chalkboard. Apply the requested change to the drawing, and keep the whole drawing correct.',
    '',
    CORRECTNESS_RULES,
    '',
    'The scene is on a 960x540 canvas. Elements have `id`, `type`, `start` and `duration` (ms on the timeline); `steps` cut the timeline into parts with `startMs`.',
    'Return ONE JSON object only:',
    '{"issues":["short description of each real error found (empty if none)"],"summary":"one plain sentence describing what you changed","update":[{"id":"<existing id>","set":{<properties to change>}}],"add":[<new full elements>],"remove":["<id>"]}',
    'Rules for changes:',
    '- Change ONLY what is wrong (or what the request asks). Never change ids, and keep every element in its step: an element\'s `start` must stay inside its step window.',
    '- New elements need a unique `id`, a short `label`, and `start` inside the step they belong to (usually the same step as the elements they sit next to). Copy the style of similar elements (e.g. other coloured cells).',
    '- A shape with a `fill` must also set `fillOpacity` (0.6–0.9 for solid things like coloured pixels).',
    mode === 'audit'
      ? '- If the drawing is already correct, return {"issues":[],"summary":"","update":[],"add":[],"remove":[]}. Do not restyle or "improve" a correct drawing.'
      : '- Apply the request even if the drawing was correct before; also fix any other real error you notice.',
  ].join('\n');
}

/** Compact scene JSON for the model (drops render-only fields). */
function compactChalk(scene: ChalkVisualScene) {
  return {
    title: scene.title,
    durationMs: scene.durationMs,
    steps: scene.steps.map((s) => ({ id: s.id, label: s.label, caption: s.caption, startMs: s.startMs })),
    captions: scene.captions,
    elements: scene.elements,
  };
}

function findAndUpdate(list: ChalkElement[], id: string, set: Record<string, unknown>): boolean {
  for (let i = 0; i < list.length; i++) {
    const el = list[i];
    if (el.id === id) {
      const { id: _ignoreId, ...rest } = set;
      list[i] = { ...el, ...rest } as ChalkElement;
      return true;
    }
    if (el.type === 'group' && findAndUpdate(el.children, id, set)) return true;
  }
  return false;
}

function removeById(list: ChalkElement[], ids: Set<string>): ChalkElement[] {
  return list
    .filter((el) => !ids.has(el.id))
    .map((el) => (el.type === 'group' ? { ...el, children: removeById(el.children, ids) } : el));
}

/** Applies a patch; returns null when the patched scene does not validate. */
function applyChalkPatch(
  scene: ChalkVisualScene,
  patch: ChalkPatch,
): { scene: ChalkVisualScene; changedIds: string[] } | null {
  const elements: ChalkElement[] = JSON.parse(JSON.stringify(scene.elements));
  const changed = new Set<string>();

  if (Array.isArray(patch.update)) {
    for (const u of patch.update) {
      const id = (u as { id?: unknown })?.id;
      const set = (u as { set?: unknown })?.set;
      if (typeof id !== 'string' || !set || typeof set !== 'object') continue;
      if (findAndUpdate(elements, id, set as Record<string, unknown>)) changed.add(id);
    }
  }
  let next = elements;
  if (Array.isArray(patch.remove)) {
    const ids = new Set(patch.remove.filter((x): x is string => typeof x === 'string'));
    if (ids.size > 0) {
      next = removeById(next, ids);
      ids.forEach((id) => changed.add(id));
    }
  }
  if (Array.isArray(patch.add)) {
    const existing = new Set<string>();
    const collect = (l: ChalkElement[]) =>
      l.forEach((el) => {
        existing.add(el.id);
        if (el.type === 'group') collect(el.children);
      });
    collect(next);
    for (const raw of patch.add) {
      const id = (raw as { id?: unknown })?.id;
      if (typeof id !== 'string' || existing.has(id)) continue;
      next.push(raw as ChalkElement);
      existing.add(id);
      changed.add(id);
    }
  }
  if (changed.size === 0) {
    return { scene, changedIds: [] };
  }

  const header = {
    title: scene.title,
    subtitle: scene.subtitle,
    durationMs: scene.durationMs,
    steps: scene.steps,
    captions: scene.captions,
    ...(scene.theme ? { theme: scene.theme } : {}),
    ...(scene.symbols ? { symbols: scene.symbols } : {}),
  };
  const meta = { id: scene.id, topic: scene.topic, source: scene.source, createdAt: scene.createdAt };
  const strict = validateAndSanitizeChalkScene({ ...header, elements: next }, meta);
  const patched = strict.ok ? strict.scene : buildTolerantChalkScene(header, next, meta);
  if (!patched) return null;
  return {
    scene: { ...patched, steps: scene.steps, isBuilding: false },
    changedIds: Array.from(changed),
  };
}

export interface ChalkPatchResult {
  scene: ChalkVisualScene;
  changedIds: string[];
  issues: string[];
  summary: string;
}

/** Audits (mode 'audit') or edits (mode 'edit') a chalk scene. */
export async function patchChalkScene(
  scene: ChalkVisualScene,
  mode: 'audit' | 'edit',
  opts: { instruction?: string; topic?: string; languageHint?: string; context?: string },
  signal: AbortSignal,
): Promise<ChalkPatchResult> {
  const client = createGenAIClient();
  // Measure first: fix the clear geometry slips in code, and hand the checker
  // the measured problems that need judgement (it cannot see 30 px by reading JSON).
  const pre = fixChalkLayout(scene);
  const base = pre.scene;
  const input = [
    mode === 'edit' && opts.instruction ? `Requested change: ${opts.instruction}` : '',
    pre.issues.length
      ? `Layout problems MEASURED on the board (real, fix every one):\n${pre.issues.map((i) => `- ${i}`).join('\n')}`
      : '',
    opts.topic ? `Concept being taught: ${opts.topic}` : '',
    opts.languageHint ? `Student language (for any new label text): ${opts.languageHint}` : '',
    opts.context ? `Conversation context:\n${opts.context}` : '',
    `Scene:\n${JSON.stringify(compactChalk(base))}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const interaction = await client.interactions.create(
    {
      model: VISUAL_MODEL,
      input,
      system_instruction: buildChalkPatchInstruction(mode),
      // Numeric checking (point-in-polygon for every cell…) needs real reasoning;
      // 'medium' was as exact as 'high' on the pixel-coverage test at ~25 s
      // instead of ~40 s, and runs while the tutor explains earlier parts.
      generation_config: { thinking_level: mode === 'audit' ? 'medium' : 'low' },
      response_format: { type: 'text', mime_type: 'application/json' },
    },
    { signal },
  );
  const patch = parseJsonSafe<ChalkPatch>(extractInteractionText(interaction)) ?? {};
  const issues = Array.isArray(patch.issues)
    ? patch.issues.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
  const summary = typeof patch.summary === 'string' ? patch.summary.trim() : '';
  const applied = applyChalkPatch(base, patch) ?? { scene: base, changedIds: [] };
  // The model's own moves can break alignment again: measure once more.
  const post = fixChalkLayout(applied.scene);
  const changedIds = Array.from(new Set([...pre.changedIds, ...applied.changedIds, ...post.changedIds]));
  const layoutFixed = pre.fixes.length + post.fixes.length > 0;
  return {
    scene: post.scene,
    changedIds,
    issues: issues.length === 0 && layoutFixed ? ['Parts of the drawing were misaligned (lined up).'] : issues,
    summary: summary || (layoutFixed ? 'Lined up the parts of the drawing.' : ''),
  };
}

/**
 * Whiteboard audit: returns the list of real errors (empty when correct). The
 * caller turns them into an edit instruction for the whiteboard editor.
 */
const VISUAL_REVIEW_RULES = [
  'LOOK AT THE PICTURE like a teacher who has to teach from it. It shows the finished board exactly as the student sees it. Report every problem that would confuse a student:',
  '- WRONG REPRESENTATION: the drawing must use the form the subject uses. A matrix is a bracketed grid of rows and columns (a `matrix` command), never a single row of boxes with index numbers 0,1,2,3 under it (that is a list); a vector is an arrow or a bracketed column; a graph has labelled axes; a circuit is a closed loop.',
  '- MEANINGLESS MARKS: boxes with nothing in them or only an operator ("×" alone in a frame), arrows or dashed lines that connect nothing meaningful, frames around empty space, labels that repeat or contradict another label. An operator between matrices belongs in the left matrix\'s `after` ("×", "=") — keep the operator, drop only the frame.',
  '- LAYOUT: text on text, box on box, elements on top of each other, anything cut off at the board edge, items that belong in one row/column not lined up (A × B = C on one row), text too small or crowded to read.',
  '- WRONG CONTENT: numbers, results and highlights that do not match the concept (check the arithmetic).',
  'Matrices whose tops are within 40 px of each other form an equation row that the renderer spaces automatically by their real widths (in x order). Their x values only set the order, so moving them closer cannot make a row narrower: to make room, move/shrink the OTHER element (e.g. the graph), move the whole row to another y, or use smaller cellW.',
  'Every reported problem must say which element (its id from the commands), what is wrong, and the concrete fix: the new x/y, the op to use instead (e.g. "replace array mat-a with a matrix rows [[1,2],[3,4]] at x 90, y 170"), or that it should be removed.',
].join('\n');

export async function auditWhiteboardScene(
  scene: WhiteboardVisualScene,
  topic: string | undefined,
  signal: AbortSignal,
  review?: { image?: string; layoutIssues?: string[]; boxes?: string[] },
): Promise<string[]> {
  const client = createGenAIClient();
  const compact = {
    title: scene.title,
    layers: scene.layers.map((l) => ({ id: l.id, label: l.label, speakCue: l.speakCue, commands: l.commands })),
    runCommands: scene.runCommands,
  };
  const measured = review?.layoutIssues?.length
    ? `Layout problems MEASURED on the rendered board (exact boxes from the renderer — these are real, include each one with a fix):\n- ${review.layoutIssues.join('\n- ')}`
    : '';
  const text = [
    topic ? `Concept being taught: ${topic}` : '',
    `Whiteboard (960x540 canvas; draw commands per layer):\n${JSON.stringify(compact)}`,
    measured,
    review?.boxes?.length
      ? `Rendered size of every element (its real extent on the board, which can be much wider than its x,y anchor suggests — use these when you give new positions so nothing collides):\n${review.boxes.join('\n')}`
      : '',
    review?.image ? 'The attached image is this board rendered with every part drawn.' : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  const interaction = await client.interactions.create(
    {
      model: VISUAL_MODEL,
      input: review?.image
        ? [
            {
              type: 'user_input',
              content: [
                { type: 'text', text },
                { type: 'image', data: review.image, mime_type: 'image/png' },
              ],
            },
          ]
        : text,
      system_instruction: [
        'You are the Visual Reviewer for a tutoring whiteboard. A student will learn from this drawing, so it must be CORRECT for the concept, make sense at a glance, and be clean — not just plausible.',
        '',
        CORRECTNESS_RULES,
        '- Arrays/value rows must show the values the concept implies (e.g. a 0/1 coverage row must match which cells the drawn shape covers).',
        '',
        review?.image ? VISUAL_REVIEW_RULES : '',
        '',
        'Return ONE JSON object only: {"issues":["each real problem, precise enough to fix: which element (id), what is wrong, the concrete fix"]}. Return {"issues":[]} when the board is correct, makes sense and is clean. Do not report taste (colours, wording) when the board already works.',
      ].join('\n'),
      generation_config: { thinking_level: review?.image ? 'high' : 'medium' },
      response_format: { type: 'text', mime_type: 'application/json' },
    },
    { signal },
  );
  const parsed = parseJsonSafe<{ issues?: unknown }>(extractInteractionText(interaction));
  return Array.isArray(parsed?.issues)
    ? parsed.issues.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 12)
    : [];
}
