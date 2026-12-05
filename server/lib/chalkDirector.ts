import {
  VISUAL_MODEL,
  type ChalkVisualScene,
  type VisualRequest,
} from '../../src/shared/types';
import {
  buildFallbackChalkScene,
  buildTolerantChalkScene,
  validateAndSanitizeChalkScene,
} from '../../src/shared/chalkSceneSchema';
import { ChalkStreamParser } from './chalkStream';
import { fixChalkLayout } from '../../src/shared/chalkLayout';
import { normalizeSyncKeywords } from './whiteboardNormalizer';
import { createGenAIClient, parseJsonSafe } from './genai';

const CHALK_THINKING_LEVEL = 'low' as const;

/**
 * System instruction for the animated SVG chalk-scene mode.
 *
 * A chalk scene is ONE timeline (milliseconds). Every element has `start` (when its
 * chalk stroke begins) and `duration` (how long the stroke takes). `steps` cut the
 * timeline into story beats; while the tutor talks, the player runs a beat and then
 * waits at the next beat's `startMs` until the tutor's words reach it.
 */
export function buildChalkSystemInstruction(): string {
  return [
    'You are the Chalk Animation Director for a STEM & CS tutoring studio.',
    'Return ONE JSON object only (no markdown, no prose) describing a short animated chalkboard scene on a 960x540 canvas (x 0..960, y 0..540; keep content inside x 50..910, y 45..470 — the bottom strip is used for captions).',
    '',
    'TOP-LEVEL SHAPE — write the keys in EXACTLY this order, with "elements" LAST (the board is drawn live while you write, element by element):',
    '{"title":"...","subtitle":"...","durationMs":16000,"steps":[...],"captions":[...],"defineSymbol":[optional custom symbols],"elements":[...]}',
    '- List `elements` in drawing order (sorted by `start`), so each one can be drawn the moment it is written.',
    '',
    'TIMELINE RULES (most important — the drawing must follow the tutor\'s spoken order):',
    '- Make 3 or 4 `steps`, in the same order as the "Suggested step beats" (when given) and the tutor narration. Each step: {"id":"beat-1","label":"Short name","caption":"One plain everyday sentence","startMs":0,"syncKeywords":["4-8 words the tutor will say for this beat"]}.',
    '- step 1 startMs = 0. Each later step starts 3500–6000 ms after the previous one. durationMs = last step start + 4000..6000.',
    '- ONE IDEA PER STEP: the tutor explains each step in 2–4 sentences at the exact moment it plays, so a step only draws what those sentences talk about — never two different objects or ideas in one step.',
    '- Every element belongs to exactly one step: its `start` must lie inside that step window [startMs, next startMs). Draw the foundation in step 1, key parts in step 2, the mechanism/motion in step 3, the result/takeaway in step 4.',
    '- Add one caption per step with the SAME id as the step: {"id":"beat-1","start":<step startMs>,"duration":<window length>,"text":"<the step caption>"}.',
    '- `syncKeywords`: include both the student\'s language and English when `Student language:` is not English.',
    '- Write labels, captions and titles in the student\'s language when it is given. Use the exact everyday example and tiny numbers from the visual goal / tutor narration.',
    '',
    'ELEMENT TYPES (all need unique `id`, a short human `label`, `start`, `duration`):',
    '- line {x1,y1,x2,y2} · arrow {x1,y1,x2,y2,headSize?,cx?,cy? (curve control)} · path {d (SVG path, absolute coords), closed?}',
    '- rect {x,y,width,height,rx?} · circle {cx,cy,r} · ellipse {cx,cy,rx,ry} · polygon {points:[[x,y],...]}',
    '- text {x,y,text,fontSize?(8-96),anchor?:"start"|"middle"|"end"} · equation {x,y,latex,fontSize?,width?,height?} (x,y = top-left box)',
    '- group {x,y,children:[...]} (children use coordinates relative to the group origin; move the whole group with keyframes/motions). Draw children centred on (0,0) so the group x,y is the CENTRE of the part, not its top-left corner.',
    '- emitter {x,y,preset:"sparkle"|"smoke"|"flame",rate?,spreadDeg?,angleDeg?,speed?,gravity?,lifetimeMs?}',
    '- use {symbolId,x,y,width?,height?} (x,y = the CENTRE of the symbol) with built-in symbols: battery, bulb, switch, resistor, capacitor, lens, gear, wave, tank, piston, neon.',
    'Shared optional styling: stroke, fill, fillOpacity (0..1), strokeWidth (0..24), strokeDasharray, opacity, sparkle (true = chalk dust when drawn), draggable.',
    'Colors: "white","yellow","amber","sky","cyan","blue","emerald","green","rose","red","orange","purple","pink","slate" or hex.',
    '',
    'MOTION (this is what makes the chalk mode different — USE IT in step 3):',
    '- keyframes: {"x":[{"t":ms,"value":n,"easing":"easeInOut"}],"y":[...],"rotate":[...],"scale":[...],"opacity":[...]} — `t` is absolute scene time.',
    '- motions: [{"type":"follow_path","pathId":"<path id>","start":ms,"duration":ms,"autoRotate":true,"trail":true,"loop":false}, {"type":"rotate","start":ms,"duration":ms,"toDeg":360,"pivotX":x,"pivotY":y}, {"type":"orbit","cx":x,"cy":y,"rx":r,"start":ms,"duration":ms,"revolutions":1}, {"type":"oscillate","axis":"y","amplitude":12,"frequency":1.5,"start":ms}, {"type":"pulse","start":ms,"frequency":1.2}]',
    '- effects (ONLY pop / shake / flicker / fade — pulse, rotate, orbit, oscillate and follow_path belong in `motions`): [{"type":"pop","start":ms}, {"type":"shake","start":ms,"duration":ms}, {"type":"flicker","start":ms}, {"type":"fade","from":0,"to":1,"start":ms,"duration":ms}]',
    'Use 14–30 elements: fewer, bigger, clearer shapes beat many small ones. No generic box-and-arrow flowcharts — draw the real objects and make them move.',
    '',
    'CORRECTNESS FIRST (a student learns from this drawing — it must be right, not just plausible):',
    '- Compute every derived detail exactly before writing it: which grid cells a shape covers (a cell is covered when its CENTRE is inside the shape — test each cell centre against the shape edges), points on a graph (they must satisfy the equation in the drawn axes), vector sums, counts and values.',
    '- What a step shows must agree with its caption and with the takeaway (if the caption says "pixels inside the triangle are coloured", colour exactly those — none missing in the middle, none outside).',
    '',
    'ART DIRECTION (the finished board must read clearly at a glance):',
    '- Fill the board: the drawing spans most of x 70..890 and y 60..440 — no large empty quadrant. Main object large and central; the key formula/rule top-centre or top-right.',
    '- One hero object (the thing that moves or changes) drawn big (at least 50 px), bright (yellow or amber) with "sparkle":true.',
    '- Text: label fontSize 20–26, key takeaway 28–36. Put each label BESIDE its object (or joined by a short arrow), at least 24 px from every other label. Never place text on top of a line or filled shape.',
    '- Every shape with a `fill` also sets `fillOpacity`: 0.10–0.20 for background regions (fog, zones, highlights — no stroke, never covering text), 0.6–0.9 for solid things that must be seen (coloured pixels, lit cells, a filled result).',
    '- Strokes 3–6 px so the chalk reads from across a room. Use 2–3 colours with a fixed meaning: sky/white = structure, yellow/amber = the moving focus, emerald = result, rose = error or warning.',
    '- The last beat leaves a complete, fully labelled picture plus one emerald takeaway line with a pop effect.',
    '',
    'CONNECTED DIAGRAMS (circuits, pipes, networks, machines — parts joined by lines):',
    '- Compute coordinates; never place parts by eye. A part sits IN its line: the wire stops exactly at the edge of the part on one side and continues from its opposite edge, and the part is centred on the wire (a vertical wire at x=250 → the centre of the part x is 250). Never run a wire straight through or beside a part.',
    '- Leave a gap in the wire exactly as long as the part, and put the centre of the part at the centre of that gap.',
    '- Every wire end touches another wire end, a corner or a part — no dangling ends.',
    '- Polarity / pole marks (+, −, N, S) sit within 10 px of the terminal they mark. Name labels sit 12–30 px beside their part, never on a wire or on the part.',
    '',
    'COMPACT EXAMPLE (bubble sort on [3,1,2]):',
    '{"title":"Bubble Sort on [3, 1, 2]","subtitle":"Neighbours swap until sorted","durationMs":15000,',
    '"steps":[{"id":"beat-1","label":"The list","caption":"We start with three cards: 3, 1, 2.","startMs":0,"syncKeywords":["list","cards","three","numbers"]},',
    '{"id":"beat-2","label":"Compare neighbours","caption":"Look at the first two cards: 3 is bigger than 1.","startMs":4000,"syncKeywords":["compare","neighbours","bigger","first two"]},',
    '{"id":"beat-3","label":"Swap","caption":"So they swap places, and 3 keeps moving right.","startMs":8000,"syncKeywords":["swap","move","right","places"]},',
    '{"id":"beat-4","label":"Sorted","caption":"Now the list reads 1, 2, 3 — sorted!","startMs":11500,"syncKeywords":["sorted","done","order","result"]}],',
    '"captions":[{"id":"beat-1","start":0,"duration":4000,"text":"We start with three cards: 3, 1, 2."},{"id":"beat-2","start":4000,"duration":4000,"text":"Look at the first two cards: 3 is bigger than 1."},{"id":"beat-3","start":8000,"duration":3500,"text":"So they swap places, and 3 keeps moving right."},{"id":"beat-4","start":11500,"duration":3500,"text":"Now the list reads 1, 2, 3 — sorted!"}],',
    '"elements":[',
    '{"id":"card-3","label":"Card 3","type":"group","start":200,"duration":500,"x":330,"y":250,"keyframes":{"x":[{"t":8000,"value":330},{"t":9000,"value":480,"easing":"easeInOut"},{"t":9800,"value":480},{"t":10800,"value":630,"easing":"easeInOut"}]},"children":[{"id":"card-3-box","type":"rect","start":200,"duration":500,"x":-45,"y":-45,"width":90,"height":90,"rx":12,"stroke":"rose","fill":"rose","fillOpacity":0.2},{"id":"card-3-val","type":"text","start":400,"duration":300,"x":0,"y":14,"text":"3","fontSize":42,"anchor":"middle","fill":"white"}]},',
    '{"id":"compare-window","label":"Comparison window","type":"rect","start":4200,"duration":600,"x":270,"y":190,"width":270,"height":120,"rx":14,"stroke":"yellow","strokeDasharray":"7 5","motions":[{"type":"pulse","start":4800,"duration":2500}]},',
    '{"id":"rule","label":"Swap rule","type":"equation","start":5000,"duration":700,"x":330,"y":90,"width":300,"height":44,"latex":"3 > 1 \\\\Rightarrow \\\\text{swap}","fill":"sky"},',
    '{"id":"done","label":"Sorted label","type":"text","start":11800,"duration":700,"x":480,"y":400,"text":"Sorted: 1, 2, 3","fontSize":34,"anchor":"middle","fill":"emerald","sparkle":true,"effects":[{"type":"pop","start":11800}]}',
    ']}',
  ].join('\n');
}

