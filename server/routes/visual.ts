import crypto from 'node:crypto';
import { Router } from 'express';
import {
  VISUAL_MODEL,
  type BoardEditAnimation,
  type BoardEditOp,
  type VisualBoardScene,
  type VisualEditRequest,
  type VisualEditResponse,
  type VisualRequest,
  type VisualVerifyRequest,
  type VisualVerifyResponse,
  type StudentMotionRequest,
  type StudentMotionResponse,
  type VisualStreamEvent,
  type WhiteboardVisualScene,
} from '../../src/shared/types';
import {
  createGenAIClient,
  createRequestAbortGuard,
  extractInteractionText,
  hasValidApiKey,
  initSseResponse,
  parseJsonSafe,
  safeErrorMessage,
  sendSseEvent,
} from '../lib/genai';
import {
  normalizeSimulationScene,
  normalizeStructuredScene,
  SIMULATION_VISUAL_SCHEMA,
  STRUCTURED_VISUAL_SCHEMA,
} from '../lib/visualNormalizer';
import {
  buildFallbackWhiteboardScene,
  createWhiteboardIdContext,
  filterBoundWhiteboardParams,
  normalizeDrawCommand,
  normalizePanelScene,
  normalizeSyncKeywords,
  normalizeWhiteboardLayer,
  normalizeWhiteboardRun,
} from '../lib/whiteboardNormalizer';
import { matchWhiteboardSeed } from '../lib/whiteboardSeeds';
import { generateChalkScene } from '../lib/chalkDirector';
import { chooseVisualMode } from '../../src/shared/visualMode';
import { applyWhiteboardEditOps } from '../lib/whiteboardEditor';
import { auditWhiteboardScene, patchChalkScene } from '../lib/boardCheck';
import { planStudentMotion } from '../lib/studentMotion';
import { extractSpokenExample } from '../lib/exampleExtract';
import { writeSpokenText } from '../lib/spokenText';
import type {
  ExampleExtractRequest,
  ExampleExtractResponse,
  SpokenTextRequest,
  SpokenTextResponse,
} from '../../src/shared/types';

export const visualRouter = Router();

function buildSkeletonScene(
  sceneId: string,
  req: VisualRequest,
  isSimulation: boolean,
): Partial<VisualBoardScene> {
  const beatLabels =
    Array.isArray(req.beats) && req.beats.length > 0
      ? req.beats.slice(0, 5)
      : ['Step 1: Intuition', 'Step 2: Mechanism', 'Step 3: Takeaway'];

  if (isSimulation) {
    return {
      id: sceneId,
      kind: 'simulation',
      title: req.topic,
      topic: req.topic,
      source: req.source,
      createdAt: Date.now(),
      steps: beatLabels.map((label, idx) => ({
        id: `step-${idx + 1}`,
        label,
      })),
      manifestElements: [],
      html: '',
    };
  }

  return {
    id: sceneId,
    kind: 'structured',
    title: req.topic,
    topic: req.topic,
    source: req.source,
    createdAt: Date.now(),
    steps: beatLabels.map((label, idx) => ({
      id: `step-${idx + 1}`,
      label,
      elements: [],
    })),
  };
}

function buildWhiteboardSystemInstruction(): string {
  return [
    'You are the Live Whiteboard Director for an interactive STEM & CS tutoring studio.',
    'Output **NDJSON** ONLY — strictly ONE valid single-line JSON object per line, with ZERO markdown fences (no ```), ZERO prose before or after, and ZERO comments.',
    'All coordinates live in a 960x540 logical canvas (x in 0..960, y in 0..540). Leave generous margins (x: 50..910, y: 45..495) so labels never clip.',
    'CORRECTNESS FIRST: compute every derived detail exactly (which grid cells a shape covers — a cell counts when its CENTRE is inside the shape; points that must satisfy an equation; vector sums; counts and values in arrays must match the drawing). Captions must describe exactly what is drawn.',
    'TEXT LAYOUT: every label, equation box and callout must sit fully inside the margins and at least 30 px away from every other text (including axis titles: keep 60 px clear left of and below each axes box). An `array` is n*(cellW+6) px wide: pick cellW so the whole row fits (e.g. 12 cells -> cellW 40). Plan the layout as regions (e.g. left object, right chart, one formula row at the top) instead of stacking text at the bottom edge. Keep arrays and labels at least 30 px clear of every `shape` node (a row that flows into a node must END before the node). Route `path` connectors through empty space, not across text.',
    'LINEAR ALGEBRA: every matrix and column vector is a `matrix` command (2×2 is rows:[[a,b],[c,d]]), NEVER an `array` and never one box per number. Write a product as one aligned row, left to right: A (after "×"), B (after "="), C — all with the same `y`, about 40 px apart. Real widths: a named 2×2 matrix is ~160 px, ~200 px with its `after` operator (each extra column +46 px), so A at x≈90, B at x≈330, C at x≈570 fits. With a graph on the board, keep the matrix row in its own region (e.g. the left third, axes on the right), never on top of the axes. Show "row i of A times column j of B gives cell (i,j) of C" with `annotate` (style "box") on "<A id>:row<i>", "<B id>:col<j>" and "<C id>:cell<i>,<j>", plus ONE `equation` under the row with the sum (C₁₁ = 1·5 + 2·7 = 19). Do not add stray operator boxes, arrows between matrices, or labels that repeat the matrix name.',
    'ORBITS (planets, moons, satellites, electrons): draw the central body as a `shape` circle, each orbit ring as an `arc` (startDeg 0, endDeg 360, dashed) centred EXACTLY on it, and each orbiting body as a small `shape` circle placed exactly ON its ring (distance from the centre = ring r) with its name in `text` or `subtext`, so the name travels with it. Keep every ring inside the board (centre y 270 → r ≤ 225; spacing need not be to scale, but keep the real order). In `run`, add one `motion` per body: {"op":"motion","id":"earth-orbit-run","kind":"orbit","targetId":"earth","centerId":"sun","period":365}. The board then moves each body around its own ring by Kepler’s laws (inner bodies faster, counter-clockwise as seen from above): never set `speed` for an orbit, give the REAL `period` in one unit for every body (days: Mercury 88, Venus 225, Earth 365, Mars 687, Jupiter 4333, Saturn 10759; the Moon around Earth 27.3, with `centerId` = the planet). For an elliptical orbit (Kepler’s 1st/2nd law) add `eccentricity` (0.3–0.6, so the shape is visible), draw the body at its CLOSEST point to the centre and do NOT draw that ring yourself: the board draws the ellipse and speeds the body up near the centre.',
    'FORMULA TEXT: `equation`, `callout` and `shape` text is drawn literally — write plain Unicode math (W = Σ αᵢ·Wᵢ + ε, x², ≫, →, √x), NEVER LaTeX (no backslashes, no _{...} or ^{...}).',
    '',
    'STREAM FORMAT (output lines in this exact order — fine-grained NDJSON for instant drawing):',
    'Line 1 (panel): {"type":"panel","title":"...","subtitle":"...","width":960,"height":540,"params":[{"key":"...","label":"...","min":0,"max":1,"step":0.05,"value":0.3,"unit":""}]}',
    'For each of 3-5 progressive steps, emit ONE `step` line followed by its `cmd` lines (one command per line).',
    'ONE IDEA PER STEP: the tutor explains each step in 2–4 sentences at the exact moment it is drawn, so a step must only contain what those sentences talk about (usually 1–4 commands). Never put two different objects or ideas in one step (e.g. "the smooth triangle" and "the pixel grid" are two steps). Follow the order of the "Suggested step beats" when given:',
    '  {"type":"step","id":"layer-1","label":"Short Step Name","speakCue":"One short plain everyday sentence (no jargon) explaining what this piece shows.","syncKeywords":["keyword1","keyword2","keyword3","keyword4"]}',
    '  {"type":"cmd","layerId":"layer-1","cmd":{...}}',
    '  {"type":"cmd","layerId":"layer-1","cmd":{...}}',
    'Final Line (continuous live animation): {"type":"run","speakCue":"One short plain everyday sentence showing the whole animated example working together.","syncKeywords":["flow","animate","together","result"],"commands":[...]}',
    '- Every `speakCue` caption MUST be written in warm, super simple everyday words (1 short sentence, in the student\'s language when `Student language:` is specified).',
    '- `syncKeywords` (REQUIRED on every `step` and `run`): 4-8 short concept keywords/stems the tutor will say aloud when explaining that exact step. Whenever `Student language:` in context is non-English (e.g., Arabic), include keywords in BOTH the student\'s language AND English!',
    '- STRICT PARAM BINDING RULE: NEVER emit a param in `panel.params` unless at least one command in `layers` or `runCommands` actually binds its exact `key` (`angleParam`, `scaleParam`, `paramKey`, `speedParam`, `gateParam`, `intensityParam`, or inside a `curve`/`tangent` `expr`). Never invent decorative unbound sliders like `camera_yaw` or `Camera Yaw Angle`.',
    '',
    'ANTI-GENERIC PROMPT RULE:',
    '- Strictly FORBID generic "rectangles connected by arrows" flowcharts! Never draw boring box-and-arrow diagrams when a real physical, mathematical, or algorithmic visualization exists.',
    '- Use bespoke domain `BoardDrawCommand` primitives:',
    '  * `axes` (`x,y,w,h,xMin,xMax,yMin,yMax,xLabel,yLabel`)',
    '  * `curve` (`axesId,expr` using `+ - * / ^ () sin cos tan exp log sqrt abs pi e` in `x`, or `points`)',
    '  * `tangent` (`axesId,curveExpr,atX,span,slopeLabel,showStepArrow:"left"|"right"`)',
    '  * `path` (`points:[[x,y],...],smooth?,closed?,width?,dashed?,arrowEnd?`)',
    '  * `shape` (`kind` in `battery|bulb|switch|resistor|capacitor|lens|gear|wave|tank|piston|circle|ellipse|rect|pill`, `x,y,w?,h?,r?,text?,subtext?,gateParam?,intensityParam?,angle?`)',
    '  * `array` (`x,y,cellW?,cellH?,values,highlightIndices?,eliminatedIndices?,pointers:[{index,name,color?}]`) — a LIST (search, sorting, memory); it shows index numbers 0,1,2… under the cells',
    '  * `matrix` (`x,y` = top-left corner, `rows:[[1,2],[3,4]]`, `name?:"A"` drawn as "A =", `after?:"×"|"="|"+"` drawn after the right bracket, `highlightRows?:[0]`, `highlightCols?:[0]`, `highlightCells?:[[0,0]]` (0-based), `cellW?` (default 46), `cellH?` (default 38)) — a real matrix or column vector in square brackets. Its rows, columns and cells can be annotated: `annotate` targetId "<id>:row0", "<id>:col1", "<id>:cell0,1".',
    '  * `vector` (`x1,y1,x2,y2,text?`)',
    '  * `equation` (`x,y,text,highlightText?,caption?`)',
    '  * `callout` (`x,y,text,targetX?,targetY?`)',
    '  * `flow` (`pathId` or `points`, `count,speed,speedParam?,gateParam?,reverse?`)',
    '  * `motion` (`kind` in `roll_on_curve|pulse_glow|oscillate|orbit|rotate|sweep_pointers`, `targetId?,axesId?,curveExpr?,startX?,paramKey?,gateParam?,intensityParam?,pointerFrames?`; orbit: `targetId,centerId,period?,eccentricity?,clockwise?`)',
    '  * `annotate` (`targetId,style:"circle"|"underline"|"box",note?`)',
    '  * `arc` (`cx,cy,r,startDeg,endDeg,dashed?,arrowEnd?,badgeText?`)',
    '  * `transform_viz` (`axesId,order:"rotate_only"|"scale_then_rotate"|"rotate_then_scale",shapePoints?,vector?,angleParam?,angleDeg?,scaleParam?,scaleVal?,panelTitle?,showStepEquations?`) — ideal for 2D rotations and side-by-side comparison panels using dual `axes` boxes',
    '- Allowed `color` values: `"sky" | "amber" | "emerald" | "rose" | "slate" | "white"`.',
    '',
    'CONCRETE NDJSON EXAMPLES (follow this style and precision):',
    '(a) Electric Circuit (battery + path wire loop + clickable switch + bulb + flow electrons + pulse_glow):',
    '{"type":"panel","title":"Simple DC Circuit","subtitle":"Click the switch or adjust voltage to see electron flow","width":960,"height":540,"params":[{"key":"voltage","label":"Battery Voltage","min":1,"max":12,"step":1,"value":6,"unit":"V"},{"key":"switch_closed","label":"Circuit Switch (0=Open, 1=Closed)","min":0,"max":1,"step":1,"value":1}]}',
    '{"type":"layer","id":"layer-1","label":"Power Source & Loop","speakCue":"First, we place a battery on the left and wire a closed loop around the board.","drawDurationMs":1000,"commands":[{"op":"shape","id":"batt","kind":"battery","x":180,"y":270,"w":84,"h":110,"text":"Battery","subtext":"DC Source","intensityParam":"voltage","color":"emerald"},{"op":"path","id":"wire-loop","points":[[180,215],[180,120],[760,120],[760,420],[180,420],[180,325]],"width":4,"color":"slate"}]}',
    '{"type":"layer","id":"layer-2","label":"Switch & Light Bulb","speakCue":"Next, we wire in a clickable switch at the top and a light bulb on the right.","drawDurationMs":1100,"commands":[{"op":"shape","id":"main-switch","kind":"switch","x":470,"y":120,"w":96,"h":48,"text":"Switch","gateParam":"switch_closed","color":"sky"},{"op":"shape","id":"lamp","kind":"bulb","x":760,"y":270,"r":46,"text":"Bulb","gateParam":"switch_closed","intensityParam":"voltage","color":"amber"}]}',
    '{"type":"run","speakCue":"When the switch closes, electrons flow around the loop and light up the bulb filament.","commands":[{"op":"flow","id":"electrons","pathId":"wire-loop","count":18,"speed":1.4,"speedParam":"voltage","gateParam":"switch_closed","color":"sky"},{"op":"motion","id":"lamp-glow","kind":"pulse_glow","targetId":"lamp","gateParam":"switch_closed","intensityParam":"voltage","color":"amber"}]}',
    '',
    '(b) Math / ML Curve (axes + curve + tangent + equation + roll_on_curve):',
    '{"type":"panel","title":"Gradient Descent on Loss Curve","subtitle":"Slide learning rate to see step size down the parabola","width":960,"height":540,"params":[{"key":"lr","label":"Learning Rate","min":0.05,"max":0.95,"step":0.05,"value":0.25}]}',
    '{"type":"layer","id":"layer-1","label":"Loss Axes & Curve","speakCue":"We start with a bowl-shaped loss curve where the lowest point is zero error.","drawDurationMs":1100,"commands":[{"op":"axes","id":"loss-axes","x":110,"y":80,"w":720,"h":380,"xMin":-4,"xMax":4,"yMin":0,"yMax":16,"xLabel":"Weight w","yLabel":"Loss J(w)","color":"slate"},{"op":"curve","id":"loss-curve","axesId":"loss-axes","expr":"x^2","width":3,"fillUnder":true,"color":"sky"}]}',
    '{"type":"layer","id":"layer-2","label":"Slope & Update Rule","speakCue":"At w = 3, the steep positive tangent tells us to step left toward the minimum.","drawDurationMs":1100,"commands":[{"op":"tangent","id":"grad-tangent","axesId":"loss-axes","curveExpr":"x^2","atX":3,"span":1.4,"slopeLabel":"slope = 2w","showStepArrow":"left","color":"amber"},{"op":"equation","id":"gd-eq","x":480,"y":48,"text":"w_next = w - lr * dJ/dw","highlightText":"lr * dJ/dw","color":"white"}]}',
    '{"type":"run","speakCue":"Watch the ball roll downhill in steps controlled by your learning rate slider.","commands":[{"op":"motion","id":"descent-ball","kind":"roll_on_curve","axesId":"loss-axes","curveExpr":"x^2","startX":3.2,"paramKey":"lr","color":"emerald"}]}',
    '',
    '(c) Array Algorithm (array with pointers + sweep_pointers):',
    '{"type":"panel","title":"Binary Search Step-by-Step","subtitle":"Watch low, mid, and high pointers halve the search space","width":960,"height":540}',
    '{"type":"layer","id":"layer-1","label":"Sorted Array & Bounds","speakCue":"We lay out a sorted list of numbers and place low and high pointers at the ends.","drawDurationMs":1000,"commands":[{"op":"array","id":"arr","x":110,"y":230,"cellW":82,"cellH":64,"values":[4,9,15,23,34,42,56,71,88],"highlightIndices":[4],"pointers":[{"index":0,"name":"low","color":"sky"},{"index":4,"name":"mid","color":"amber"},{"index":8,"name":"high","color":"emerald"}],"color":"sky"},{"op":"callout","id":"target-note","x":480,"y":115,"text":"Searching for target = 56","color":"amber"}]}',
    '{"type":"run","speakCue":"Each step checks the middle item and discards half the array until it lands on 56.","commands":[{"op":"motion","id":"bs-sweep","kind":"sweep_pointers","targetId":"arr","speed":0.9,"pointerFrames":[{"low":0,"mid":4,"high":8,"eliminated":[]},{"low":5,"mid":6,"high":8,"eliminated":[0,1,2,3,4]}],"color":"amber"}]}',
    '',
    '(d) Matrix Multiplication (matrix + annotate rows/columns/cells + one equation):',
    '{"type":"panel","title":"Multiplying 2×2 Matrices","subtitle":"Row of A times column of B gives one cell of C","width":960,"height":540}',
    '{"type":"step","id":"layer-1","label":"A and B","speakCue":"Here are the two matrices we multiply.","syncKeywords":["matrix","A","B","multiply"]}',
    '{"type":"cmd","layerId":"layer-1","cmd":{"op":"matrix","id":"mat-a","x":90,"y":170,"name":"A","rows":[[1,2],[3,4]],"after":"×","color":"sky"}}',
    '{"type":"cmd","layerId":"layer-1","cmd":{"op":"matrix","id":"mat-b","x":330,"y":170,"name":"B","rows":[[5,6],[7,8]],"after":"=","color":"amber"}}',
    '{"type":"step","id":"layer-2","label":"Row 1 × Column 1","speakCue":"Row 1 of A meets column 1 of B: 1·5 + 2·7 = 19.","syncKeywords":["row","column","first","19"]}',
    '{"type":"cmd","layerId":"layer-2","cmd":{"op":"annotate","id":"a-row0","targetId":"mat-a:row0","style":"box","color":"amber"}}',
    '{"type":"cmd","layerId":"layer-2","cmd":{"op":"annotate","id":"b-col0","targetId":"mat-b:col0","style":"box","color":"amber"}}',
    '{"type":"cmd","layerId":"layer-2","cmd":{"op":"equation","id":"c11-eq","x":480,"y":330,"text":"C₁₁ = 1·5 + 2·7 = 19","highlightText":"19","color":"white"}}',
    '{"type":"step","id":"layer-3","label":"The result C","speakCue":"Doing the same for every row and column fills C.","syncKeywords":["result","C","all","cells"]}',
    '{"type":"cmd","layerId":"layer-3","cmd":{"op":"matrix","id":"mat-c","x":570,"y":170,"name":"C","rows":[[19,22],[43,50]],"highlightCells":[[0,0]],"color":"emerald"}}',
    '{"type":"cmd","layerId":"layer-3","cmd":{"op":"equation","id":"rest-eq","x":480,"y":410,"text":"C₁₂ = 1·6 + 2·8 = 22   C₂₁ = 3·5 + 4·7 = 43   C₂₂ = 3·6 + 4·8 = 50","color":"slate"}}',
    'Matrix values cannot change after they are drawn: draw a result matrix once, in the step that explains it, with its final values.',
  ].join('\n');
}