function buildChalkPrompt(req: VisualRequest, repairNote?: string): string {
  const parts = [`Topic: ${req.topic}`, `Visual goal: ${req.prompt}`];
  if (Array.isArray(req.beats) && req.beats.length > 0) {
    parts.push(`Suggested step beats (keep this order): ${req.beats.join(' -> ')}`);
  }
  if (req.contextSummary?.trim()) {
    parts.push(`Recent tutoring context:\n${req.contextSummary.trim()}`);
  }
  if (repairNote) {
    parts.push(
      `Your previous JSON was rejected by the validator. Fix these problems and return the full corrected JSON:\n${repairNote}`,
    );
  }
  return parts.join('\n\n');
}

/**
 * Adds speech-sync keywords to every step (falling back to its label + caption) so
 * the client can reveal beats when the tutor says them.
 */
function withStepSyncKeywords(scene: ChalkVisualScene): ChalkVisualScene {
  return {
    ...scene,
    steps: scene.steps.map((step) => ({
      ...step,
      syncKeywords: normalizeSyncKeywords(step.syncKeywords, [step.label, step.caption ?? '']),
    })),
  };
}

/**
 * Generates a validated chalk scene, streaming it. `onPartial` receives the scene
 * as it grows: first just the header (title + steps, no elements), then again for
 * every element whose JSON is complete, so the board draws live while the model
 * writes. Malformed elements are dropped instead of failing the scene; only when
 * the result is unusable is one repair attempt made, then a minimal fallback.
 */