function buildStructuredSystemInstruction(): string {
  return [
    'You are the Visual Director for an interactive STEM & CS tutoring whiteboard.',
    'Generate a crisp, deeply pedagogical StructuredVisualScene JSON object with 2 to 4 progressive steps.',
    'Choose the clearest visual elements per step from: equation, diagram, plot, code, bars, cards.',
    'Rules:',
    '- Give every step, element, diagram node, bar item, card item, plot curve, and plot marker a short, descriptive, unique ID (e.g. "step-1", "loss-plot", "node-input").',
    '- For math/calculus/optimization/waves, include a `plot` with safe math expressions in `x` (+ - * / ^ () sin cos tan exp log sqrt abs pi e) and interactive `params` (`paramKey`, and `descentStartX` for gradient descent).',
    '- For algorithms/architectures/protocols, use `diagram` (clear nodes & directed edges) and/or `code` (short lines with `activeLines` highlighting the current step).',
    '- For equations, supply valid KaTeX LaTeX and `focusSymbol`.',
    '- Keep labels concise and readable on a dark slate (#0F172A) board.',
    'Speech sync (the tutor talks while these steps appear one by one):',
    '- Order the steps exactly like the "Suggested step beats" (when given) and the tutor narration, and use the same everyday example and tiny numbers.',
    '- Every step needs `caption` (one plain everyday sentence) and `syncKeywords` (4-8 words the tutor will say for that step; include the student language AND English when `Student language:` is not English).',
    '- Write titles, labels and captions in the student language when it is given.',
  ].join('\n');
}