/** Measured geometry repair (components on their wires, labels clear). */
function repairLayout(scene: ChalkVisualScene): ChalkVisualScene {
  const fixed = fixChalkLayout(scene);
  if (fixed.fixes.length) console.log(`[chalk] layout repaired: ${fixed.fixes.join('; ')}`);
  return fixed.scene;
}

export async function generateChalkScene(
  req: VisualRequest,
  sceneId: string,
  signal: AbortSignal,
  onPartial?: (scene: ChalkVisualScene) => void,
): Promise<{ scene: ChalkVisualScene; usedFallback: boolean }> {
  const client = createGenAIClient();
  const meta = { id: sceneId, topic: req.topic, source: req.source };
  let repairNote: string | undefined;

  for (let attempt = 0; attempt < 2; attempt++) {
    // Only the first attempt streams to the board: a repair pass would redraw it.
    const emit = attempt === 0 ? onPartial : undefined;
    const parser = new ChalkStreamParser();
    let headerSent = false;
    const stream = await client.interactions.create(
      {
        model: VISUAL_MODEL,
        input: buildChalkPrompt(req, repairNote),
        system_instruction: buildChalkSystemInstruction(),
        // The scene must land while the tutor is still talking (~20–30 s of speech).
        // Default (dynamic) thinking took ~30 s per scene; low thinking keeps it to a few.
        generation_config: { thinking_level: CHALK_THINKING_LEVEL },
        response_format: { type: 'text', mime_type: 'application/json' },
        stream: true,
      },
      { signal },
    );
    for await (const event of stream) {
      if (event.event_type === 'error') {
        throw new Error(event.error?.message || 'Chalk stream error.');
      }
      if (event.event_type !== 'step.delta' || event.delta.type !== 'text') continue;
      const added = parser.push(event.delta.text);
      const header = parser.getHeader();
      if (!emit || !header || !Array.isArray(header.steps)) continue;
      if (added > 0 || !headerSent) {
        const partial = buildTolerantChalkScene(header, [...parser.elements], meta, {
          partial: true,
        });
        if (partial) {
          headerSent = true;
          emit(withStepSyncKeywords(partial));
        }
      }
    }

    const fullText = parser.getFullText();
    const raw = parseJsonSafe<unknown>(fullText);
    if (raw) {
      const result = validateAndSanitizeChalkScene(raw, meta);
      if (result.ok) {
        return { scene: withStepSyncKeywords(repairLayout(result.scene)), usedFallback: false };
      }
      repairNote = result.errorSummary;
    } else {
      repairNote = 'The output was not valid JSON.';
    }
    // Strict validation failed: keep the valid elements rather than redrawing.
    const header = parser.getHeader() ?? (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null);
    const rawElements =
      raw && typeof raw === 'object' && Array.isArray((raw as { elements?: unknown }).elements)
        ? ((raw as { elements: unknown[] }).elements)
        : parser.elements;
    if (header) {
      const tolerant = buildTolerantChalkScene(header, rawElements, meta);
      if (tolerant && tolerant.elements.length >= 6) {
        return { scene: withStepSyncKeywords(repairLayout(tolerant)), usedFallback: false };
      }
    }
  }

  return {
    scene: withStepSyncKeywords(buildFallbackChalkScene(req.topic, sceneId, req.source)),
    usedFallback: true,
  };
}