function buildSimulationSystemInstruction(): string {
  return [
    'You are the Visual Director building a self-contained interactive HTML5/Canvas/SVG simulation micro-app.',
    'Return JSON matching the schema with `title`, `subtitle`, `steps` (2-4 steps), `params` (1-3 interactive numeric sliders if helpful), `manifestElements` (2-6 named clickable regions), and `html`.',
    'Requirements for `html`:',
    '- Must be a complete self-contained HTML5 document (`<!DOCTYPE html>...`) with inline `<style>` and `<script>` only (NO external scripts, NO external fonts/images, NO network calls).',
    '- Match the dark slate studio palette: background `#0F172A`, panel `#0B1120`, border `#1E293B`, text `#E2E8F0`, accents sky `#38BDF8`, amber `#F59E0B`, emerald `#34D399`, coral `#FB7185`.',
    '- Add `data-board-id="<id>"` attributes matching `manifestElements` to key interactive SVG/HTML elements or render clickable regions on canvas.',
    '- Implement `window.TutorBoard` preserving any pre-injected methods:',
    '  const api = Object.assign(window.TutorBoard || {}, {',
    '    goToStep(stepId) { ... },',
    '    spotlight(elementId, note, style, color) { ... },',
    '    setParam(key, value) { ... },',
    '    setPaused(paused) { ... },',
    '    emitReady() { window.parent.postMessage({ type: "tutor-board:ready" }, "*"); },',
    '    emitPoint(elementId, elementLabel, note) { window.parent.postMessage({ type: "tutor-board:point", elementId, elementLabel, note }, "*"); }',
    '  });',
    '  window.TutorBoard = api;',
    '- Listen for `window.addEventListener("message", ...)` handling `{ type: "tutor-board:command", action, payload }` to invoke `goToStep`, `spotlight`, `setParam`, and `setPaused`.',
    '- Call `api.emitReady()` once initialized, and call `api.emitPoint(id, label)` when the student clicks a region in the simulation.',
    'Speech sync (the tutor talks while the host calls goToStep for each step in order):',
    '- Order `steps` exactly like the "Suggested step beats" (when given) and the tutor narration; each step must visibly change the simulation (reveal a part, start the motion, show the result).',
    '- Every step needs `caption` (one plain everyday sentence) and `syncKeywords` (4-8 words the tutor will say for that step; include the student language AND English when `Student language:` is not English).',
    '- Start at the first step on load and only advance when goToStep is called.',
  ].join('\n');
}

function buildVisualPrompt(req: VisualRequest, seedAddendum?: string): string {
  const parts = [`Topic: ${req.topic}`, `Visual goal: ${req.prompt}`];
  if (Array.isArray(req.beats) && req.beats.length > 0) {
    parts.push(`Suggested step beats: ${req.beats.join(' -> ')}`);
  }
  if (seedAddendum) {
    parts.push(seedAddendum);
  }
  if (req.contextSummary && req.contextSummary.trim()) {
    parts.push(`Recent tutoring context:\n${req.contextSummary.trim()}`);
  }
  return parts.join('\n\n');
}

async function handleWhiteboardStream(
  visualReq: VisualRequest,
  sceneId: string,
  startedAt: number,
  res: Parameters<typeof sendSseEvent>[0],
  guard: ReturnType<typeof createRequestAbortGuard>,
): Promise<void> {
  const client = createGenAIClient();
  const idCtx = createWhiteboardIdContext();
  const seed = matchWhiteboardSeed(visualReq, sceneId);
  const seededIds = seed?.existingIds ?? new Set<string>();

  // t = 0ms: immediately open the real chalkboard on the client
  const scene: WhiteboardVisualScene = seed
    ? { ...seed.initScene, layers: [...seed.initScene.layers], steps: [...seed.initScene.steps] }
    : normalizePanelScene(null, visualReq, sceneId);

  sendSseEvent(res, {
    type: 'whiteboard_init',
    scene: {
      ...scene,
      layers: seed ? [seed.layer1] : [],
      steps: seed ? [...seed.initScene.steps] : [],
      runCommands: [],
    },
    progress: seed ? 28 : 20,
  } satisfies VisualStreamEvent);

  if (seed) {
    const seedLayers = [seed.layer1, ...(seed.extraLayers ?? [])];
    for (const sLayer of seedLayers) {
      idCtx.allocLayerId(sLayer.id);
      for (const cmd of sLayer.commands) {
        idCtx.allocCommandId(cmd.id);
        if (cmd.op === 'axes') {
          idCtx.knownAxesIds.add(cmd.id);
          idCtx.lastAxesId = cmd.id;
        } else if (cmd.op === 'path') {
          idCtx.knownPathIds.add(cmd.id);
          idCtx.lastPathId = cmd.id;
        }
      }
    }

    if (seed.isSelfContained) {
      for (let i = 0; i < seedLayers.length; i++) {
        const sLayer = seedLayers[i];
        const progress = Math.min(92, Math.round(((i + 1) / (seedLayers.length + 1)) * 100));
        sendSseEvent(res, {
          type: 'whiteboard_layer',
          sceneId: scene.id,
          layer: sLayer,
          progress,
          message: sLayer.speakCue,
        } satisfies VisualStreamEvent);
      }

      const completedScene = filterBoundWhiteboardParams({
        ...scene,
        layers: seedLayers,
        isBuilding: false,
        buildProgress: 100,
        buildStatus: 'Complete',
      });
      sendSseEvent(res, {
        type: 'scene',
        scene: completedScene,
        latencyMs: Date.now() - startedAt,
        progress: 100,
      } satisfies VisualStreamEvent);
      if (seed.companionScene) {
        sendSseEvent(res, {
          type: 'whiteboard_companion',
          scene: filterBoundWhiteboardParams(seed.companionScene),
          progress: 100,
        } satisfies VisualStreamEvent);
      }
      res.end();
      return;
    }

    sendSseEvent(res, {
      type: 'whiteboard_layer',
      sceneId: scene.id,
      layer: seed.layer1,
      progress: 28,
      message: seed.layer1.speakCue,
    } satisfies VisualStreamEvent);
  }

  let lineBuffer = '';
  let pendingMultiLine = '';
  let cmdCounter = 0;

  const isDuplicateSeededCmd = (rawCmd: unknown): boolean => {
    if (!seed || !rawCmd || typeof rawCmd !== 'object') return false;
    const obj = rawCmd as Record<string, unknown>;
    const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
    if (rawId && seededIds.has(rawId)) return true;
    const op = typeof obj.op === 'string' ? obj.op.trim() : '';
    if (op === 'shape' && obj.kind === 'battery' && seededIds.has('batt')) return true;
    if (op === 'axes' && (seededIds.has('loss-axes') || seededIds.has('grid-axes'))) return true;
    return false;
  };

  const handleParsedObject = (obj: Record<string, unknown>) => {
    const kind = typeof obj.type === 'string' ? obj.type.trim().toLowerCase() : '';

    if (kind === 'panel') {
      const updated = normalizePanelScene(obj, visualReq, sceneId);
      scene.title = updated.title;
      if (updated.subtitle) scene.subtitle = updated.subtitle;
      if (updated.params && (!scene.params || scene.params.length === 0)) {
        scene.params = updated.params;
      }
      sendSseEvent(res, {
        type: 'whiteboard_init',
        scene: { ...scene },
        progress: Math.max(scene.buildProgress ?? 20, 24),
      } satisfies VisualStreamEvent);
      return;
    }

    if (kind === 'step') {
      const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
      if (rawId && seededIds.has(rawId)) return;
      const id = idCtx.allocLayerId(rawId, `layer-${scene.layers.length + 1}`);
      const label =
        typeof obj.label === 'string' && obj.label.trim()
          ? obj.label.trim()
          : `Step ${scene.layers.length + 1}`;
      const speakCue =
        typeof obj.speakCue === 'string' && obj.speakCue.trim()
          ? obj.speakCue.trim()
          : `Drawing ${label}.`;
      const syncKeywords = normalizeSyncKeywords(obj.syncKeywords, [label, speakCue]);
      const layer = { id, label, speakCue, syncKeywords, drawDurationMs: 1550, commands: [] };
      scene.layers.push(layer);
      scene.steps.push({ id, label, caption: speakCue });

      const progress = Math.min(82, 32 + (scene.layers.length - 1) * 14);
      scene.buildProgress = progress;
      scene.buildStatus = `Drawing: ${label}`;

      sendSseEvent(res, {
        type: 'whiteboard_step',
        sceneId: scene.id,
        layer,
        progress,
        message: speakCue,
      } satisfies VisualStreamEvent);
      return;
    }

    if (kind === 'cmd') {
      const rawCmd = obj.cmd ?? obj;
      if (isDuplicateSeededCmd(rawCmd)) return;
      const cmd = normalizeDrawCommand(rawCmd, idCtx);
      if (!cmd) return;

      const requestedLayerId = typeof obj.layerId === 'string' ? obj.layerId.trim() : '';
      let targetLayer =
        (requestedLayerId ? scene.layers.find((l) => l.id === requestedLayerId) : undefined) ??
        scene.layers[scene.layers.length - 1];

      if (!targetLayer || (seed && targetLayer.id === 'layer-1' && requestedLayerId !== 'layer-1')) {
        const id = idCtx.allocLayerId(requestedLayerId, `layer-${scene.layers.length + 1}`);
        targetLayer = {
          id,
          label: `Step ${scene.layers.length + 1}`,
          speakCue: `Drawing ${visualReq.topic}.`,
          syncKeywords: normalizeSyncKeywords(undefined, [visualReq.topic]),
          drawDurationMs: 1550,
          commands: [],
        };
        scene.layers.push(targetLayer);
        scene.steps.push({ id, label: targetLayer.label, caption: targetLayer.speakCue });
        sendSseEvent(res, {
          type: 'whiteboard_step',
          sceneId: scene.id,
          layer: targetLayer,
          progress: Math.min(82, 32 + (scene.layers.length - 1) * 14),
          message: targetLayer.speakCue,
        } satisfies VisualStreamEvent);
      }

      targetLayer.commands.push(cmd);
      cmdCounter += 1;
      const progress = Math.min(90, 35 + cmdCounter * 5);
      scene.buildProgress = progress;

      sendSseEvent(res, {
        type: 'whiteboard_cmd',
        sceneId: scene.id,
        layerId: targetLayer.id,
        cmd,
        progress,
      } satisfies VisualStreamEvent);
      return;
    }

    if (kind === 'layer' || (!kind && Array.isArray(obj.commands))) {
      const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
      if (rawId && seededIds.has(rawId)) return;
      const layer = normalizeWhiteboardLayer(obj, idCtx, scene.layers.length);
      if (!layer) return;

      scene.layers.push(layer);
      scene.steps.push({
        id: layer.id,
        label: layer.label,
        caption: layer.speakCue,
      });

      const progress = Math.min(85, 35 + (scene.layers.length - 1) * 14);
      scene.buildProgress = progress;
      scene.buildStatus = `Drawing: ${layer.label}`;

      sendSseEvent(res, {
        type: 'whiteboard_layer',
        sceneId: scene.id,
        layer,
        progress,
        message: layer.speakCue,
      } satisfies VisualStreamEvent);
      return;
    }

    if (kind === 'run') {
      const { runCommands, runSpeakCue, runSyncKeywords } = normalizeWhiteboardRun(obj, idCtx);
      scene.runCommands = runCommands;
      if (runSpeakCue) scene.runSpeakCue = runSpeakCue;
      scene.runSyncKeywords = runSyncKeywords;

      if (runCommands.length > 0 && !scene.steps.some((s) => s.id === 'run')) {
        scene.steps.push({
          id: 'run',
          label: '▶ Full Animation',
          ...(runSpeakCue ? { caption: runSpeakCue } : {}),
        });
      }

      scene.buildProgress = 94;
      scene.buildStatus = 'Animating live system…';

      sendSseEvent(res, {
        type: 'whiteboard_run',
        sceneId: scene.id,
        runCommands,
        ...(runSpeakCue ? { runSpeakCue } : {}),
        runSyncKeywords,
        progress: 94,
      } satisfies VisualStreamEvent);
    }
  };

  const processCompleteLine = (rawLine: string) => {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('```')) return;

    if (!pendingMultiLine) {
      const parsed = parseJsonSafe<Record<string, unknown>>(trimmed);
      if (parsed && typeof parsed === 'object') {
        handleParsedObject(parsed);
        return;
      }
      if (trimmed.startsWith('{')) {
        pendingMultiLine = trimmed;
      }
      return;
    }

    // If a new object clearly started, flush previous attempt and start fresh
    if (trimmed.startsWith('{"type"')) {
      const prev = parseJsonSafe<Record<string, unknown>>(pendingMultiLine);
      if (prev && typeof prev === 'object') handleParsedObject(prev);
      pendingMultiLine = '';
      const curr = parseJsonSafe<Record<string, unknown>>(trimmed);
      if (curr && typeof curr === 'object') {
        handleParsedObject(curr);
      } else {
        pendingMultiLine = trimmed;
      }
      return;
    }

    pendingMultiLine += `\n${trimmed}`;
    const combined = parseJsonSafe<Record<string, unknown>>(pendingMultiLine);
    if (combined && typeof combined === 'object') {
      pendingMultiLine = '';
      handleParsedObject(combined);
    }
  };

  const stream = await client.interactions.create(
    {
      model: VISUAL_MODEL,
      input: buildVisualPrompt(visualReq, seed?.promptAddendum),
      system_instruction: buildWhiteboardSystemInstruction(),
      generation_config: { thinking_level: 'minimal' },
      stream: true,
    },
    { signal: guard.signal },
  );

  for await (const event of stream) {
    if (guard.isClosed()) return;
    if (event.event_type === 'step.delta' && event.delta.type === 'text') {
      lineBuffer += event.delta.text;
      let newlineIdx = lineBuffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = lineBuffer.slice(0, newlineIdx);
        lineBuffer = lineBuffer.slice(newlineIdx + 1);
        processCompleteLine(line);
        newlineIdx = lineBuffer.indexOf('\n');
      }
    } else if (event.event_type === 'error') {
      throw new Error(event.error?.message || 'Whiteboard stream error.');
    }
  }

  if (guard.isClosed()) return;

  if (lineBuffer.trim()) {
    processCompleteLine(lineBuffer);
    lineBuffer = '';
  }
  if (pendingMultiLine.trim()) {
    const tail = parseJsonSafe<Record<string, unknown>>(pendingMultiLine);
    if (tail && typeof tail === 'object') {
      handleParsedObject(tail);
    }
    pendingMultiLine = '';
  }

  const finalScene = filterBoundWhiteboardParams(
    scene.layers.length > 0
      ? {
          ...scene,
          isBuilding: false,
          buildProgress: 100,
          buildStatus: 'Complete',
        }
      : buildFallbackWhiteboardScene(visualReq, sceneId),
  );

  sendSseEvent(res, {
    type: 'scene',
    scene: finalScene,
    latencyMs: Date.now() - startedAt,
    progress: 100,
  } satisfies VisualStreamEvent);
  if (seed?.companionScene) {
    sendSseEvent(res, {
      type: 'whiteboard_companion',
      scene: filterBoundWhiteboardParams(seed.companionScene),
      progress: 100,
    } satisfies VisualStreamEvent);
  }
  res.end();
}

visualRouter.post('/visual', async (req, res) => {
  if (!hasValidApiKey()) {
    res.status(500).json({ error: 'GEMINI_API_KEY is not configured in .env.' });
    return;
  }

  const body = (req.body ?? {}) as Partial<VisualRequest>;
  const topic = typeof body.topic === 'string' ? body.topic.trim() : '';
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';

  if (!topic || !prompt) {
    res.status(400).json({ error: 'Both topic and prompt are required.' });
    return;
  }

  // Resolve 'auto' to a concrete renderer here too, so every mode reaches its own generator.
  const mode = chooseVisualMode(body.mode ?? 'auto', undefined, topic, prompt);
  const visualReq: VisualRequest = {
    topic,
    prompt,
    mode,
    beats: Array.isArray(body.beats) ? body.beats.filter((b): b is string => typeof b === 'string') : undefined,
    contextSummary: typeof body.contextSummary === 'string' ? body.contextSummary : undefined,
    source: body.source === 'live' ? 'live' : 'chat',
  };

  initSseResponse(res);
  const guard = createRequestAbortGuard(req, res);
  const startedAt = Date.now();
  const sceneId =
    typeof body.sceneId === 'string' && body.sceneId.trim()
      ? body.sceneId.trim()
      : `scene-${crypto.randomUUID()}`;

  try {
    if (mode === 'whiteboard') {
      sendSseEvent(res, {
        type: 'status',
        message: 'Visual Director sketching live…',
        progress: 10,
      } satisfies VisualStreamEvent);

      await handleWhiteboardStream(visualReq, sceneId, startedAt, res, guard);
      return;
    }

    if (mode === 'chalk_scene') {
      sendSseEvent(res, {
        type: 'status',
        message: 'Chalk Director animating the scene…',
        progress: 15,
      } satisfies VisualStreamEvent);

      // Each partial (header first, then one more element at a time) is drawn live.
      let partialCount = 0;
      const { scene, usedFallback } = await generateChalkScene(
        visualReq,
        sceneId,
        guard.signal,
        (partial) => {
          if (guard.isClosed()) return;
          partialCount += 1;
          sendSseEvent(res, {
            type: 'partial_scene',
            scene: partial,
            progress: Math.min(95, 20 + partialCount * 3),
          } satisfies VisualStreamEvent);
        },
      );
      if (guard.isClosed()) return;
      if (usedFallback) {
        console.warn('[visual] chalk_scene validation failed twice; sent fallback scene.');
      }
      sendSseEvent(res, {
        type: 'scene',
        scene,
        latencyMs: Date.now() - startedAt,
        progress: 100,
      } satisfies VisualStreamEvent);
      res.end();
      return;
    }

    const isSimulation = mode === 'simulation';

    sendSseEvent(res, {
      type: 'status',
      message: 'Visual Director sketching Step 1…',
      progress: 15,
    } satisfies VisualStreamEvent);

    sendSseEvent(res, {
      type: 'skeleton',
      scene: buildSkeletonScene(sceneId, visualReq, isSimulation),
      progress: 25,
    } satisfies VisualStreamEvent);

    const client = createGenAIClient();

    if (!guard.isClosed()) {
      sendSseEvent(res, {
        type: 'status',
        message: isSimulation
          ? 'Visual Director building interactive simulation…'
          : 'Visual Director composing structured board…',
        progress: 50,
      } satisfies VisualStreamEvent);
    }

    const interaction = await client.interactions.create(
      {
        model: VISUAL_MODEL,
        input: buildVisualPrompt(visualReq),
        system_instruction: isSimulation
          ? buildSimulationSystemInstruction()
          : buildStructuredSystemInstruction(),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: isSimulation ? SIMULATION_VISUAL_SCHEMA : STRUCTURED_VISUAL_SCHEMA,
        },
      },
      { signal: guard.signal },
    );

    if (guard.isClosed()) return;

    const rawOutput = extractInteractionText(interaction);
    const scene = isSimulation
      ? normalizeSimulationScene(rawOutput, visualReq, sceneId)
      : normalizeStructuredScene(rawOutput, visualReq, sceneId);

    const latencyMs = Date.now() - startedAt;
    sendSseEvent(res, {
      type: 'scene',
      scene,
      latencyMs,
      progress: 100,
    } satisfies VisualStreamEvent);
    res.end();
  } catch (err) {
    if (guard.isClosed()) return;
    const message = safeErrorMessage(err);
    console.error('[visual] error:', message);
    sendSseEvent(res, { type: 'error', error: message } satisfies VisualStreamEvent);
    res.end();
  }
});

function buildVisualEditSystemInstruction(): string {
  return [
    'You are the Live Whiteboard Editor. Given a current `WhiteboardVisualScene` JSON (`title`, `params`, `layers`, `runCommands`), `currentParams`, and a student `instruction`, return ONLY a valid JSON object:',
    '{ "ops": BoardEditOp[], "focusElementId"?: string, "summary": string, "causalEffects": string[], "animation"?: { "durationMs": number, "easing": "easeInOut" | "spring" | "linear" } }',
    '',
    'Supported `BoardEditOp` objects:',
    '- { "op": "update_cmd", "targetId": "...", "patch": { ... }, "scaleFactor"?: number, "rotateDeg"?: number }',
    '- { "op": "remove_cmd", "targetId": "..." }',
    '- { "op": "replace_cmd", "targetId": "...", "command": { ... } }',
    '- { "op": "add_cmd", "layerId"?: "...", "layerLabel"?: "...", "command": { ... } }',
    '- { "op": "update_run", "targetId": "...", "patch": { ... } }',
    '- { "op": "remove_run", "targetId": "..." }',
    '- { "op": "add_run", "command": { ... } }',
    '- { "op": "set_run_commands", "commands": [ ... ] }',
    '- { "op": "set_param", "key": "...", "value": number, "fromValue"?: number, "durationMs"?: number }',
    '- { "op": "add_param", "param": { "key": "...", "label": "...", "min": 0, "max": 1, "step": 0.1, "value": 0.5, "unit"?: "" } }',
    '- { "op": "update_meta", "title"?: "...", "subtitle"?: "..." }',
    '',
    'Allowed `DrawColor` values: "sky", "amber", "emerald", "rose", "red", "green", "blue", "yellow", "purple", "orange", "cyan", "pink", "neon", "slate", "white".',
    'Allowed `BoardShapeKind` values: "circle", "ellipse", "rect", "pill", "battery", "bulb", "switch", "resistor", "capacitor", "lens", "gear", "wave", "tank", "piston", "neon".',
    '',
    'WHOLE-SCENE CAUSAL DEPENDENCY RULES (update EVERY dependent element when a cause changes!):',
    '- Circuits / Physics: changing voltage, resistance, batteries, switches, wires, or load (bulb/neon) MUST update dependent `equation` values (recompute exact I = V / R, P = V * I), `flow` `speed`/`count`/presence, `motion` `pulse_glow` color/presence/`targetId`, `shape` `subtext`/`text`, `callout` text, and `params`.',
    '- Geometry / Rotation / Vectors: changing angle, scale, or shape vertices MUST cascade across ALL sibling `transform_viz` commands sharing `axesId`, plus dependent `arc`, `vector`, `equation`, `callout`, and `subtitle`.',
    '- Calculus / Plots: changing a `curve` `expr` MUST cascade to dependent `tangent` (`curveExpr`, `slopeLabel`) and `roll_on_curve` `motion`.',
    '- Algorithms / Arrays: changing `array.values` MUST update `pointers`, `highlightIndices`, and `sweep_pointers` `pointerFrames`.',
    '- Matrices: a matrix is a `matrix` command (`x,y` top-left, `rows`, `name?`, `after?` operator, `highlightRows?`/`highlightCols?`/`highlightCells?` 0-based); NEVER an `array`. If the board shows a matrix as an `array` row, replace it with a `matrix` (replace_cmd, same id). Changing a matrix entry means updating every result and equation that depends on it. Annotate parts with targetId "<id>:row0", "<id>:col0", "<id>:cell0,0".',
    '',
    'ANIMATION & MOTION RULES:',
    '- Use `rotateDeg` on `update_cmd` to rotate `transform_viz`, `shape`, `vector`, `path`, or `arc` cleanly.',
    '- Use `set_param` with optional `fromValue`/`durationMs` for smooth animated sweeps (e.g., "animate a new rotation to 150 degrees" -> `set_param` `angle: 150, durationMs: 1100` + dependent labels/equations).',
    '- Use `add_run`/`update_run` with `motion` (`rotate`, `oscillate`, `orbit`, `pulse_glow`) or `flow` when continuous motion is asked for!',
    '- An `orbit` motion needs `targetId` (the body), `centerId` (what it circles) and the real `period` (same unit for every body, e.g. days: Earth 365, Mars 687); the body must sit on its ring. Never fake orbital speed with `speed`.',
    '',
    'Physics-aware & visual editing examples:',
    '- "remove the bulb and replace it with neon" -> replace_cmd `lamp` with { "op": "shape", "id": "neon-tube", "kind": "neon", "color": "neon", "text": "Neon Tube", "subtext": "Gas Discharge", "gateParam": "switch_closed", "intensityParam": "voltage" } + update_run `lamp-glow` { "targetId": "neon-tube", "color": "neon" }.',
    '- "remove the battery then how would the circuit be?" -> remove_cmd `batt` + remove_run `electrons` + remove_run `lamp-glow` + set_param `voltage` 0 (if present) + add_cmd callout explaining no power source means zero current.',
    '- "change the color of the circle to red" -> update_cmd `rot-orbit` { "color": "red" }.',
    '- "change rotation from 90 to 120" -> set_param `angle` 120, durationMs: 950.',
    '- PIXELS on a grid ("fill the pixels inside the triangle", "move the pixels into the triangle", "color pixel (3,2)"): add one `add_cmd` per pixel: { "op": "shape", "kind": "rect", "filled": true, "x": <board x of the pixel centre>, "y": <board y of the pixel centre>, "w": <one grid unit in board px, minus 2>, "h": <same>, "color": "amber", "label": "pixel (3,2)" }. Convert grid units with the `axes` command: boardX = axes.x + (gx - xMin) / (xMax - xMin) * axes.w, boardY = axes.y + axes.h - (gy - yMin) / (yMax - yMin) * axes.h, using the pixel centre (gx + 0.5, gy + 0.5). Only pixels whose centre is inside the shape count as inside. To "move" existing cells into a shape, add the filled pixels inside it (and remove or dim the old ones). Never answer that pixels cannot be drawn.',
    '- "expand the size of the second diagram" -> update_cmd on right axes (`axes-right` or second `axes`) with `scaleFactor: 1.3` (ensuring coords stay inside 960x540).',
  ].join('\n');
}

/** Runs the whiteboard editor model and applies its ops. */
async function runWhiteboardEdit(
  scene: WhiteboardVisualScene,
  instruction: string,
  opts: { currentParams?: Record<string, number>; languageHint?: string; conversationContext?: string },
  signal: AbortSignal,
  startedAt: number,
): Promise<VisualEditResponse> {
  const client = createGenAIClient();
  const compactScene = {
    title: scene.title,
    subtitle: scene.subtitle,
    params: scene.params ?? [],
    layers: scene.layers.map((l) => ({ id: l.id, label: l.label, commands: l.commands })),
    runCommands: scene.runCommands,
  };

  const promptParts = [
    `Instruction: ${instruction}`,
    opts.languageHint ? `Student language: ${opts.languageHint}` : '',
    opts.conversationContext ? `Conversation context:\n${opts.conversationContext}` : '',
    `Current params: ${JSON.stringify(opts.currentParams ?? {})}`,
    `Current scene:\n${JSON.stringify(compactScene)}`,
  ].filter(Boolean);

  const interaction = await client.interactions.create(
    {
      model: VISUAL_MODEL,
      input: promptParts.join('\n\n'),
      system_instruction: buildVisualEditSystemInstruction(),
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
      },
    },
    { signal },
  );

  const rawText = extractInteractionText(interaction);
  const parsed = parseJsonSafe<{
    ops?: BoardEditOp[];
    focusElementId?: string;
    summary?: string;
    causalEffects?: string[];
    animation?: BoardEditAnimation;
  }>(rawText);

  const ops = Array.isArray(parsed?.ops) ? parsed.ops : [];
  const applied = applyWhiteboardEditOps(scene, opts.currentParams ?? {}, ops);

  const mergedCausalEffects = Array.from(
    new Set([
      ...(Array.isArray(parsed?.causalEffects)
        ? parsed.causalEffects.filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
        : []),
      ...applied.causalEffects,
    ]),
  );

  return {
    scene: applied.scene,
    params: applied.params,
    changedIds: applied.changedIds,
    focusElementId: parsed?.focusElementId || applied.focusElementId,
    summary:
      typeof parsed?.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim()
        : applied.summary,
    ...(mergedCausalEffects.length > 0 ? { causalEffects: mergedCausalEffects } : {}),
    ...(parsed?.animation ? { animation: parsed.animation } : {}),
    ...(Object.keys(applied.paramTweens).length > 0 ? { paramTweens: applied.paramTweens } : {}),
    latencyMs: Date.now() - startedAt,
  };
}

visualRouter.post('/visual/edit', async (req, res) => {
  if (!hasValidApiKey()) {
    res.status(500).json({ error: 'GEMINI_API_KEY is not configured in .env.' });
    return;
  }

  const body = (req.body ?? {}) as Partial<VisualEditRequest>;
  const kind = body.scene?.kind;
  if (!body.scene || (kind !== 'whiteboard' && kind !== 'chalk_scene')) {
    res.status(400).json({ error: 'A whiteboard or chalk scene is required.' });
    return;
  }
  const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : '';
  if (!instruction) {
    res.status(400).json({ error: 'A non-empty edit instruction is required.' });
    return;
  }

  const startedAt = Date.now();
  const guard = createRequestAbortGuard(req, res);

  try {
    if (body.scene.kind === 'chalk_scene') {
      const result = await patchChalkScene(
        body.scene,
        'edit',
        {
          instruction,
          topic: body.scene.topic,
          languageHint: body.languageHint,
          context: body.conversationContext,
        },
        guard.signal,
      );
      if (guard.isClosed()) return;
      const payload: VisualEditResponse = {
        scene: result.scene,
        params: body.currentParams ?? {},
        changedIds: result.changedIds,
        focusElementId: result.changedIds[0],
        summary: result.summary || (result.changedIds.length > 0 ? 'Drawing updated' : 'No change needed'),
        latencyMs: Date.now() - startedAt,
      };
      res.json(payload);
      return;
    }

    const payload = await runWhiteboardEdit(
      body.scene,
      instruction,
      {
        currentParams: body.currentParams,
        languageHint: body.languageHint,
        conversationContext: body.conversationContext,
      },
      guard.signal,
      startedAt,
    );
    if (guard.isClosed()) return;
    res.json(payload);
  } catch (err) {
    if (guard.isClosed()) return;
    const message = safeErrorMessage(err);
    console.error('[visual/edit] error:', message);
    res.status(500).json({ error: message });
  }
});

/**
 * Fact-checks a finished board and repairs real errors. Runs in the background
 * while the tutor explains, so fixes usually land before their part is shown.
 */
/** Plans a motion on the student's own drawing (their shapes move, not a substitute). */
visualRouter.post('/visual/student-motion', async (req, res) => {
  if (!hasValidApiKey()) {
    res.status(500).json({ error: 'GEMINI_API_KEY is not configured in .env.' });
    return;
  }
  const body = (req.body ?? {}) as Partial<StudentMotionRequest>;
  if (typeof body.instruction !== 'string' || !Array.isArray(body.shapes) || body.shapes.length === 0) {
    res.status(400).json({ error: 'An instruction and the student shapes are required.' });
    return;
  }
  const startedAt = Date.now();
  const guard = createRequestAbortGuard(req, res);
  try {
    const spec = await planStudentMotion(body as StudentMotionRequest, guard.signal);
    if (guard.isClosed()) return;
    const payload: StudentMotionResponse = spec
      ? { spec, latencyMs: Date.now() - startedAt }
      : { error: 'Could not plan a motion for that drawing.', latencyMs: Date.now() - startedAt };
    res.json(payload);
  } catch (err) {
    if (guard.isClosed()) return;
    res.status(500).json({ error: err instanceof Error ? err.message : 'Motion planning failed.' });
  }
});

visualRouter.post('/visual/example', async (req, res) => {
  if (!hasValidApiKey()) {
    res.status(500).json({ error: 'GEMINI_API_KEY is not configured in .env.' });
    return;
  }
  const body = (req.body ?? {}) as Partial<ExampleExtractRequest>;
  if (typeof body.spoken !== 'string' || !body.spoken.trim()) {
    res.status(400).json({ error: 'What the tutor said is required.' });
    return;
  }
  const startedAt = Date.now();
  const guard = createRequestAbortGuard(req, res);
  try {
    const example = await extractSpokenExample(body as ExampleExtractRequest, guard.signal);
    if (guard.isClosed()) return;
    res.json({ example, latencyMs: Date.now() - startedAt } satisfies ExampleExtractResponse);
  } catch (err) {
    if (guard.isClosed()) return;
    res.status(500).json({ error: err instanceof Error ? err.message : 'Example extraction failed.' });
  }
});

visualRouter.post('/visual/spoken-text', async (req, res) => {
  if (!hasValidApiKey()) {
    res.status(500).json({ error: 'GEMINI_API_KEY is not configured in .env.' });
    return;
  }
  const body = (req.body ?? {}) as Partial<SpokenTextRequest>;
  if (typeof body.text !== 'string' || !body.text.trim()) {
    res.status(400).json({ error: 'The spoken text is required.' });
    return;
  }
  const startedAt = Date.now();
  const guard = createRequestAbortGuard(req, res);
  try {
    const text = await writeSpokenText(body as SpokenTextRequest, guard.signal);
    if (guard.isClosed()) return;
    res.json({ text: text ?? undefined, latencyMs: Date.now() - startedAt } satisfies SpokenTextResponse);
  } catch (err) {
    if (guard.isClosed()) return;
    res.status(500).json({ error: err instanceof Error ? err.message : 'Formatting the spoken text failed.' });
  }
});

visualRouter.post('/visual/verify', async (req, res) => {
  if (!hasValidApiKey()) {
    res.status(500).json({ error: 'GEMINI_API_KEY is not configured in .env.' });
    return;
  }
  const body = (req.body ?? {}) as Partial<VisualVerifyRequest>;
  const scene = body.scene;
  if (!scene || (scene.kind !== 'whiteboard' && scene.kind !== 'chalk_scene')) {
    res.status(400).json({ error: 'A whiteboard or chalk scene is required.' });
    return;
  }
  const startedAt = Date.now();
  const guard = createRequestAbortGuard(req, res);
  try {
    if (scene.kind === 'chalk_scene') {
      const result = await patchChalkScene(
        scene,
        'audit',
        { topic: scene.topic, languageHint: body.languageHint },
        guard.signal,
      );
      if (guard.isClosed()) return;
      const payload: VisualVerifyResponse = {
        issues: result.issues,
        changedIds: result.changedIds,
        summary: result.summary,
        ...(result.changedIds.length > 0 ? { scene: result.scene } : {}),
        latencyMs: Date.now() - startedAt,
      };
      res.json(payload);
      return;
    }

    const layoutIssues = Array.isArray(body.layoutIssues)
      ? body.layoutIssues.filter((x): x is string => typeof x === 'string').slice(0, 12)
      : [];
    const image = typeof body.image === 'string' && body.image.length > 100 ? body.image : undefined;
    const boxes = Array.isArray(body.boxes)
      ? body.boxes.filter((x): x is string => typeof x === 'string').slice(0, 60)
      : [];
    const issues = await auditWhiteboardScene(scene, scene.topic, guard.signal, { image, layoutIssues, boxes });
    if (guard.isClosed()) return;
    if (issues.length === 0) {
      res.json({ issues, changedIds: [], summary: '', latencyMs: Date.now() - startedAt } satisfies VisualVerifyResponse);
      return;
    }
    const fixed = await runWhiteboardEdit(
      scene,
      'Fix these problems so the board is correct for the concept, makes sense at a glance, and is clean. ' +
        'You may move elements (update x/y), resize them, replace an element with a better op under the SAME id (replace_cmd, e.g. an `array` that is really a matrix becomes a `matrix`), or remove meaningless marks. ' +
        'Keep every command in its layer, keep ids, and keep everything that is already right as it is. ' +
        'After your changes nothing may overlap or run off the 960×540 board. ' +
        'Matrices on one line (tops within 40 px) are spaced automatically by their real width, so changing their x cannot make the row narrower: make room by moving or shrinking the other element.\n- ' +
        issues.join('\n- ') +
        (boxes.length
          ? `\n\nRendered size of every element now (keep at least 30 px between elements; a matrix with a name and an operator is as wide as listed here, not just its x anchor):\n${boxes.join('\n')}`
          : ''),
      { currentParams: body.currentParams, languageHint: body.languageHint },
      guard.signal,
      startedAt,
    );
    if (guard.isClosed()) return;
    const payload: VisualVerifyResponse = {
      issues,
      changedIds: fixed.changedIds,
      summary: fixed.summary,
      ...(fixed.changedIds.length > 0 && fixed.scene.kind === 'whiteboard' ? { scene: fixed.scene } : {}),
      latencyMs: Date.now() - startedAt,
    };
    res.json(payload);
  } catch (err) {
    if (guard.isClosed()) return;
    const message = safeErrorMessage(err);
    console.error('[visual/verify] error:', message);
    res.status(500).json({ error: message });
  }
});
